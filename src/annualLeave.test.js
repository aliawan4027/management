import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAnnualLeave, leaveAllowance, leaveBonus } from './annualLeave.js';
import { monthlySpend } from './monthlySpend.js';

const approvals = { teamLead: true, itLead: true, ceo: true };
const request = (id, startDate, endDate, type = 'casual', approved = true) => ({
  id, userId: 'a', startDate, endDate, type, approvals: approved ? approvals : { ...approvals, ceo: false },
});

test('approved dates and recorded full-day absences count once, with present and WFH taking precedence', () => {
  const attendance = {
    '2027-01-04': { a: 'leave' }, '2027-01-05': { a: 'present' },
    '2027-01-06': { a: 'wfh' }, '2027-01-07': { a: 'short leave' },
    '2027-01-08': { a: 'absent' },
  };
  const before = JSON.stringify(attendance);
  const result = applyAnnualLeave(attendance, [
    request('1', '2027-01-04', '2027-01-07'), request('2', '2027-01-04', '2027-01-04'),
    request('3', '2027-01-11', '2027-01-11', 'sick', false),
  ], ['2027']);
  assert.equal(result.balances['2027'].a, 28);
  assert.equal(result.attendance['2027-01-08'].a.status, 'leave');
  assert.equal(result.attendance['2027-01-05'].a, 'present');
  assert.equal(result.attendance['2027-01-11'], undefined);
  assert.equal(JSON.stringify(attendance), before);
});

test('the combined allowance resets each year regardless of request type', () => {
  const result = applyAnnualLeave({}, [
    request('1', '2026-12-31', '2027-01-11', 'sick'),
    request('2', '2027-01-12', '2027-02-15', 'casual'),
    request('3', '2028-01-03', '2028-01-03', 'casual'),
  ], ['2026', '2027', '2028']);
  assert.deepEqual(result.balances['2026'], {});
  assert.equal(result.balances['2027'].a, 0);
  assert.equal(result.attendance['2027-01-11'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-12'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-15'].a.status, 'absent');
  assert.equal(result.balances['2028'].a, 29);
});

test('recorded full-day absences consume only weekdays after the start date', () => {
  const attendance = Object.fromEntries(Array.from({ length: 46 }, (_, i) => [
    new Date(Date.UTC(2027, 0, i + 1)).toISOString().slice(0, 10), { a: 'absent' },
  ]));
  const result = applyAnnualLeave(attendance, [], ['2027']);
  assert.equal(result.balances['2027'].a, 0);
  assert.equal(result.attendance['2027-01-04'].a.status, 'leave');
  assert.equal(result.attendance['2027-01-09'].a, 'absent');
  assert.equal(result.attendance['2027-02-12'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-13'].a, 'absent');
  assert.equal(result.attendance['2027-02-15'].a.status, 'absent');
});

test('automatic leave uses completed weekdays from 4 January and respects recorded presence', () => {
  const attendance = {
    '2027-01-05': { a: 'present' }, '2027-01-06': { a: 'wfh' },
    '2027-01-07': { a: 'short leave' },
  };
  const result = applyAnnualLeave(attendance, [], ['2027'], {
    members: [{ id: 'a' }], today: '2027-01-12',
  });
  assert.equal(result.balances['2027'].a, 27);
  assert.equal(result.attendance['2027-01-04'].a.status, 'leave');
  assert.equal(result.attendance['2027-01-08'].a.status, 'leave');
  for (const date of ['2027-01-01', '2027-01-09', '2027-01-10', '2027-01-12']) assert.equal(result.attendance[date], undefined);
  assert.equal(result.attendance['2027-01-05'].a, 'present');
});

test('automatic leave stops at 30 and respects membership dates', () => {
  const result = applyAnnualLeave({}, [], ['2027'], {
    members: [{ id: 'a' }, { id: 'b', createdAt: '2027-02-01', active: false, leftAt: '2027-02-04' }],
    today: '2027-02-16',
  });
  assert.equal(result.balances['2027'].a, 0);
  assert.equal(result.attendance['2027-02-12'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-15'].a.status, 'absent');
  assert.equal(result.balances['2027'].b, 27);
  assert.equal(result.attendance['2027-02-04'].b, undefined);
});

test('reward days are per member and year and extend the combined allowance', () => {
  const members = [
    { id: 'a', leaveBonuses: { '2027': { days: 2, reason: 'Weekend work' } } },
    { id: 'b' },
  ];
  assert.equal(leaveAllowance(members[0], '2027'), 32);
  assert.equal(leaveAllowance(members[0], '2028'), 30);
  assert.equal(leaveBonus({ leaveBonuses: { '2027': { days: -1 } } }, '2027'), 0);
  const result = applyAnnualLeave({}, [], ['2027'], { members, today: '2027-02-18' });
  assert.equal(result.attendance['2027-02-15'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-16'].a.status, 'leave');
  assert.equal(result.attendance['2027-02-17'].a.status, 'absent');
  assert.equal(result.attendance['2027-02-15'].b.status, 'absent');
  assert.equal(result.balances['2027'].a, 0);
});

test('a manually cleared attendance mark stays unmarked instead of becoming automatic leave', () => {
  const attendance = { '2027-01-04': { a: { status: '', manualOverride: true } } };
  const result = applyAnnualLeave(attendance, [], ['2027'], {
    members: [{ id: 'a' }],
    today: '2027-01-06',
  });
  assert.deepEqual(result.attendance['2027-01-04'].a, { status: '', manualOverride: true });
  assert.equal(result.attendance['2027-01-05'].a.status, 'leave');
  assert.equal(result.balances['2027'].a, 29);
});

test('weekend overtime does not infer leave for any member', () => {
  const attendance = { '2027-01-02': { a: 'present' } };
  const result = applyAnnualLeave(attendance, [], ['2027'], {
    members: [{ id: 'a' }, { id: 'b' }],
    today: '2027-01-04',
  });
  assert.equal(result.attendance['2027-01-02'].a, 'present');
  assert.equal(result.attendance['2027-01-02'].b, undefined);
  assert.equal(result.attendance['2027-01-03'], undefined);
});

test('monthly spend includes deductions and bills only in the selected month', () => {
  const cash = [
    { type: 'addition', amount: 1000, date: '2027-01-01' },
    { type: 'deduction', amount: 12.35, date: '2027-01-02' },
    { type: 'deduction', amount: 100, date: '2026-12-31' },
  ];
  const bills = [{ amount: 7.65, amountDate: '2027-01-03' }, { amount: 40, amountDate: '2027-02-01' }];
  assert.deepEqual(monthlySpend(cash, bills, '2027-01'), { cash: 12.35, bills: 7.65, total: 20 });
  assert.deepEqual(monthlySpend(cash, bills, '2027-03'), { cash: 0, bills: 0, total: 0 });
});
