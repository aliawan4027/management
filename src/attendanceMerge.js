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
    needsReview: false, inProgress: !dayClosed, openBreak: false,
  };
  if (punches.length === 1) {
    result.needsReview = dayClosed;
    return result;
  }

  const second = punches[1];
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
  const mergedAttendance = Object.fromEntries(Object.entries(attendance).map(([date, day]) => [date, { ...day }]));
  const timingByDay = new Map(offTimes.map((record) => [JSON.stringify([record.date, record.userId]), { ...record }]));
  for (const [key, { date, memberId, timestamps }] of groups) {
    const manualStatus = attendance[date]?.[memberId];
    const manualTiming = timingByDay.has(key);
    const paired = pairPunches(timestamps, isDayClosed(date));
    if (!paired) continue;
    if (manualStatus == null || manualStatus === '') {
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
