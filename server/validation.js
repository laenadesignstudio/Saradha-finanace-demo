import { requireCondition } from './errors.js';

export function text(value, label, maximum = 120, required = true) {
  const result = String(value ?? '').trim();
  requireCondition((!required || result.length > 0) && [...result].length <= maximum, 422, `Check the ${label} field.`);
  return result;
}

export function integer(value, label, minimum = 1, maximum = Number.MAX_SAFE_INTEGER) {
  requireCondition(/^\d+$/.test(String(value)), 422, `Enter a valid ${label}.`);
  const result = Number(value);
  requireCondition(Number.isSafeInteger(result) && result >= minimum && result <= maximum, 422, `Enter a valid ${label}.`);
  return result;
}

export function paise(value) {
  const source = String(value ?? '');
  requireCondition(/^\d{1,10}(?:\.\d{1,2})?$/.test(source), 422, 'Enter an amount with at most two decimal places.');
  const [whole, fraction = ''] = source.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function calendarDate(value) {
  const source = String(value ?? '');
  const date = new Date(`${source}T00:00:00Z`);
  requireCondition(/^\d{4}-\d{2}-\d{2}$/.test(source) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === source, 422, 'Enter a valid calendar date.');
  return source;
}

export function dueDate(start, number, day) {
  calendarDate(start);
  const [year, month] = start.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + number, day)).toISOString().slice(0, 10);
}

export function indiaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function mobileNumber(value, allowTestNumber = false) {
  const source = String(value ?? '').trim().replace(/[௦-௯]/g, digit => String(digit.charCodeAt(0) - 0x0be6)).replace(/[\s()-]/g, '');
  const match = source.match(allowTestNumber ? /^(?:\+?91|0)?(\d{10})$/ : /^(?:\+?91|0)?([6-9]\d{9})$/);
  requireCondition(match, 422, 'Enter a valid 10-digit Indian mobile number.');
  return `+91${match[1]}`;
}
