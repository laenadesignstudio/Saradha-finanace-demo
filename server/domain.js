import { transaction } from './db.js';
import { AppError, requireCondition, requireRole } from './errors.js';
import { calendarDate, dueDate, indiaToday, integer, mobileNumber, paise, text } from './validation.js';

export const loanCode = id => `SF-LN-${String(id).padStart(6, '0')}`;
export const receiptCode = id => `SF-RC-${String(id).padStart(7, '0')}`;

export async function audit(client, actor, action, detail) {
  await client.query('INSERT INTO audit_log(actor_id,action,detail) VALUES($1,$2,$3)', [actor.id, action, String(detail).slice(0, 500)]);
}

function scope(actor, alias = 'c', includeDeleted = false) {
  requireRole(actor, 'admin', 'employee', 'user');
  if (includeDeleted) requireRole(actor, 'admin');
  const live = includeDeleted ? 'true' : `${alias}.deleted_at IS NULL`;
  if (actor.role === 'admin') return [live, []];
  if (actor.role === 'employee') return [`${live} AND ${alias}.assigned_employee_id=$1`, [actor.id]];
  return [`${live} AND ${alias}.id=$1`, [actor.customer_id || 0]];
}

export async function visibleCustomer(client, actor, id, lock = false) {
  const [filter, params] = scope(actor);
  params.push(integer(id, 'customer'));
  const customer = (await client.query(`SELECT c.* FROM customers c WHERE ${filter} AND c.id=$${params.length}${lock ? ' FOR UPDATE' : ''}`, params)).rows[0];
  requireCondition(customer, 404, 'Customer record is unavailable in this portal.');
  return customer;
}

export async function visibleLoan(client, actor, id, lock = false) {
  const [filter, params] = scope(actor);
  params.push(integer(id, 'loan'));
  const loan = (await client.query(`SELECT l.*,c.name customer_name,c.phone customer_phone FROM loans l JOIN customers c ON c.id=l.customer_id
    WHERE ${filter} AND l.deleted_at IS NULL AND l.id=$${params.length}${lock ? ' FOR UPDATE OF l' : ''}`, params)).rows[0];
  requireCondition(loan, 404, 'Loan record is unavailable in this portal.');
  return loan;
}

export async function settings(client) {
  const result = (await client.query('SELECT * FROM settings WHERE id=1')).rows[0];
  const { initialized, ...publicSettings } = result;
  return publicSettings;
}

export async function customers(client, actor, includeDeleted = false) {
  const [filter, params] = scope(actor, 'c', includeDeleted);
  return (await client.query(`SELECT c.*,p.display_name employee_name FROM customers c LEFT JOIN profiles p ON p.id=c.assigned_employee_id
    WHERE ${filter} ORDER BY c.id DESC`, params)).rows;
}

export async function loans(client, actor, includeDeleted = false) {
  const [filter, params] = scope(actor, 'c', includeDeleted);
  const result = (await client.query(`SELECT l.*,c.name customer_name,c.phone customer_phone,
    COALESCE((SELECT jsonb_agg(i ORDER BY i.installment_no) FROM installments i WHERE i.loan_id=l.id),'[]'::jsonb) schedule
    FROM loans l JOIN customers c ON c.id=l.customer_id WHERE ${filter} ${includeDeleted ? '' : 'AND l.deleted_at IS NULL'} ORDER BY l.id DESC`, params)).rows;
  return result.map(loan => ({
    ...loan, installment_count: loan.schedule.length,
    paid_count: loan.schedule.filter(item => item.paid_payment_id).length,
    outstanding_paise: loan.schedule.filter(item => !item.paid_payment_id).reduce((sum, item) => sum + item.amount_paise, 0),
  }));
}

export async function payments(client, actor, includeDeleted = false) {
  const [filter, params] = scope(actor, 'c', includeDeleted);
  return (await client.query(`SELECT p.*,c.name customer_name,
    ARRAY(SELECT a.installment_no FROM payment_allocations a WHERE a.payment_id=p.id ORDER BY a.installment_no) installment_nos
    FROM payments p JOIN customers c ON c.id=p.customer_id JOIN loans l ON l.id=p.loan_id WHERE ${filter} ${includeDeleted ? '' : 'AND l.deleted_at IS NULL'} ORDER BY p.id DESC`, params)).rows;
}

