// Pure calculations. The caller supplies records and decides which period is closed.
const karachiParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function punchDateTime(timestamp) {
  // Require an explicit offset so the browser's timezone cannot change the day.
  if (typeof timestamp !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(timestamp)) return null;
  const instant = Date.parse(timestamp);
  if (!Number.isFinite(instant)) return null;
  const parts = Object.fromEntries(karachiParts.formatToParts(instant).map(({ type, value }) => [type, value]));
  return { instant, date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function pairPunches(timestamps, dayClosed) {
  const ordered = timestamps.map(punchDateTime).filter(Boolean).sort((a, b) => a.instant - b.instant);
  const punches = [];
  for (const punch of ordered) {
    if (!punches.length || punch.instant - punches[punches.length - 1].instant > 120000) punches.push(punch);
  }
  if (!punches.length) return null;
  const arrivalTime = punches[0].time;
  const hasDeparture = dayClosed && punches.length >= 2 && punches.length % 2 === 0;
  const middle = punches.slice(1, hasDeparture ? -1 : undefined);
  const breaks = [];
  for (let i = 0; i + 1 < middle.length; i += 2) {
    breaks.push({ start: middle[i].time, end: middle[i + 1].time });
  }
  const needsReview = dayClosed && !hasDeparture;
  return {
    status: 'present', arrivalTime, departureTime: hasDeparture ? punches[punches.length - 1].time : '',
    breaks, needsReview, inProgress: !dayClosed, openBreak: middle.length % 2 !== 0,
  };
}

// Returns a new view without changing any supplied records. Manual values win per day.
export function mergeAttendance({ logs = [], mappings = [], attendance = {}, offTimes = [], isDayClosed }) {
  const mapping = new Map(mappings.map(({ k50UserId, memberId }) => [String(k50UserId), memberId]));
  const groups = new Map();
  for (const log of logs) {
    const memberId = mapping.get(String(log.k50UserId));
    const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(log.date || '') && /^\d{2}:\d{2}:\d{2}$/.test(log.time || '')
      ? `${log.date}T${log.time}+05:00` : log.timestamp;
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
