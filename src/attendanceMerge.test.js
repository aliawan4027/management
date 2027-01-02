import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAttendance, pairPunches, recentPunchDays, toggleAttendanceMark } from './attendanceMerge.js';

const at = (time) => `2026-06-15T${time}:00+05:00`;
const atSeconds = (time) => `2026-06-15T${time}+05:00`;

test('Saturday and Sunday fingerprint days are visible and merge into attendance', () => {
  const logs = [
    { k50UserId: '1', date: '2027-01-09', time: '09:00:00' },
    { k50UserId: '1', date: '2027-01-09', time: '17:00:00' },
    { k50UserId: '1', date: '2027-01-10', time: '10:00:00' },
    { k50UserId: '2', date: '2027-01-10', time: '11:00:00' },
  ];
  const mappings = [{ k50UserId: '1', memberId: 'a' }];
  assert.deepEqual(recentPunchDays(logs, mappings), [
    { date: '2027-01-10', scans: 2, unmappedCount: 1 },
    { date: '2027-01-09', scans: 2, unmappedCount: 0 },
  ]);
  const result = mergeAttendance({ logs, mappings, isDayClosed: () => true });
  assert.equal(result.attendance['2027-01-09'].a.status, 'present');
  assert.equal(result.attendance['2027-01-10'].a.status, 'present');
  assert.equal(result.offTimes.find((item) => item.date === '2027-01-09').departureTime, '17:00');
  assert.equal(result.offTimes.find((item) => item.date === '2027-01-10').needsReview, true);
});

test('tapping present or absent again clears that mark', () => {
  assert.deepEqual(toggleAttendanceMark({ status: 'present' }, 'present'), { status: '', manualOverride: true });
  assert.deepEqual(toggleAttendanceMark('absent', 'absent'), { status: '', manualOverride: true });
  assert.deepEqual(toggleAttendanceMark({ status: 'present' }, 'absent'), { status: 'absent' });
  assert.deepEqual(toggleAttendanceMark({ status: 'leave' }, 'leave'), { status: '', manualOverride: true });
  assert.deepEqual(toggleAttendanceMark({ status: 'short leave' }, 'short leave'), { status: '', manualOverride: true });
  assert.deepEqual(toggleAttendanceMark({ status: 'wfh' }, 'wfh'), { status: '', manualOverride: true });
});

test('cleared manual mark suppresses a device Present mark for that day', () => {
  const result = mergeAttendance({
    logs: [{ k50UserId: '1', date: '2027-01-04', time: '09:00:00' }],
    mappings: [{ k50UserId: '1', memberId: 'a' }],
    attendance: { '2027-01-04': { a: { status: '', manualOverride: true } } },
    isDayClosed: () => true,
  });
  assert.deepEqual(result.attendance['2027-01-04'].a, { status: '', manualOverride: true });
});

test('a weekend overtime scan marks only the member who scanned', () => {
  const result = mergeAttendance({
    logs: [{ k50UserId: '1', date: '2027-01-02', time: '09:00:00' }],
    mappings: [{ k50UserId: '1', memberId: 'a' }],
    isDayClosed: () => true,
  });
  assert.equal(result.attendance['2027-01-02'].a.status, 'present');
  assert.equal(result.attendance['2027-01-02'].b, undefined);
});

test('early next-day punch closes the prior shift, then a later punch starts the new day', () => {
  const logs = [
    { k50UserId: '1', date: '2027-01-04', time: '09:00:00' },
    { k50UserId: '1', date: '2027-01-05', time: '01:00:00' },
    { k50UserId: '1', date: '2027-01-05', time: '11:00:00' },
    { k50UserId: '1', date: '2027-01-06', time: '01:00:00' },
  ];
  const result = mergeAttendance({ logs, mappings: [{ k50UserId: '1', memberId: 'a' }], isDayClosed: () => true });
  const firstShift = result.offTimes.find((record) => record.date === '2027-01-04');
  const secondShift = result.offTimes.find((record) => record.date === '2027-01-05');
  assert.equal(result.attendance['2027-01-04'].a.status, 'present');
  assert.equal(result.attendance['2027-01-05'].a.status, 'present');
  assert.equal(result.attendance['2027-01-06'], undefined);
  assert.equal(firstShift.arrivalTime, '09:00');
  assert.equal(firstShift.departureTime, '01:00');
  assert.equal(firstShift.departureNextDay, true);
  assert.equal(firstShift.needsReview, false);
  assert.equal(secondShift.arrivalTime, '11:00');
  assert.equal(secondShift.departureTime, '01:00');
  assert.equal(secondShift.departureNextDay, true);
  assert.equal(secondShift.needsReview, false);
});

test('first punch marks present without inventing a departure', () => {
  const result = pairPunches([at('09:00')], false);
  assert.equal(result.status, 'present');
  assert.equal(result.arrivalTime, '09:00');
  assert.equal(result.departureTime, '');
  assert.equal(result.needsReview, false);
  assert.equal(pairPunches([at('09:00')], true).needsReview, true);
  assert.equal(pairPunches([], false), null);
});

