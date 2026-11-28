import { transaction } from './db.js';
import { requireCondition, requireRole } from './errors.js';
import { audit, bootstrap } from './domain.js';
import { calendarDate, integer, mobileNumber, text } from './validation.js';

export async function exportFinancial(pool, actor) {
  requireRole(actor, 'admin');
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const state = await bootstrap(client, actor, true);
    for (const payment of state.payments) {
      payment.allocations = (await client.query('SELECT installment_no,amount_paise FROM payment_allocations WHERE payment_id=$1 ORDER BY installment_no', [payment.id])).rows;
    }
    await client.query('COMMIT');
    return { format: 'saradha-finance', version: 1, exported_at: new Date().toISOString(), settings: state.settings,
      customers: state.customers, loans: state.loans, receipts: state.payments };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function sourceKey(value) {
  return String(integer(value, 'backup record ID'));
}

export async function importFinancial(pool, actor, input) {
  requireRole(actor, 'admin');
  const backup = input.backup || input;
  requireCondition(backup && (backup.demo === true || (backup.format === 'saradha-finance' && backup.version === 1)), 422, 'Choose a Saradha Finance financial backup or an exported client-prototype backup.');
  for (const key of ['customers', 'loans', 'receipts']) {
    requireCondition(Array.isArray(backup[key]) && backup[key].length <= 100000, 422, `Check the backup ${key}.`);
  }
  return transaction(pool, async client => {
    const counts = (await client.query('SELECT (SELECT count(*) FROM customers)+(SELECT count(*) FROM loans)+(SELECT count(*) FROM payments) records')).rows[0].records;
    requireCondition(counts === 0, 409, 'Import requires an empty financial workspace.');
    const customerIds = new Map();
    const loanIds = new Map();
    const installmentIds = new Map();
    const paymentIds = new Map();
    for (const customer of backup.customers) {
      const key = sourceKey(customer.id);
      requireCondition(!customerIds.has(key), 422, 'The backup has duplicate customer IDs.');
      const deletedTime = customer.deleted_at ? new Date(customer.deleted_at) : null;
      requireCondition(!deletedTime || (Number.isFinite(deletedTime.getTime()) && deletedTime.getTime() <= Date.now()), 422, 'Check the customer deletion time.');
      const unpaid = backup.loans.some(loan => String(loan.customer_id) === key && loan.schedule?.some(entry => !entry.paid_payment_id));
      const expired = deletedTime && (!unpaid || customer.phone_released_at) && deletedTime.getTime() <= Date.now() - 30 * 86400000;
      let releasedTime = customer.phone_released_at ? new Date(customer.phone_released_at) : null;
      requireCondition(!releasedTime || (expired && Number.isFinite(releasedTime.getTime()) && releasedTime.getTime() >= deletedTime.getTime() + 30 * 86400000 && releasedTime.getTime() <= Date.now()), 422, 'Check the phone release time.');
      // Financial imports contain no Auth identities: expired copies can be anonymized immediately.
      if (expired && !releasedTime) releasedTime = new Date();
      const saved = (await client.query('INSERT INTO customers(id,name,phone,address,identity_reference,created_by,deleted_at,deleted_by,phone_released_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
        [integer(customer.id, 'customer ID'), expired ? `Deleted customer #${customer.id}` : text(customer.name, 'customer name'),
          expired ? '' : mobileNumber(customer.phone, true), expired ? '' : text(customer.address, 'address', 500, false),
          expired ? '' : text(customer.identity_reference, 'identity reference', 50, false), actor.id, deletedTime, deletedTime ? actor.id : null, releasedTime])).rows[0];
      customerIds.set(key, saved.id);
    }
    for (const loan of backup.loans) {
      const key = sourceKey(loan.id);
      const customerId = customerIds.get(sourceKey(loan.customer_id));
      requireCondition(!loanIds.has(key) && customerId && Array.isArray(loan.schedule) && loan.schedule.length > 0 && loan.schedule.length <= 60, 422, 'Check the backup loan and repayment schedule.');
      const principal = integer(loan.principal_paise, 'principal in paise');
      const fee = integer(loan.deduction_paise, 'deduction in paise', 0);
      const disbursed = integer(loan.disbursed_paise, 'payout in paise');
      requireCondition(principal === fee + disbursed, 422, 'The backup loan payout does not match its principal and deduction.');
      const months = integer(loan.tenure_months, 'term', 1, 60);
      requireCondition(loan.schedule.length === months, 422, 'The saved term and schedule length disagree.');
      const saved = (await client.query(`INSERT INTO loans(id,customer_id,principal_paise,deduction_paise,disbursed_paise,deduction_bps,tenure_months,due_day,start_date,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [integer(loan.id, 'loan ID'), customerId, principal, fee, disbursed,
        integer(loan.deduction_bps, 'deduction', 0, 9999), months, integer(loan.due_day, 'due day', 1, 28), calendarDate(loan.start_date), actor.id])).rows[0];
      requireCondition(loan.schedule.reduce((sum, entry) => sum + integer(entry.amount_paise, 'instalment in paise'), 0) === principal, 422, 'The backup schedule total must equal the loan principal.');
      loanIds.set(key, { id: saved.id, customerId, source: loan });
      const seen = new Set();
      for (const entry of loan.schedule) {
        const number = integer(entry.installment_no, 'instalment number', 1, months);
        requireCondition(!seen.has(number), 422, 'The backup has duplicate instalment numbers.');
        seen.add(number);
        const installment = (await client.query('INSERT INTO installments(id,loan_id,installment_no,due_date,amount_paise) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [integer(entry.id, 'instalment ID'), saved.id, number, calendarDate(entry.due_date), integer(entry.amount_paise, 'instalment in paise')])).rows[0];
        installmentIds.set(`${key}/${number}`, { id: installment.id, source: entry });
      }
    }
    for (const payment of [...backup.receipts].sort((a, b) => a.id - b.id)) {
      const key = sourceKey(payment.id);
      const sourceLoanKey = sourceKey(payment.loan_id);
      const loan = loanIds.get(sourceLoanKey);
      requireCondition(!paymentIds.has(key) && loan && customerIds.get(sourceKey(payment.customer_id)) === loan.customerId, 422, 'Check the backup receipt customer and loan.');
      const allocations = payment.allocations || (payment.installment_nos || []).map(number => ({
        installment_no: number, amount_paise: installmentIds.get(`${sourceLoanKey}/${number}`)?.source.amount_paise,
      }));
      requireCondition(Array.isArray(allocations) && allocations.length > 0, 422, 'The backup receipt needs its instalment allocations.');
      requireCondition(['INSTALLMENT', 'FORECLOSURE'].includes(payment.type) && ['Cash', 'UPI', 'Bank Transfer'].includes(payment.mode), 422, 'Check the receipt type and payment method.');
      const total = allocations.reduce((sum, allocation) => sum + integer(allocation.amount_paise, 'receipt allocation'), 0);
      requireCondition(total === integer(payment.amount_paise, 'receipt amount'), 422, 'The receipt amount disagrees with its allocations.');
      const date = calendarDate(payment.payment_date);
      const saved = (await client.query(`INSERT INTO payments(id,loan_id,customer_id,amount_paise,payment_date,mode,type,created_by,voided_at,voided_by,void_reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [integer(payment.id, 'receipt ID'), loan.id, loan.customerId, total, date, payment.mode, payment.type, actor.id,
        payment.voided_at ? new Date(payment.voided_at).toISOString() : null, payment.voided_at ? actor.id : null, text(payment.void_reason, 'void reason', 300, false)])).rows[0];
      const seen = new Set();
      for (const allocation of allocations) {
        const number = integer(allocation.installment_no, 'instalment number');
        const entry = installmentIds.get(`${sourceLoanKey}/${number}`);
        requireCondition(entry && !seen.has(number), 422, 'The receipt references an unavailable or duplicate instalment.');
        seen.add(number);
        await client.query('INSERT INTO payment_allocations(payment_id,installment_id,installment_no,amount_paise) VALUES($1,$2,$3,$4)', [saved.id, entry.id, number, allocation.amount_paise]);
        if (!payment.voided_at) {
          requireCondition(String(entry.source.paid_payment_id) === key && entry.source.amount_paise === allocation.amount_paise && entry.source.paid_date === date, 422, 'Payment and instalment records disagree.');
          await client.query('UPDATE installments SET paid_payment_id=$1,paid_date=$2 WHERE id=$3', [saved.id, date, entry.id]);
        }
      }
      paymentIds.set(key, { ...payment, id: saved.id });
    }
    for (const entry of installmentIds.values()) {
      if (entry.source.paid_payment_id) {
        const payment = paymentIds.get(sourceKey(entry.source.paid_payment_id));
        const saved = (await client.query('SELECT paid_payment_id FROM installments WHERE id=$1', [entry.id])).rows[0];
        requireCondition(payment && !payment.voided_at && saved.paid_payment_id === payment.id, 422, 'A paid instalment is missing its valid receipt.');
      }
    }
    for (const loan of loanIds.values()) {
      await client.query("UPDATE loans SET status=CASE WHEN EXISTS(SELECT 1 FROM installments WHERE loan_id=$1 AND paid_payment_id IS NULL) THEN 'ACTIVE' ELSE 'COMPLETED' END WHERE id=$1", [loan.id]);
    }
    // Preserve deletion times so importing a backup cannot reset the restore window.
    for (const [table, records] of [['customers', backup.customers], ['loans', backup.loans]]) {
      for (const record of records) {
        if (record.deleted_at) {
          const time = new Date(record.deleted_at);
          requireCondition(Number.isFinite(time.getTime()) && time.getTime() <= Date.now(), 422, 'Check the deletion time in the backup.');
          await client.query(`UPDATE ${table} SET deleted_at=$1,deleted_by=$2 WHERE id=$3`, [time.toISOString(), actor.id, integer(record.id, 'record')]);
        }
      }
    }
    const rules = backup.settings;
    if (rules) {
      await client.query(`UPDATE settings SET business_name=$1,branch=$2,phone=$3,address=$4,receipt_footer=$5,deduction_bps=$6,tenure_months=$7,due_day=$8,minimum_paise=$9,increment_paise=$10 WHERE id=1`,
        [text(rules.business_name, 'business name'), text(rules.branch, 'branch', 80, false), text(rules.phone, 'business phone', 25, false),
          text(rules.address, 'business address', 500, false), text(rules.receipt_footer, 'receipt footer', 200, false),
          integer(rules.deduction_bps, 'deduction', 0, 9999), integer(rules.tenure_months, 'term', 1, 60), integer(rules.due_day, 'due day', 1, 28),
          integer(rules.minimum_paise, 'minimum', 100), integer(rules.increment_paise, 'increment')]);
    }
    for (const table of ['customers', 'loans', 'installments', 'payments']) {
      await client.query(`SELECT setval(pg_get_serial_sequence($1,'id'),COALESCE((SELECT max(id) FROM ${table}),1),EXISTS(SELECT 1 FROM ${table}))`, [table]);
    }
    await audit(client, actor, 'backup.imported', `${customerIds.size} customers / ${loanIds.size} loans / ${paymentIds.size} receipts`);
    return { customers: customerIds.size, loans: loanIds.size, receipts: paymentIds.size };
  }, true);
}
