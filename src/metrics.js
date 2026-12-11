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

export function buildReport(name, mode, rows, tableId, trackReview = false) {
  const baseMetrics = modeLabels[mode];
  const reviewIndex = trackReview ? baseMetrics.length : null;
  const metrics = trackReview ? [...baseMetrics, ...baseMetrics] : baseMetrics;
  const recordsByDay = new Map();
  for (const row of rows) {
    if (!row.day) continue;
    const buckets = recordsByDay.get(row.day) ?? metrics.map(() => []);
    function countInBucket(index) {
      buckets[index].push(row);
      if (trackReview && row.reviewed === true) buckets[reviewIndex + index].push(row);
    }
    if (mode === 'count') countInBucket(0);
    else {
      const points = row.score == null || !String(row.score).trim() ? NaN : Number(row.score);
      if (points === 100) countInBucket(0);
      else if (points >= 80 && points < 100) countInBucket(1);
      else if (points < 80) countInBucket(2);
      if (/待核验|风险/.test(row.status ?? '')) countInBucket(3);
    }
    recordsByDay.set(row.day, buckets);
  }
  const days = new Map(Array.from(recordsByDay, ([day, buckets]) => [day, buckets.map(rows => rows.length)]));
  return { name, mode, metrics, reviewIndex, days, recordsByDay, tableId };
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
  const rows = daily => daily.flatMap(([day, count, reviewed]) => Array.from({ length: count }, (_, index) => ({
    day: `${prefix}-${day}`,
    recordId: `${day}-${index + 1}`,
    label: `示例记录 ${day}-${index + 1}`,
    score: [100, 100, 90, 75][index % 4],
    status: index % 7 === 0 ? '待核验' : '已完成',
    reviewed: index < reviewed,
  })));
  return [
    buildReport('仅会话记录', 'scores', rows([['07', 12, 2], ['08', 25, 5], ['09', 31, 3]]), undefined, true),
    buildReport('会话记录-及工单', 'scores', rows([['07', 8, 1], ['08', 19, 2], ['09', 21, 0]]), undefined, true),
  ];
}