export async function collections(client, actor) {
  requireRole(actor, 'admin', 'employee');
  const [filter, params] = scope(actor);
  return (await client.query(`SELECT i.*,l.customer_id,c.name customer_name,c.phone customer_phone,
    (SELECT count(*)::int FROM installments x WHERE x.loan_id=l.id) installment_count
    FROM installments i JOIN loans l ON l.id=i.loan_id JOIN customers c ON c.id=l.customer_id
    WHERE i.paid_payment_id IS NULL AND l.deleted_at IS NULL AND ${filter} ORDER BY i.due_date,i.id`, params)).rows;
}

export async function accounts(client, actor) {
  requireRole(actor, 'admin');
  return (await client.query(`SELECT p.id,p.username,p.display_name,p.role,p.customer_id,p.active,p.must_change_password,p.customer_password_ready,p.temporary_password_expires_at,p.created_at FROM profiles p LEFT JOIN customers c ON c.id=p.customer_id WHERE p.deleted_at IS NULL AND (p.customer_id IS NULL OR c.deleted_at IS NULL) ORDER BY p.id`)).rows;
}

export async function bootstrap(client, actor, includeDeleted = false) {
  const customerList = await customers(client, actor, includeDeleted);
  const loanList = await loans(client, actor, includeDeleted);
  const paymentList = await payments(client, actor, includeDeleted);
  const rules = await settings(client);
  const today = indiaToday();
  return {
    user: actor, settings: rules, customers: customerList, loans: loanList, payments: paymentList,
    metrics: { overdue_paise: loanList.flatMap(loan => loan.schedule).filter(item => !item.paid_payment_id && item.due_date < today).reduce((total, item) => total + item.amount_paise, 0) },
  };
}

export async function saveCustomer(pool, actor, input, ensureLogin = null) {
  requireRole(actor, 'admin', 'employee');
  const id = input.id ? integer(input.id, 'customer') : null;
  const name = text(input.name, 'customer name');
  const phone = mobileNumber(input.phone);
  const address = text(input.address, 'address', 500, false);
  const reference = text(input.identity_reference, 'identity reference', 50, false);
  return transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customer-login:${phone}`]);
    const previous = id ? await visibleCustomer(client, actor, id, true) : null;
    const duplicate = await client.query('SELECT id FROM customers WHERE phone=$1 AND ($2::bigint IS NULL OR id<>$2) AND phone_released_at IS NULL', [phone,id]);
    requireCondition(!duplicate.rowCount,409,'This mobile number already belongs to a customer record.');
    const employee = actor.role === 'employee' ? actor.id : input.assigned_employee_id ? integer(input.assigned_employee_id, 'employee') : null;
    if (employee) requireCondition((await client.query("SELECT id FROM profiles WHERE id=$1 AND role='employee' AND active AND deleted_at IS NULL", [employee])).rowCount, 422, 'Select an active employee.');
    if (previous && previous.phone !== phone) {
      requireRole(actor, 'admin');
      throw new AppError(409, 'Use the Admin Change mobile workflow to verify and approve a different number.');
    }
    const result = id
      ? await client.query('UPDATE customers SET name=$1,phone=$2,address=$3,identity_reference=$4,assigned_employee_id=$5 WHERE id=$6 RETURNING id', [name, phone, address, reference, employee, id])
      : await client.query('INSERT INTO customers(name,phone,address,identity_reference,assigned_employee_id,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [name, phone, address, reference, employee, actor.id]);
    if (ensureLogin) await ensureLogin(client, { id: result.rows[0].id, name, phone });
    await audit(client, actor, 'customer.saved', `Customer ${result.rows[0].id}`);
    return result.rows[0];
  });
}

export async function createLoan(pool, actor, input) {
  requireRole(actor, 'admin');
  const amount = paise(input.amount);
  const start = calendarDate(input.start_date);
  return transaction(pool, async client => {
    await visibleCustomer(client, actor, input.customer_id, true);
    const rules = await settings(client);
    const term = input.tenure_months === undefined ? rules.tenure_months : integer(input.tenure_months, 'loan term between 1 and 60 months', 1, 60);
    requireCondition(amount >= rules.minimum_paise && (amount - rules.minimum_paise) % rules.increment_paise === 0, 422, 'Use the minimum loan amount and increment in Loan Rules.');
    const fee = Number((BigInt(amount) * BigInt(rules.deduction_bps) + 5000n) / 10000n);
    const regular = Math.floor(amount / term);
    requireCondition(regular > 0 && amount - fee > 0, 422, 'The loan must have a positive payout and instalments.');
    const loan = (await client.query(`INSERT INTO loans(customer_id,principal_paise,deduction_paise,disbursed_paise,deduction_bps,tenure_months,due_day,start_date,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [input.customer_id, amount, fee, amount - fee, rules.deduction_bps, term, rules.due_day, start, actor.id])).rows[0];
    for (let number = 1; number <= term; number++) {
      const installmentAmount = number === term ? amount - regular * (number - 1) : regular;
      await client.query('INSERT INTO installments(loan_id,installment_no,due_date,amount_paise) VALUES($1,$2,$3,$4)', [loan.id, number, dueDate(start, number, rules.due_day), installmentAmount]);
    }
    await audit(client, actor, 'loan.created', loanCode(loan.id));
    return loan;
  });
}