test('break window includes exactly noon and 15:00; end may be later', () => {
  for (const start of ['12:00:00', '13:30:00', '15:00:00']) {
    const result = pairPunches(['09:00:00', start, '15:30:00', '17:00:00'].map(atSeconds), false);
    assert.deepEqual(result.breaks, [{ start: start.slice(0, 5), end: '15:30' }]);
    assert.equal(result.departureTime, '17:00');
    assert.equal(result.needsReview, false);
    assert.equal(result.inProgress, false);
  }
});

test('a second punch after 15:00 is an immediate departure without a break', () => {
  for (const second of ['15:00:01', '15:01:00', '17:00:00']) {
    const result = pairPunches(['09:00:00', second].map(atSeconds), false);
    assert.equal(result.departureTime, second.slice(0, 5));
    assert.deepEqual(result.breaks, []);
    assert.equal(result.needsReview, false);
    assert.equal(result.inProgress, false);
  }
});

test('a second punch before noon needs review without guessing later punches', () => {
  const result = pairPunches(['09:00:00', '11:59:59', '13:00:00', '17:00:00'].map(atSeconds), false);
  assert.equal(result.needsReview, true);
  assert.equal(result.departureTime, '');
  assert.deepEqual(result.breaks, []);
});

test('unfinished break is ongoing today and needs review the next day', () => {
  const punches = ['09:00', '12:00'].map(at);
  const today = pairPunches(punches, false);
  const tomorrow = pairPunches(punches, true);
  assert.deepEqual(today.breaks, [{ start: '12:00', end: '' }]);
  assert.equal(today.openBreak, true);
  assert.equal(today.inProgress, true);
  assert.equal(today.needsReview, false);
  assert.equal(tomorrow.openBreak, true);
  assert.equal(tomorrow.inProgress, false);
  assert.equal(tomorrow.needsReview, true);
  assert.equal(tomorrow.departureTime, '');
});

test('a completed break waits for a departure and is reviewed once the day closes', () => {
  const punches = ['09:00', '12:00', '15:30'].map(at);
  assert.equal(pairPunches(punches, false).needsReview, false);
  const closed = pairPunches(punches, true);
  assert.equal(closed.needsReview, true);
  assert.equal(closed.departureTime, '');
  assert.deepEqual(closed.breaks, [{ start: '12:00', end: '15:30' }]);
});

test('extra punches flag review while retaining the first valid departure', () => {
  for (const times of [
    ['09:00', '16:00', '17:00'],
    ['09:00', '12:00', '12:30', '16:00', '17:00'],
  ]) {
    const result = pairPunches(times.map(at), false);
    assert.equal(result.departureTime, '16:00');
    assert.equal(result.needsReview, true);
  }
});

test('repeats within two minutes are ignored before pairing', () => {
  const result = pairPunches(['09:00:00', '09:02:00', '12:00:00', '12:01:59', '12:30:00', '17:00:00'].map(atSeconds), false);
  assert.deepEqual(result.breaks, [{ start: '12:00', end: '12:30' }]);
  assert.equal(result.departureTime, '17:00');
  assert.equal(result.needsReview, false);
});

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

test('manual leave, short leave, WFH and edited times override live device data', () => {
  const statuses = ['leave', 'short leave', 'wfh', 'present'];
  const attendance = { '2026-06-15': Object.fromEntries(statuses.map((status, i) => [String(i), { status }])) };
  const mappings = statuses.map((_, i) => ({ k50UserId: String(i), memberId: String(i) }));
  const logs = statuses.flatMap((_, i) => ['09:00', '17:00'].map((time) => ({ k50UserId: String(i), timestamp: at(time) })));
  const edited = { id: 'manual', date: '2026-06-15', userId: '3', arrivalTime: '10:00', departureTime: '16:00' };
  const result = mergeAttendance({ logs, mappings, attendance, offTimes: [edited], isDayClosed: () => false });
  assert.deepEqual(result.attendance, attendance);
  assert.equal(result.offTimes.some((record) => ['0', '1', '2'].includes(record.userId)), false);
  assert.deepEqual(result.offTimes, [edited]);
});

test('a synced departure updates the merged view immediately without changing inputs', () => {
  const logs = ['09:00', '12:00', '12:30', '17:00'].map((time) => ({ k50UserId: '1', timestamp: at(time) }));
  const mappings = [{ k50UserId: '1', memberId: 'a' }];
  const before = mergeAttendance({ logs: logs.slice(0, 3), mappings, isDayClosed: () => false });
  const after = mergeAttendance({ logs, mappings, isDayClosed: () => false });
  assert.equal(before.offTimes[0].departureTime, '');
  assert.equal(after.attendance['2026-06-15'].a.status, 'present');
  assert.equal(after.offTimes[0].departureTime, '17:00');
  assert.deepEqual(after.offTimes[0].breaks, [{ start: '12:00', end: '12:30' }]);
});
