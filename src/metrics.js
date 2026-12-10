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
  scores: ['100 分', '80 至低于 100 分', '低于 80 分', '待核验'],
};

export function buildReport(name, mode, rows, tableId) {
  const metrics = modeLabels[mode];
  const recordsByDay = new Map();
  for (const row of rows) {
    if (!row.day) continue;
    const buckets = recordsByDay.get(row.day) ?? metrics.map(() => []);
    if (mode === 'count') buckets[0].push(row);
    else {
      const points = row.score == null || !String(row.score).trim() ? NaN : Number(row.score);
      if (points === 100) buckets[0].push(row);
      else if (points >= 80 && points < 100) buckets[1].push(row);
      else if (points < 80) buckets[2].push(row);
      if (/待核验|风险/.test(row.status ?? '')) buckets[3].push(row);
    }
    recordsByDay.set(row.day, buckets);
  }
  const days = new Map(Array.from(recordsByDay, ([day, buckets]) => [day, buckets.map(rows => rows.length)]));
  return { name, mode, metrics, days, recordsByDay, tableId };
}

export function recordsInRange(report, { from, to }, metricIndex) {
  return [...report.recordsByDay.keys()].sort().reverse()
    .filter(day => day >= from && day <= to)
    .flatMap(day => report.recordsByDay.get(day)[metricIndex]);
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
  const rows = counts => counts.flatMap(([day, count]) => Array.from({ length: count }, (_, index) => ({
    day: `${prefix}-${day}`, recordId: `${day}-${index + 1}`, label: `示例记录 ${day}-${index + 1}`,
  })));
  return [
    buildReport('项目计划', 'count', rows([['05', 4], ['07', 12], ['08', 7], ['12', 5]])),
    buildReport('活动登记', 'count', rows([['07', 8], ['08', 14], ['15', 6]])),
  ];
}
