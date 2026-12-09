const businessDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const todayKey = () => businessDate.format(new Date());
export const dayKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map(value => String(value).padStart(2, '0')).join('-');

export function calendarDate(day) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
}

export function monthRange(date) {
  return {
    from: dayKey(new Date(date.getFullYear(), date.getMonth(), 1)),
    to: dayKey(new Date(date.getFullYear(), date.getMonth() + 1, 0)),
  };
}

export function normalizeFeishuDay(value, display = value) {
  if (!display && (value == null || value === '')) return null;
  const match = String(display ?? '').match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?!\d)/);
  if (match) return match.slice(1).map(part => part.padStart(2, '0')).join('-');
  const timestamp = Number(value);
  if (Number.isFinite(timestamp) && timestamp > 1e11) return businessDate.format(timestamp);
  const parsed = typeof display === 'string' && /\d{4}/.test(display) ? Date.parse(display) : NaN;
  if (Number.isFinite(parsed)) return businessDate.format(parsed);
  throw new Error('无法识别日期字段的显示格式');
}

export const modeLabels = {
  count: ['记录数'],
  scores: ['100 分', '80–99 分', '低于 80 分', '待核验'],
};

export function aggregateRows(rows, mode) {
  const days = new Map();
  for (const { day, score, status } of rows) {
    if (!day) continue;
    const counts = days.get(day) ?? modeLabels[mode].map(() => 0);
    if (mode === 'count') counts[0] += 1;
    else {
      const points = score === null || !String(score).trim() ? NaN : Number(score);
      if (points === 100) counts[0] += 1;
      else if (points >= 80 && points < 100) counts[1] += 1;
      else if (points < 80) counts[2] += 1;
      if (/待核验|风险/.test(status ?? '')) counts[3] += 1;
    }
    days.set(day, counts);
  }
  return days;
}

export function sumRange(days, { from, to }, columns) {
  const result = Array(columns).fill(0);
  for (const [date, counts] of days) {
    if (date >= from && date <= to) counts.forEach((count, i) => { result[i] += count; });
  }
  return result;
}

export function demoSources(month) {
  const prefix = monthRange(month).from.slice(0, 7);
  return [
    { name: '项目计划', days: new Map([['05', [4]], ['07', [12]], ['08', [7]], ['12', [5]]].map(([day, counts]) => [`${prefix}-${day}`, counts])), metrics: modeLabels.count },
    { name: '活动登记', days: new Map([['07', [8]], ['08', [14]], ['15', [6]]].map(([day, counts]) => [`${prefix}-${day}`, counts])), metrics: modeLabels.count },
  ];
}
