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

export const defaultScoreRules = {
  fullScore: 100,
  middleMin: 80,
  pendingStatuses: '待核验，风险',
};

const scoreValue = value => value == null || !String(value).trim() ? NaN : Number(value);
const statusKeywords = value => typeof value === 'string' ? value.split(/[,，、\n]/).map(part => part.trim()).filter(Boolean) : [];

export function validScoreRules(rules) {
  const fullScore = scoreValue(rules.fullScore);
  const middleMin = scoreValue(rules.middleMin);
  return Number.isFinite(fullScore) && Number.isFinite(middleMin)
    && middleMin >= 0 && middleMin < fullScore && statusKeywords(rules.pendingStatuses).length > 0;
}

export function buildReport(name, mode, rows, tableId, trackReview = false, scoreRules) {
  const suppliedRules = { ...defaultScoreRules, ...scoreRules };
  const rules = validScoreRules(suppliedRules) ? suppliedRules : defaultScoreRules;
  const fullScore = scoreValue(rules.fullScore);
  const middleMin = scoreValue(rules.middleMin);
  const pendingStatuses = statusKeywords(rules.pendingStatuses);
  const baseMetrics = mode === 'count' ? ['记录数'] : [
    `${fullScore} 分`, `${middleMin} 至低于 ${fullScore} 分`, `低于 ${middleMin} 分`, '待核验',
  ];
  const pendingIndex = mode === 'scores' ? baseMetrics.length - 1 : null;
  const reviewIndex = trackReview ? baseMetrics.length : null;
  const metrics = trackReview ? [...baseMetrics, ...baseMetrics] : baseMetrics;
  const recordsByDay = new Map();
  for (const row of rows) {
    if (!row.day) continue;
    const reviewed = trackReview && row.reviewed === true;
    let scoreIndex = 0;
    let pending = false;
    if (mode === 'scores') {
      pending = pendingStatuses.some(keyword => String(row.status ?? '').includes(keyword));
      const points = scoreValue(row.score);
      if (points === fullScore) scoreIndex = 0;
      else if (points >= middleMin && points < fullScore) scoreIndex = 1;
      else if (Number.isFinite(points) && points < middleMin) scoreIndex = 2;
      else scoreIndex = null;
    }
    if (scoreIndex === null && !pending) continue;
    const buckets = recordsByDay.get(row.day) ?? metrics.map(() => []);
    if (scoreIndex !== null) {
      buckets[scoreIndex].push(row);
      if (reviewed && !pending) buckets[reviewIndex + scoreIndex].push(row);
    }
    if (pending) {
      const pendingBucket = reviewed ? reviewIndex + pendingIndex : pendingIndex;
      buckets[pendingBucket].push(row);
    }
    recordsByDay.set(row.day, buckets);
  }
  const days = new Map(Array.from(recordsByDay, ([day, buckets]) => [day, buckets.map(rows => rows.length)]));
  return { name, mode, metrics, pendingIndex, reviewIndex, days, recordsByDay, tableId };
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
  const rows = daily => daily.flatMap(([day, count, reviewedCount]) => Array.from({ length: count }, (_, index) => {
    const reviewChecked = index < reviewedCount;
    return {
      day: `${prefix}-${day}`,
      recordId: `${day}-${index + 1}`,
      label: `示例记录 ${day}-${index + 1}`,
      score: [100, 100, 90, 75][index % 4],
      status: index % 7 === 0 ? '待核验' : '已完成',
      reviewChecked,
      reviewed: reviewChecked,
    };
  }));
  return [
    buildReport('仅会话记录', 'scores', rows([['07', 12, 2], ['08', 25, 5], ['09', 31, 3]]), undefined, true),
    buildReport('会话记录-及工单', 'scores', rows([['07', 8, 1], ['08', 19, 2], ['09', 21, 0]]), undefined, true),
  ];
}
