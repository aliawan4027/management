const cents = (value) => Math.round((Number(value) || 0) * 100);
const inMonth = (date, month) => typeof date === 'string' && date.slice(0, 7) === month;

export function monthlySpend(cashEntries, expenses, month) {
  const cash = cashEntries.filter((entry) => entry.type === 'deduction' && inMonth(entry.date || entry.createdAt, month))
    .reduce((sum, entry) => sum + cents(entry.amount), 0);
  const bills = expenses.filter((entry) => inMonth(entry.amountDate || entry.createdAt, month))
    .reduce((sum, entry) => sum + cents(entry.amount), 0);
  return { cash: cash / 100, bills: bills / 100, total: (cash + bills) / 100 };
}
