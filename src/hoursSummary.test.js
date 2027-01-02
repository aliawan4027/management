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

test('quarter, six month and year periods have calendar boundaries and weekday targets', () => {
  const quarter = hoursPeriod('2027-05-17', 'quarter');
  assert.equal(quarter.start, '2027-04-01');
  assert.equal(quarter.end, '2027-06-30');
  assert.equal(quarter.workingDays, quarter.dates.filter((date) => {
    const day = new Date(date + 'T00:00:00Z').getUTCDay();
    return day >= 1 && day <= 5;
  }).length);
  assert.equal(quarter.targetMinutes, quarter.workingDays * 480);

  const firstHalf = hoursPeriod('2027-04-12', 'half-year');
  assert.equal(firstHalf.start, '2027-01-01');
  assert.equal(firstHalf.end, '2027-06-30');
  const secondHalf = hoursPeriod('2027-10-12', 'half-year');
  assert.equal(secondHalf.start, '2027-07-01');
  assert.equal(secondHalf.end, '2027-12-31');
  const year = hoursPeriod('2028-02-12', 'year');
  assert.equal(year.start, '2028-01-01');
  assert.equal(year.end, '2028-12-31');
});

test('credit and debit use complete net hours, with breaks deducted', () => {
  const period = hoursPeriod('2027-01-04', 'week');
  const records = [
    { date: '2027-01-04', arrivalTime: '09:00', departureTime: '18:00', breaks: [{ start: '12:00', end: '13:00' }] },
    { date: '2027-01-05', arrivalTime: '09:00' },
    { date: '2027-01-11', arrivalTime: '09:00', departureTime: '18:00' },
  ];
  assert.equal(workedMinutes(records[0]), 480);
  assert.deepEqual(summarizeHours(records, period), { minutes: 480, weekendMinutes: 0, days: 1, credit: 0, debit: 1920 });
  const full = Array.from({ length: 5 }, (_, i) => ({ date: period.dates[i], arrivalTime: '09:00', departureTime: '18:00' }));
  assert.deepEqual(summarizeHours(full, period), { minutes: 2700, weekendMinutes: 0, days: 5, credit: 300, debit: 0 });
});

test('overnight shifts and zero balances are supported', () => {
  assert.equal(workedMinutes({ arrivalTime: '22:00', departureTime: '06:00' }), 480);
  const period = hoursPeriod('2027-01-04', 'week');
  const full = Array.from({ length: 5 }, (_, i) => ({ date: period.dates[i], arrivalTime: '09:00', departureTime: '17:00' }));
  assert.deepEqual(summarizeHours(full, period), { minutes: 2400, weekendMinutes: 0, days: 5, credit: 0, debit: 0 });
});

test('weekend work contributes to credit without adding a target', () => {
  const period = hoursPeriod('2027-01-09', 'week');
  const weekdays = period.dates.slice(0, 5).map((date) => ({ date, arrivalTime: '09:00', departureTime: '17:00' }));
  const weekend = [
    { date: '2027-01-09', arrivalTime: '10:00', departureTime: '16:00', breaks: [{ start: '12:00', end: '13:00' }] },
    { date: '2027-01-10', arrivalTime: '09:00', departureTime: '12:00' },
  ];
  assert.equal(period.targetMinutes, 2400);
  assert.deepEqual(summarizeHours([...weekdays, ...weekend], period), {
    minutes: 2880, weekendMinutes: 480, days: 7, credit: 480, debit: 0,
  });
  assert.equal(summarizeHours(weekend, hoursPeriod('2027-01-01', 'month')).weekendMinutes, 480);
});