export async function recordPayment(pool, actor, input, foreclosure = false) {
  requireRole(actor, ...(foreclosure ? ['admin'] : ['admin', 'employee']));
  const date = calendarDate(input.payment_date || indiaToday());
  requireCondition(['Cash', 'UPI', 'Bank Transfer'].includes(input.mode), 422, 'Select a payment method.');
  return transaction(pool, async client => {
    const loan = await visibleLoan(client, actor, input.loan_id, true);
    const total = (await client.query('SELECT COALESCE(sum(amount_paise),0)::bigint amount FROM installments WHERE loan_id=$1', [loan.id])).rows[0].amount;
    requireCondition(total === loan.principal_paise, 409, 'The repayment schedule does not match the loan principal. Admin must review Financial checks before collecting.');
    const params = [loan.id];
    if (!foreclosure) params.push(integer(input.installment_id, 'instalment'));
    const entries = (await client.query(`SELECT * FROM installments WHERE loan_id=$1 AND paid_payment_id IS NULL
      ${foreclosure ? '' : 'AND id=$2'} ORDER BY installment_no FOR UPDATE`, params)).rows;
    requireCondition(entries.length, 409, 'This instalment is already paid or no balance remains.');
    const amount = entries.reduce((sum, entry) => sum + entry.amount_paise, 0);
    const payment = (await client.query(`INSERT INTO payments(loan_id,customer_id,amount_paise,payment_date,mode,type,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,amount_paise`, [loan.id, loan.customer_id, amount, date, input.mode, foreclosure ? 'FORECLOSURE' : 'INSTALLMENT', actor.id])).rows[0];
    for (const entry of entries) {
      await client.query('INSERT INTO payment_allocations(payment_id,installment_id,installment_no,amount_paise) VALUES($1,$2,$3,$4)', [payment.id, entry.id, entry.installment_no, entry.amount_paise]);
      await client.query('UPDATE installments SET paid_payment_id=$1,paid_date=$2 WHERE id=$3', [payment.id, date, entry.id]);
    }
    await client.query("UPDATE loans SET status=CASE WHEN EXISTS(SELECT 1 FROM installments WHERE loan_id=$1 AND paid_payment_id IS NULL) THEN 'ACTIVE' ELSE 'COMPLETED' END WHERE id=$1", [loan.id]);
    await audit(client, actor, foreclosure ? 'loan.closed' : 'payment.recorded', `${receiptCode(payment.id)} / ${loanCode(loan.id)}`);
    return payment;
  });
}

