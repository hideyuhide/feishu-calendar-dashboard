import { bitable, dashboard, DashboardState, FieldType, SourceType } from '@lark-base-open/js-sdk';
import { aggregateRows, modeLabels, normalizeFeishuDay } from './metrics.js';

export const configuring = [DashboardState.Create, DashboardState.Config].includes(dashboard.state);
const dateTypes = new Set([FieldType.DateTime, FieldType.CreatedTime, FieldType.ModifiedTime]);

export async function getTableOptions() {
  const tables = await bitable.base.getTableMetaList();
  return tables.map(({ id, name }) => ({ id, name }));
}

export async function getFieldOptions(tableId) {
  return (await dashboard.getCategories(tableId)).map(field => ({
    id: field.fieldId, name: field.fieldName, type: field.fieldType,
  }));
}

export const isDateField = field => dateTypes.has(field.type);
export const isScoreField = field => [FieldType.Number, FieldType.Formula, FieldType.Rating].includes(field.type);
export const isStatusField = field => [FieldType.Text, FieldType.Formula].includes(field.type);

export async function getSavedSources() {
  const { customConfig } = await dashboard.getConfig() ?? {};
  return Array.isArray(customConfig?.sources) ? customConfig.sources : [];
}

function dateQuery(source, dataRange = { type: SourceType.ALL }) {
  return { tableId: source.tableId, dataRange, groups: [{ fieldId: source.dateField }], series: 'COUNTA' };
}

function filtersFor(source) {
  if (source.mode === 'count') return [undefined];
  const score = (operator, value) => ({ fieldId: source.scoreField, fieldType: FieldType.Number, operator, value });
  const status = value => ({ fieldId: source.statusField, fieldType: FieldType.Text, operator: 'contains', value });
  return [
    { conjunction: 'and', conditions: [score('is', 100)] },
    { conjunction: 'and', conditions: [score('isGreaterEqual', 80), score('isLess', 100)] },
    { conjunction: 'and', conditions: [score('isLess', 80)] },
    { conjunction: 'or', conditions: [status('待核验'), status('风险')] },
  ];
}

async function aggregateInFeishu(source) {
  const dataRanges = await dashboard.getTableDataRange(source.tableId);
  const range = dataRanges.find(item => item.type === SourceType.ALL);
  if (!range) throw new Error('没有可用的整表数据范围');
  const filters = filtersFor(source);
  const responses = await Promise.all(filters.map(filterInfo => dashboard.getPreviewData(
    dateQuery(source, filterInfo ? { ...range, filterInfo } : range),
  )));
  const days = new Map();
  responses.forEach((rows, index) => {
    if (!Array.isArray(rows) || (rows.length && rows[0].length !== 2)) throw new Error('统计列与预期不符');
    for (const [date, value] of rows.slice(1)) {
      const day = normalizeFeishuDay(date?.value, date?.text);
      if (!day) continue;
      const count = Number(value?.value);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('飞书返回了无效计数');
      const counts = days.get(day) ?? Array(filters.length).fill(0);
      counts[index] += count;
      days.set(day, counts);
    }
  });
  return days;
}

async function readField(table, id) {
  const field = await table.getFieldById(id);
  const values = new Map();
  const seenTokens = new Set();
  let pageToken;
  while (true) {
    const page = await field.getFieldValueListByPage({ pageSize: 200, pageToken, stringValue: true });
    for (const { recordId, value } of page.fieldValues) values.set(recordId, value);
    if (!page.hasMore) return values;
    pageToken = page.pageToken;
    if (pageToken == null || seenTokens.has(pageToken)) throw new Error('飞书未返回有效的分页游标');
    seenTokens.add(pageToken);
  }
}

async function aggregateInBrowser(source) {
  const table = await bitable.base.getTableById(source.tableId);
  const fields = source.mode === 'count' ? [source.dateField] : [source.dateField, source.scoreField, source.statusField];
  const [dates, scores, statuses] = await Promise.all(fields.map(id => readField(table, id)));
  return aggregateRows(Array.from(dates, ([recordId, date]) => ({
    day: normalizeFeishuDay(date), score: scores?.get(recordId) ?? null, status: statuses?.get(recordId) ?? '',
  })), source.mode);
}

export async function loadSources(sources) {
  return Promise.all(sources.map(async source => {
    let days;
    try {
      days = await aggregateInFeishu(source);
    } catch (aggregateError) {
      try {
        days = await aggregateInBrowser(source);
      } catch (readError) {
        throw new Error(`「${source.name}」无法读取统计，请检查字段和阅读权限。${readError?.message ?? aggregateError?.message ?? ''}`);
      }
    }
    return { name: source.name, metrics: modeLabels[source.mode], days };
  }));
}

export function saveSources(sources) {
  return dashboard.saveConfig({ dataConditions: sources.map(source => dateQuery(source)), customConfig: { version: 1, sources } });
}
