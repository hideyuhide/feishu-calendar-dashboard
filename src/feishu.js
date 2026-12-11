import { bitable, dashboard, DashboardState, FieldType, SourceType } from '@lark-base-open/js-sdk';
import { buildReport, normalizeFeishuDay } from './metrics.js';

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

async function readField(table, id, stringValue = true) {
  const field = await table.getFieldById(id);
  const values = new Map();
  const seenTokens = new Set();
  let pageToken;
  while (true) {
    const page = await field.getFieldValueListByPage({ pageSize: 200, pageToken, stringValue });
    for (const { recordId, value } of page.fieldValues) values.set(recordId, value);
    if (!page.hasMore) return values;
    pageToken = page.pageToken;
    if (pageToken == null || seenTokens.has(pageToken)) throw new Error('飞书未返回有效的分页游标');
    seenTokens.add(pageToken);
  }
}

async function loadSource(source) {
  const table = await bitable.base.getTableById(source.tableId);
  const metadata = await table.getFieldMetaList();
  const byName = name => metadata.find(field => field.name.trim().toLowerCase() === name)?.id;
  const reviewField = metadata.find(field => field.type === FieldType.Checkbox && field.name.trim() === '人工核验完成');
  const phaseField = reviewField ? byName('座席会话类型') : undefined;
  const [dates, scores, statuses, reviewFlags, phases] = await Promise.all([
    readField(table, source.dateField),
    source.mode === 'scores' ? readField(table, source.scoreField) : undefined,
    source.mode === 'scores' ? readField(table, source.statusField) : undefined,
    reviewField ? readField(table, reviewField.id, false) : undefined,
    phaseField ? readField(table, phaseField, false) : undefined,
  ]);
  const ticketField = byName('工单号') ?? byName('工单编号');
  const conversationField = byName('会话id') ?? byName('会话编号');
  const primaryField = metadata.find(field => field.isPrimary)?.id;
  const labels = await Promise.all([...new Set([ticketField, conversationField, primaryField].filter(Boolean))]
    .map(async id => [id, await readField(table, id).catch(() => new Map())]));
  const labelValues = new Map(labels);
  const getLabel = (fieldId, recordId) => String(labelValues.get(fieldId)?.get(recordId) ?? '').trim();
  const rows = Array.from(dates, ([recordId, date]) => {
    const ticket = getLabel(ticketField, recordId);
    const conversation = getLabel(conversationField, recordId);
    const reviewChecked = reviewFlags?.get(recordId) === true;
    return {
      recordId,
      day: normalizeFeishuDay(date),
      score: scores?.get(recordId),
      status: statuses?.get(recordId),
      reviewChecked,
      reviewed: reviewChecked && (!phaseField || phases.get(recordId)?.text === '座席阶段'),
      label: ticket || conversation || getLabel(primaryField, recordId) || recordId,
    };
  });
  return buildReport(source.name, source.mode, rows, source.tableId, Boolean(reviewField), source.scoreRules);
}

export async function loadSources(sources) {
  const reports = [];
  for (const source of sources) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        reports.push(await loadSource(source));
        break;
      } catch (error) {
        const transient = /field not found|table not loaded|table not found/i.test(error?.message ?? '');
        if (!transient || attempt === 3) {
          throw new Error(`「${source.name}」无法读取统计，请检查字段和阅读权限。${error?.message ?? ''}`);
        }
        await new Promise(resolve => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
  }
  return reports;
}

export async function openRecord(tableId, recordId) {
  try {
    if (await bitable.ui.showRecordDetailDialog({ tableId, recordId })) return;
  } catch {
    // Use the record link when the host cannot show the detail dialog.
  }
  const table = await bitable.base.getTableById(tableId);
  const url = new URL(await table.getRecordShareLink(recordId));
  if (url.protocol !== 'https:') throw new Error('飞书未返回有效的记录链接');
  return url.href;
}

export function saveSources(sources) {
  return dashboard.saveConfig({ dataConditions: sources.map(source => dateQuery(source)), customConfig: { version: 1, sources } });
}