export async function voidPayment(pool, actor, input) {
  requireRole(actor, 'admin');
  const id = integer(input.id, 'receipt');
  const reason = text(input.reason, 'reason', 300);
  return transaction(pool, async client => {
    const payment = (await client.query('SELECT * FROM payments WHERE id=$1', [id])).rows[0];
    requireCondition(payment, 404, 'Receipt not found.');
    await visibleLoan(client, actor, payment.loan_id, true);
    const current = (await client.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [id])).rows[0];
    requireCondition(!current.voided_at, 409, 'This receipt was already voided.');
    await client.query('UPDATE payments SET voided_at=now(),voided_by=$1,void_reason=$2 WHERE id=$3', [actor.id, reason, id]);
    await client.query('UPDATE installments SET paid_payment_id=NULL,paid_date=NULL WHERE paid_payment_id=$1', [id]);
    await client.query("UPDATE loans SET status='ACTIVE' WHERE id=$1", [payment.loan_id]);
    await audit(client, actor, 'payment.voided', `${receiptCode(id)} / ${reason}`);
    return { id };
  });
}

export async function editInstallment(pool, actor, input) {
  requireRole(actor, 'admin');
  const id = integer(input.id, 'instalment');
  const amount = paise(input.amount);
  const date = calendarDate(input.due_date);
  requireCondition(amount > 0, 422, 'The instalment must be positive.');
  return transaction(pool, async client => {
    const original = (await client.query('SELECT loan_id FROM installments WHERE id=$1', [id])).rows[0];
    requireCondition(original, 404, 'Instalment not found.');
    const loan = await visibleLoan(client, actor, original.loan_id, true);
    const entries = (await client.query('SELECT * FROM installments WHERE loan_id=$1 ORDER BY installment_no FOR UPDATE', [loan.id])).rows;
    const entry = entries.find(item => item.id === id);
    requireCondition(!entry.paid_payment_id, 409, 'Void the receipt before editing a paid instalment.');
    const total = entries.reduce((sum, item) => sum + item.amount_paise, 0);
    const balancing = entries.filter(item => item.id !== id && !item.paid_payment_id).at(-1);
    const balance = balancing ? loan.principal_paise - amount - entries.filter(item => item.id !== id && item.id !== balancing.id).reduce((sum, item) => sum + item.amount_paise, 0) : 0;
    if (amount !== entry.amount_paise || total !== loan.principal_paise) {
      requireCondition(balancing ? balance > 0 : entries.filter(item => item.id !== id).reduce((sum,item) => sum+item.amount_paise,0)+amount === loan.principal_paise, 409, 'This amount cannot preserve the loan total. Choose a smaller amount or review the remaining schedule.');
      const reason = text(input.reason, 'reason for the EMI adjustment', 300);
      if (balancing) await client.query('UPDATE installments SET amount_paise=$1 WHERE id=$2', [balance, balancing.id]);
      await audit(client, actor, 'installment.balanced', `Loan ${loan.id}: instalment ${id} ${entry.amount_paise}->${amount}; balancing instalment ${balancing?.id || 'none'} ${balancing?.amount_paise || 0}->${balance}. ${reason}`);
    }
    await client.query('UPDATE installments SET amount_paise=$1,due_date=$2 WHERE id=$3', [amount, date, id]);
    await audit(client, actor, 'installment.updated', `Instalment ${id}, from ${entry.amount_paise} paise on ${entry.due_date} to ${amount} paise on ${date}`);
    return { id };
  });
}

export async function saveSettings(pool, actor, input) {
  requireRole(actor, 'admin');
  const fee = paise(input.deduction_percent);
  const months = integer(input.tenure_months, 'term', 1, 60);
  const day = integer(input.due_day, 'due day', 1, 28);
  const minimum = paise(input.minimum_amount);
  const increment = paise(input.increment_amount);
  requireCondition(fee < 10000 && minimum >= 100 && increment > 0, 422, 'Check the deduction and loan amounts.');
  const values = [text(input.business_name, 'business name'), text(input.branch, 'branch', 80, false),
    text(input.phone, 'phone', 25, false), text(input.address, 'address', 500, false), text(input.receipt_footer, 'receipt footer', 200, false),
    fee, months, day, minimum, increment];
  return transaction(pool, async client => {
    await client.query(`UPDATE settings SET business_name=$1,branch=$2,phone=$3,address=$4,receipt_footer=$5,
      deduction_bps=$6,tenure_months=$7,due_day=$8,minimum_paise=$9,increment_paise=$10 WHERE id=1`, values);
    await audit(client, actor, 'settings.updated', `New-loan defaults saved: ${fee / 100}% / ${months} months / due day ${day}`);
    return settings(client);
  });
}

