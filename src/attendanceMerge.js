// Pure calculations. The caller supplies records and decides which period is closed.
const karachiParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function punchDateTime(timestamp) {
  // Require an explicit offset so the browser's timezone cannot change the day.
  if (typeof timestamp !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(timestamp)) return null;
  const instant = Date.parse(timestamp);
  if (!Number.isFinite(instant)) return null;
  const parts = Object.fromEntries(karachiParts.formatToParts(instant).map(({ type, value }) => [type, value]));
  return {
    instant, date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`,
    secondsOfDay: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second),
  };
}

function logTimestamp(log) {
  return /^\d{4}-\d{2}-\d{2}$/.test(log.date || '') && /^\d{2}:\d{2}:\d{2}$/.test(log.time || '')
    ? `${log.date}T${log.time}+05:00` : log.timestamp;
}

export function toggleAttendanceMark(currentValue, selectedStatus) {
  const currentStatus = typeof currentValue === 'string' ? currentValue : currentValue?.status;
  return currentStatus === selectedStatus
    ? { status: '', manualOverride: true }
    : { status: selectedStatus };
}

// Include unmapped scans so the date picker can explain why a day has no members.
export function recentPunchDays(logs = [], mappings = []) {
  const mapped = new Set(mappings.filter((item) => item.memberId).map((item) => String(item.k50UserId)));
  const days = new Map();
  for (const log of logs) {
    const punch = punchDateTime(logTimestamp(log));
    if (!punch) continue;
    const day = days.get(punch.date) || { date: punch.date, scans: 0, unmappedIds: new Set() };
    day.scans++;
    if (!mapped.has(String(log.k50UserId))) day.unmappedIds.add(String(log.k50UserId));
    days.set(punch.date, day);
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7)
    .map(({ date, scans, unmappedIds }) => ({ date, scans, unmappedCount: unmappedIds.size }));
}

export function pairPunches(timestamps, dayClosed) {
  const ordered = timestamps.map(punchDateTime).filter(Boolean).sort((a, b) => a.instant - b.instant);
  const punches = [];
  for (const punch of ordered) {
    if (!punches.length || punch.instant - punches[punches.length - 1].instant > 120000) punches.push(punch);
  }
  if (!punches.length) return null;
  const result = {
    status: 'present', arrivalTime: punches[0].time, departureTime: '', breaks: [],
    needsReview: false, inProgress: !dayClosed, openBreak: false, departureNextDay: false,
  };
  if (punches.length === 1) {
    result.needsReview = dayClosed;
    return result;
  }

  const second = punches[1];
  // A scan before 06:00 on the next Karachi date can close the previous day's shift.
  if (second.date !== punches[0].date && second.secondsOfDay < 6 * 3600) {
    result.departureTime = second.time;
    result.departureNextDay = true;
    result.needsReview = punches.length > 2;
    result.inProgress = false;
    return result;
  }
  if (second.secondsOfDay < 12 * 3600) {
    result.needsReview = true;
    result.inProgress = false;
    return result;
  }
  if (second.secondsOfDay > 15 * 3600) {
    result.departureTime = second.time;
    result.needsReview = punches.length > 2;
    result.inProgress = false;
    return result;
  }

  const third = punches[2];
  result.breaks.push({ start: second.time, end: third?.time || '' });
  if (!third) {
    result.openBreak = true;
    result.needsReview = dayClosed;
    return result;
  }
  const fourth = punches[3];
  if (!fourth) {
    result.needsReview = dayClosed;
    return result;
  }
  result.departureTime = fourth.time;
  result.departureNextDay = fourth.date !== punches[0].date;
  result.needsReview = punches.length > 4;
  result.inProgress = false;
  return result;
}

// Returns a new view without changing any supplied records. Manual values win per day.
export function mergeAttendance({ logs = [], mappings = [], attendance = {}, offTimes = [], isDayClosed }) {
  const mapping = new Map(mappings.map(({ k50UserId, memberId }) => [String(k50UserId), memberId]));
  const groups = new Map();
  for (const log of logs) {
    const memberId = mapping.get(String(log.k50UserId));
    const timestamp = logTimestamp(log);
    const punch = punchDateTime(timestamp);
    if (!memberId || !punch) continue;
    const key = JSON.stringify([punch.date, memberId]);
    if (!groups.has(key)) groups.set(key, { date: punch.date, memberId, timestamps: [] });
    groups.get(key).timestamps.push(timestamp);
  }
  const timingByDay = new Map(offTimes.map((record) => [JSON.stringify([record.date, record.userId]), { ...record }]));
  // Attach early morning scans to the previous calendar day when that member
  // has an incomplete, valid punch sequence. Leave their later punches on
  // the current date so the next shift starts there.
  const memberGroups = new Map();
  for (const group of groups.values()) {
    const current = memberGroups.get(group.memberId) || new Map();
    current.set(group.date, group);
    memberGroups.set(group.memberId, current);
  }
  for (const [memberId, dates] of memberGroups) {
    for (const [date, group] of [...dates].sort(([a], [b]) => a.localeCompare(b))) {
      const previousDate = new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
      const previous = dates.get(previousDate);
      if (!previous) continue;
      const manualStatus = attendance[previousDate]?.[memberId];
      const status = typeof manualStatus === 'string' ? manualStatus : manualStatus?.status;
      const manualTiming = timingByDay.has(JSON.stringify([previousDate, memberId]));
      if (manualTiming || (status && status !== 'present')) continue;
      const previousPunches = previous.timestamps.map(punchDateTime).filter(Boolean).sort((a, b) => a.instant - b.instant);
      const previousSecond = previousPunches[1];
      const hasOpenSequence = previousPunches.length === 1
        || (previousSecond && previousSecond.secondsOfDay >= 12 * 3600 && previousSecond.secondsOfDay <= 15 * 3600 && previousPunches.length < 4);
      if (!hasOpenSequence) continue;
      const early = group.timestamps.map((timestamp) => ({ timestamp, punch: punchDateTime(timestamp) }))
        .filter(({ punch }) => punch && punch.date === date && punch.secondsOfDay < 6 * 3600)
        .map(({ timestamp }) => timestamp);
      if (!early.length) continue;
      previous.timestamps.push(...early);
      group.timestamps = group.timestamps.filter((timestamp) => !early.includes(timestamp));
      if (!group.timestamps.length) dates.delete(date);
    }
  }
  const mergedAttendance = Object.fromEntries(Object.entries(attendance).map(([date, day]) => [date, { ...day }]));
  for (const [key, { date, memberId, timestamps }] of groups) {
    const manualStatus = attendance[date]?.[memberId];
    const manuallyCleared = Boolean(manualStatus?.manualOverride) && !manualStatus?.status;
    const manualTiming = timingByDay.has(key);
    const paired = pairPunches(timestamps, isDayClosed(date));
    if (!paired) continue;
    if (!manuallyCleared && (manualStatus == null || manualStatus === '')) {
      mergedAttendance[date] ||= {};
      mergedAttendance[date][memberId] = { status: 'present', source: 'device', needsReview: paired.needsReview };
    }
    const status = typeof manualStatus === 'string' ? manualStatus : manualStatus?.status;
    if (!manualTiming && (status == null || status === '' || status === 'present')) {
      timingByDay.set(key, { id: `${date}__${memberId}`, date, userId: memberId, ...paired, source: 'device' });
      if (status === 'present' && paired.needsReview) {
        mergedAttendance[date][memberId] = { ...(typeof manualStatus === 'object' ? manualStatus : { status }), needsReview: true };
      }
    }
  }
  return { attendance: mergedAttendance, offTimes: [...timingByDay.values()] };
}
