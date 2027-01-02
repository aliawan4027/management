const DAY = 86400000;
const dateMs = (date) => Date.parse(date + 'T00:00:00Z');
const dateString = (ms) => new Date(ms).toISOString().slice(0, 10);

export const timeToMinutes = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null;
const minutesBetween = (start, end) => {
  const a = timeToMinutes(start);
  const b = timeToMinutes(end);
  return a === null || b === null ? 0 : (b < a ? b + 1440 : b) - a;
};
export const workedMinutes = (record) => {
  if (!record?.arrivalTime || !record?.departureTime) return 0;
  const breaks = (record.breaks || []).reduce((sum, item) => sum + minutesBetween(item.start, item.end), 0);
  return Math.max(0, minutesBetween(record.arrivalTime, record.departureTime) - breaks);
};

export function hoursPeriod(date, mode) {
  const ms = dateMs(date);
  const day = new Date(ms).getUTCDay();
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  let start;
  let end;
  if (mode === 'week') {
    start = dateString(ms - ((day + 6) % 7) * DAY);
    end = dateString(dateMs(start) + 6 * DAY);
  } else {
    const firstMonth = mode === 'quarter' ? Math.floor((month - 1) / 3) * 3 + 1
      : mode === 'half-year' ? (month <= 6 ? 1 : 7)
        : mode === 'year' ? 1 : month;
    const span = mode === 'quarter' ? 3 : mode === 'half-year' ? 6 : mode === 'year' ? 12 : 1;
    start = `${year}-${String(firstMonth).padStart(2, '0')}-01`;
    end = dateString(Date.UTC(year, firstMonth - 1 + span, 0));
  }
  const dates = [];
  let workingDays = 0;
  for (let current = dateMs(start); current <= dateMs(end); current += DAY) {
    const weekday = new Date(current).getUTCDay();
    dates.push(dateString(current));
    if (weekday >= 1 && weekday <= 5) workingDays++;
  }
  return { start, end, dates, workingDays, targetMinutes: workingDays * 8 * 60 };
}

export function summarizeHours(records, period) {
  const complete = records.filter((record) => record.date >= period.start && record.date <= period.end && record.arrivalTime && record.departureTime);
  const minutes = complete.reduce((sum, record) => sum + workedMinutes(record), 0);
  const weekendMinutes = complete.reduce((sum, record) => {
    const day = new Date(dateMs(record.date)).getUTCDay();
    return sum + (day === 0 || day === 6 ? workedMinutes(record) : 0);
  }, 0);
  return {
    minutes, weekendMinutes, days: new Set(complete.map((record) => record.date)).size,
    credit: Math.max(0, minutes - period.targetMinutes),
    debit: Math.max(0, period.targetMinutes - minutes),
  };
}
