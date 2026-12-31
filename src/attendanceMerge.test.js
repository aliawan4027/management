import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAttendance, pairPunches } from './attendanceMerge.js';

const at = (time) => `2026-06-15T${time}:00+05:00`;

test('pairs arrival, breaks and departure in time order, removing repeats within two minutes', () => {
  const result = pairPunches(['17:00', '09:00', '09:02', '12:00', '12:30'].map(at), true);
  assert.deepEqual(result.breaks, [{ start: '12:00', end: '12:30' }]);
  assert.equal(result.arrivalTime, '09:00');
  assert.equal(result.departureTime, '17:00');
  assert.equal(result.needsReview, false);
});

test('an ongoing break is never treated as departure', () => {
  const result = pairPunches(['09:00', '12:00'].map(at), false);
  assert.equal(result.departureTime, '');
  assert.equal(result.openBreak, true);
  assert.equal(result.inProgress, true);
});

test('an odd closed day needs review and does not invent a departure', () => {
  const result = pairPunches(['09:00', '12:00', '12:30'].map(at), true);
  assert.equal(result.needsReview, true);
  assert.equal(result.departureTime, '');
  assert.deepEqual(result.breaks, [{ start: '12:00', end: '12:30' }]);
});

test('manual statuses and times win without mutating history', () => {
  const attendance = { '2026-06-15': { a: { status: 'leave' }, b: { status: 'short leave' } } };
  const offTimes = [{ id: 'manual', date: '2026-06-15', userId: 'b', arrivalTime: '10:00' }];
  const before = JSON.stringify({ attendance, offTimes });
  const logs = ['1', '2', '3'].flatMap((deviceUserId) => ['09:00', '17:00'].map((time) =>
    ({ k50UserId: deviceUserId, timestamp: at(time) })));
  const mappings = ['a', 'b', 'c'].map((memberId, i) => ({ k50UserId: String(i + 1), memberId }));
  const merged = mergeAttendance({ logs, mappings, attendance, offTimes, isDayClosed: () => true });
  assert.equal(merged.attendance['2026-06-15'].a.status, 'leave');
  assert.equal(merged.attendance['2026-06-15'].b.status, 'short leave');
  assert.equal(merged.attendance['2026-06-15'].c.status, 'present');
  assert.equal(merged.offTimes.find((record) => record.userId === 'a'), undefined);
  assert.equal(merged.offTimes.find((record) => record.userId === 'b').arrivalTime, '10:00');
  assert.equal(JSON.stringify({ attendance, offTimes }), before);
});

test('Karachi calendar day is used and unmapped scans are ignored', () => {
  const logs = [{ k50UserId: '1', timestamp: '2026-06-14T20:30:00Z' },
    { k50UserId: '2', timestamp: at('09:00') }];
  const result = mergeAttendance({ logs, mappings: [{ k50UserId: '1', memberId: 'a' }], isDayClosed: () => true });
  assert.equal(result.attendance['2026-06-15'].a.status, 'present');
  assert.equal(result.offTimes[0].needsReview, true);
  assert.equal(result.offTimes[0].arrivalTime, '01:30');
  assert.equal(Object.keys(result.attendance).length, 1);
});

test('uses the supplied Karachi date and time and preserves manual timing', () => {
  const logs = [
    { k50UserId: '7', date: '2026-06-15', time: '09:00:00' },
    { k50UserId: '7', date: '2026-06-15', time: '17:00:00' },
  ];
  const mappings = [{ k50UserId: '7', memberId: 'a' }];
  const manual = { id: 'manual', date: '2026-06-15', userId: 'a', arrivalTime: '10:00', departureTime: '16:00' };
  const result = mergeAttendance({ logs, mappings, offTimes: [manual], isDayClosed: () => true });
  assert.equal(result.attendance['2026-06-15'].a.status, 'present');
  assert.deepEqual(result.offTimes, [manual]);
});

test('an incomplete device day is flagged on attendance and timing', () => {
  const result = mergeAttendance({
    logs: [{ k50UserId: '7', date: '2026-06-15', time: '09:00:00' }],
    mappings: [{ k50UserId: '7', memberId: 'a' }],
    isDayClosed: () => true,
  });
  assert.equal(result.attendance['2026-06-15'].a.needsReview, true);
  assert.equal(result.offTimes[0].needsReview, true);
  assert.equal(result.offTimes[0].departureTime, '');
});