export async function readResource(pool, actor, resource, input = {}) {
  switch (resource) {
    case 'bootstrap': return bootstrap(pool, actor);
    case 'collections': return collections(pool, actor);
    case 'accounts': return accounts(pool, actor);
    case 'trash': return trashRecords(pool, actor);
    case 'financial-checks': return financialChecks(pool, actor);
    case 'auth-cleanup':
      requireRole(actor,'admin');
      return (await pool.query('SELECT count(*)::int pending FROM saradha_private.auth_cleanup')).rows[0];
    case 'loan': {
      const loan = await visibleLoan(pool, actor, input.id);
      loan.schedule = (await pool.query('SELECT * FROM installments WHERE loan_id=$1 ORDER BY installment_no', [loan.id])).rows;
      loan.installment_count = loan.schedule.length;
      loan.paid_count = loan.schedule.filter(item => item.paid_payment_id).length;
      loan.outstanding_paise = loan.schedule.filter(item => !item.paid_payment_id).reduce((total, item) => total + item.amount_paise, 0);
      return loan;
    }
    case 'receipt': {
      const receipt = (await pool.query('SELECT p.*,c.name customer_name FROM payments p JOIN customers c ON c.id=p.customer_id WHERE p.id=$1', [integer(input.id, 'receipt')])).rows[0];
      requireCondition(receipt, 404, 'Receipt not found.');
      await visibleLoan(pool, actor, receipt.loan_id);
      receipt.installment_nos = (await pool.query('SELECT installment_no FROM payment_allocations WHERE payment_id=$1 ORDER BY installment_no', [receipt.id])).rows.map(item => item.installment_no);
      return receipt;
    }
    case 'activity':
      requireRole(actor, 'admin');
      return (await pool.query('SELECT a.*,p.display_name FROM audit_log a JOIN profiles p ON p.id=a.actor_id ORDER BY a.id DESC LIMIT 200')).rows;
    default: throw new AppError(404, 'Unknown endpoint.');
  }
}


const trashTypes = { customer: 'customers', loan: 'loans', employee: 'profiles' };

export async function trashRecords(pool, actor) {
  requireRole(actor, 'admin');
  const result = await pool.query(`
    SELECT 'customer' kind,c.id,c.name label,c.deleted_at,c.deleted_at+interval '30 days' restore_until,
      c.deleted_at>now()-interval '30 days' can_restore,false parent_deleted,p.display_name deleted_by_name,
      CASE WHEN c.phone_released_at IS NOT NULL THEN 'released'
        WHEN EXISTS(SELECT 1 FROM loans l LEFT JOIN installments i ON i.loan_id=l.id WHERE l.customer_id=c.id
          GROUP BY l.id HAVING count(*) FILTER(WHERE i.id IS NOT NULL AND i.paid_payment_id IS NULL)>0 OR coalesce(sum(i.amount_paise),0)<>l.principal_paise) THEN 'balance_blocked'
        WHEN c.cleanup_failed_at IS NOT NULL THEN 'pending'
        WHEN c.deleted_at<=now()-interval '30 days' THEN 'due' ELSE 'restorable' END cleanup_status
    FROM customers c LEFT JOIN profiles p ON p.id=c.deleted_by WHERE c.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'loan',l.id,c.name,l.deleted_at,l.deleted_at+interval '30 days',
      l.deleted_at>now()-interval '30 days' AND c.deleted_at IS NULL,c.deleted_at IS NOT NULL,p.display_name,'retained'
    FROM loans l JOIN customers c ON c.id=l.customer_id LEFT JOIN profiles p ON p.id=l.deleted_by WHERE l.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'employee',e.id,e.display_name,e.deleted_at,e.deleted_at+interval '30 days',
      e.deleted_at>now()-interval '30 days',false,p.display_name,'retained'
    FROM profiles e LEFT JOIN profiles p ON p.id=e.deleted_by WHERE e.role='employee' AND e.deleted_at IS NOT NULL
    ORDER BY deleted_at DESC`);
  return result.rows;
}

