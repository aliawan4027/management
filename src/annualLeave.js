const LIMITS = { sick: 10, casual: 20 };
export const ANNUAL_LEAVE_TOTAL = LIMITS.sick + LIMITS.casual;
export const LEAVE_START_DATE = '2027-01-04';

export function leaveBonus(member, year) {
  const days = member?.leaveBonuses?.[String(year)]?.days;
  return Number.isSafeInteger(days) && days >= 0 ? days : 0;
}

export const leaveAllowance = (member, year) => ANNUAL_LEAVE_TOTAL + leaveBonus(member, year);

const statusOf = (value) => {
  const status = typeof value === 'string' ? value : value?.status;
  return status === 'late' ? 'leave' : status === 'very late' ? 'present' : status;
};
const approved = (leave) => ['teamLead', 'itLead', 'ceo'].every((key) => leave.approvals?.[key]);
const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date + 'T00:00:00Z'));
const isWorkday = (date) => {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return weekday >= 1 && weekday <= 5;
};

// Calculate a view only. Approved requests reserve days, and recorded full-day
// leave/absence consumes days. A date is counted once even if both exist.
export function applyAnnualLeave(attendance, leaves, years, { members = [], today } = {}) {
  const view = Object.fromEntries(Object.entries(attendance).map(([date, day]) => [date, { ...day }]));
  const balances = {};
  const membersById = new Map(members.map((member) => [member.id, member]));
  for (const year of new Set(years.map(String))) {
    if (!/^\d{4}$/.test(year)) continue;
    const requests = new Map();
    for (const leave of [...leaves].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
      if (!leave.userId || !approved(leave) || !validDate(leave.startDate) || !validDate(leave.endDate || leave.startDate)) continue;
      const start = [leave.startDate, year + '-01-01', LEAVE_START_DATE].sort().at(-1);
      const end = [leave.endDate || leave.startDate, year + '-12-31'].sort()[0];
      for (let ms = Date.parse(start + 'T00:00:00Z'); ms <= Date.parse(end + 'T00:00:00Z'); ms += 86400000) {
        const date = new Date(ms).toISOString().slice(0, 10);
        if (!isWorkday(date)) continue;
        const recorded = attendance[date]?.[leave.userId];
        if (recorded?.manualOverride && !statusOf(recorded)) continue;
        const key = JSON.stringify([date, leave.userId]);
        if (!requests.has(key)) requests.set(key, ['sick', 'casual'].includes(leave.type) ? leave.type : null);
      }
    }
    const candidates = new Map(requests);
    for (const [date, day] of Object.entries(attendance)) {
      if (!date.startsWith(year + '-') || date < LEAVE_START_DATE || !isWorkday(date)) continue;
      for (const [memberId, value] of Object.entries(day)) {
        if (['leave', 'absent'].includes(statusOf(value))) {
          const key = JSON.stringify([date, memberId]);
          if (!candidates.has(key)) candidates.set(key, null);
        }
      }
    }
    // Only completed office weekdays can be inferred as a full-day absence.
    // Never infer dates before a member's creation or after their removal.
    if (validDate(today)) {
      const start = [year + '-01-01', LEAVE_START_DATE].sort().at(-1);
      const end = [year + '-12-31', today].sort()[0];
      const memberDates = members.filter((member) => member.id).map((member) => {
        const created = typeof member.createdAt === 'string' ? member.createdAt.slice(0, 10) : '';
        const removed = typeof member.leftAt === 'string' ? member.leftAt.slice(0, 10) : '';
        return { id: member.id, joined: validDate(created) ? created : LEAVE_START_DATE,
          left: validDate(removed) ? removed : null, inactive: member.active === false };
      });
      for (let ms = Date.parse(start + 'T00:00:00Z'); ms <= Date.parse(end + 'T00:00:00Z'); ms += 86400000) {
        const date = new Date(ms).toISOString().slice(0, 10);
        if (date >= today || !isWorkday(date)) continue;
        for (const member of memberDates) {
          if (date < member.joined || (member.left && date >= member.left) || (member.inactive && !member.left)) continue;
          const key = JSON.stringify([date, member.id]);
          const recorded = attendance[date]?.[member.id];
          if (!candidates.has(key) && !statusOf(recorded) && !recorded?.manualOverride) candidates.set(key, null);
        }
      }
    }
    const usage = {};
    for (const [key] of [...candidates].sort(([a], [b]) => a.localeCompare(b))) {
      const [date, memberId] = JSON.parse(key);
      const original = attendance[date]?.[memberId];
      const status = statusOf(original);
      if (status && !['leave', 'absent'].includes(status)) continue;
      const used = usage[memberId] || 0;
      const available = used < leaveAllowance(membersById.get(memberId), year);
      if (available) usage[memberId] = used + 1;
      view[date] ||= {};
      view[date][memberId] = { ...(typeof original === 'object' && original ? original : {}), status: available ? 'leave' : 'absent' };
    }
    balances[year] = Object.fromEntries(Object.entries(usage).map(([id, used]) => [id, leaveAllowance(membersById.get(id), year) - used]));
  }
  return { attendance: view, balances };
}
