import test from 'node:test';
import assert from 'node:assert/strict';
import { hoursPeriod, summarizeHours, workedMinutes } from './hoursSummary.js';

test('weeks run Monday through Sunday across year boundaries with a 40-hour target', () => {
  const period = hoursPeriod('2027-01-01', 'week');
  assert.equal(period.start, '2026-12-28');
  assert.equal(period.end, '2027-01-03');
  assert.equal(period.workingDays, 5);
  assert.equal(period.targetMinutes, 2400);
  assert.equal(period.dates.length, 7);
});

test('months count weekdays including leap days without counting weekends', () => {
  const period = hoursPeriod('2028-02-15', 'month');
  assert.equal(period.start, '2028-02-01');
  assert.equal(period.end, '2028-02-29');
  assert.equal(period.workingDays, 21);
  assert.equal(period.targetMinutes, 10080);
});

test('credit and debit use complete net hours, with breaks deducted', () => {
  const period = hoursPeriod('2027-01-04', 'week');
  const records = [
    { date: '2027-01-04', arrivalTime: '09:00', departureTime: '18:00', breaks: [{ start: '12:00', end: '13:00' }] },
    { date: '2027-01-05', arrivalTime: '09:00' },
    { date: '2027-01-11', arrivalTime: '09:00', departureTime: '18:00' },
  ];
  assert.equal(workedMinutes(records[0]), 480);
  assert.deepEqual(summarizeHours(records, period), { minutes: 480, days: 1, credit: 0, debit: 1920 });
  const full = Array.from({ length: 5 }, (_, i) => ({ date: period.dates[i], arrivalTime: '09:00', departureTime: '18:00' }));
  assert.deepEqual(summarizeHours(full, period), { minutes: 2700, days: 5, credit: 300, debit: 0 });
});

test('overnight shifts and zero balances are supported', () => {
  assert.equal(workedMinutes({ arrivalTime: '22:00', departureTime: '06:00' }), 480);
  const period = hoursPeriod('2027-01-04', 'week');
  const full = Array.from({ length: 5 }, (_, i) => ({ date: period.dates[i], arrivalTime: '09:00', departureTime: '17:00' }));
  assert.deepEqual(summarizeHours(full, period), { minutes: 2400, days: 5, credit: 0, debit: 0 });
});