export async function changeTrash(pool, actor, input, restore = false) {
  requireRole(actor, 'admin');
  const kind = String(input.kind);
  const table = trashTypes[kind];
  requireCondition(table, 422, 'Choose a customer, loan or employee record.');
  const id = integer(input.id, 'record');
  return transaction(pool, async client => {
    const record = (await client.query(`SELECT *,deleted_at>now()-interval '30 days' restorable FROM ${table} WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    requireCondition(record && (kind !== 'employee' || record.role === 'employee'), 404, 'Record not found.');
    if (restore) {
      requireCondition(record.deleted_at, 409, 'This record is already active.');
      requireCondition(record.restorable && !record.phone_released_at, 410, 'The 30-day restore period has ended.');
      if (kind === 'loan') await visibleCustomer(client, actor, record.customer_id);
    } else {
      requireCondition(!record.deleted_at, 409, 'This record is already in Trash.');
      if (kind === 'loan') await visibleCustomer(client, actor, record.customer_id);
      if (kind !== 'employee') {
        const pending = (await client.query(`SELECT EXISTS(SELECT 1 FROM loans l LEFT JOIN installments i ON i.loan_id=l.id
          WHERE ${kind === 'customer' ? 'l.customer_id' : 'l.id'}=$1 GROUP BY l.id
          HAVING count(i.id) FILTER(WHERE i.paid_payment_id IS NULL)>0 OR COALESCE(sum(i.amount_paise),0)<>l.principal_paise) unpaid`, [id])).rows[0].unpaid;
        requireCondition(!pending, 409, 'Cannot delete a customer or loan with unpaid instalments or a mismatched schedule. Review Financial checks first.');
      }
    }
    await client.query(`UPDATE ${table} SET deleted_at=${restore ? 'NULL' : 'now()'},deleted_by=$1 WHERE id=$2`, [restore ? null : actor.id, id]);
    if (!restore && kind !== 'loan') {
      const condition = kind === 'customer' ? 'customer_id=$1' : 'id=$1';
      await client.query(`UPDATE profiles SET session_version=session_version+1 WHERE ${condition}`, [id]);
      await client.query(`DELETE FROM saradha_private.otp_challenges WHERE user_id IN (SELECT id FROM profiles WHERE ${condition})`, [id]);
      await client.query(`DELETE FROM saradha_private.sessions WHERE user_id IN (SELECT id FROM profiles WHERE ${condition})`, [id]);
    }
    await audit(client, actor, restore ? 'record.restored' : 'record.trashed', `${kind} / ${id}`);
    return { id, kind };
  }, true);
}


export async function financialChecks(pool, actor) {
  requireRole(actor, 'admin');
  return (await pool.query(`SELECT l.id,l.customer_id,c.name customer_name,c.phone_released_at,
    l.principal_paise,l.deleted_at loan_deleted_at,c.deleted_at customer_deleted_at,
    COALESCE(sum(i.amount_paise),0)::bigint schedule_paise,
    COALESCE(sum(i.amount_paise) FILTER(WHERE i.paid_payment_id IS NULL),0)::bigint outstanding_paise
    FROM loans l JOIN customers c ON c.id=l.customer_id LEFT JOIN installments i ON i.loan_id=l.id
    GROUP BY l.id,c.id HAVING COALESCE(sum(i.amount_paise),0)<>l.principal_paise
      OR ((l.deleted_at IS NOT NULL OR c.deleted_at IS NOT NULL) AND count(i.id) FILTER(WHERE i.paid_payment_id IS NULL)>0)
    ORDER BY l.id`)).rows;
}
