import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DayPicker } from 'react-day-picker';
import { zhCN } from 'react-day-picker/locale';
import 'react-day-picker/style.css';
import './style.css';
import { calendarDate, dayKey, defaultScoreRules, demoSources, monthRange, recordsInRange, sumRange, todayKey, validScoreRules } from './metrics.js';

const embedded = window.self !== window.top;
const today = calendarDate(todayKey());
const numberFormat = new Intl.NumberFormat('zh-CN');
const shortDate = value => `${Number(value.slice(5, 7))}月${Number(value.slice(8))}日`;
const inputMode = { count: '记录数', scores: '分数区间与待核验' };

async function withTimeout(work) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('飞书响应超时，请重试')), 25000);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function SourceSettings({ host, sources, onChange, onPreview, onSave, busy }) {
  const [tableOptions, setTableOptions] = useState([]);
  const [fieldsByTable, setFieldsByTable] = useState({});
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    withTimeout(host.getTableOptions()).then(tables => {
      if (active) setTableOptions(tables);
    }).catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [host]);

  useEffect(() => {
    let active = true;
    const missing = [...new Set(sources.map(source => source.tableId).filter(id => id && !fieldsByTable[id]))];
    if (!missing.length) return;
    withTimeout(Promise.all(missing.map(async id => [id, await host.getFieldOptions(id)]))).then(entries => {
      if (active) setFieldsByTable(previous => ({ ...previous, ...Object.fromEntries(entries) }));
    }).catch(problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [host, sources, fieldsByTable]);

  function changeSource(index, fields) {
    setError('');
    onChange(sources.map((source, i) => i === index ? { ...source, ...fields } : source));
  }

  function selectTable(index, id) {
    changeSource(index, {
      tableId: id, name: tableOptions.find(option => option.id === id)?.name ?? '',
      dateField: '', scoreField: '', statusField: '',
    });
  }

  const valid = sources.every(source => source.tableId && source.dateField
    && (source.mode !== 'scores' || (source.scoreField && source.statusField
      && validScoreRules({ ...defaultScoreRules, ...source.scoreRules }))));

  function fieldSelect(label, source, index, key, filter) {
    const options = (fieldsByTable[source.tableId] ?? []).filter(filter);
    return <label>{label}
      <select value={source[key] || ''} onChange={event => changeSource(index, { [key]: event.target.value })}>
        <option value="">请选择</option>
        {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>;
  }

  return <section className="settings panel" aria-label="数据源设置">
    <h2>数据源设置</h2>
    {sources.map((source, index) => <fieldset key={index}>
      <legend>数据源 {index + 1}</legend>
      <label>数据表
        <select value={source.tableId} onChange={event => selectTable(index, event.target.value)}>
          <option value="">请选择</option>
          {tableOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {fieldSelect('日期字段', source, index, 'dateField', host.isDateField)}
      <label>统计内容
        <select value={source.mode} onChange={event => changeSource(index, { mode: event.target.value })}>
          {Object.entries(inputMode).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
        </select>
      </label>
      {source.mode === 'scores' && <>
        {fieldSelect('分数字段', source, index, 'scoreField', host.isScoreField)}
        {fieldSelect('状态字段', source, index, 'statusField', host.isStatusField)}
        <ScoreRuleSettings rules={{ ...defaultScoreRules, ...source.scoreRules }}
          onChange={scoreRules => changeSource(index, { scoreRules })} />
      </>}
      {sources.length > 1 && <button type="button" className="button" onClick={() => onChange(sources.filter((_, i) => i !== index))}>移除数据源 {index + 1}</button>}
    </fieldset>)}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="settings-actions">
      {sources.length < 2 && <button type="button" className="button" onClick={() => onChange([...sources, emptySource()])}>添加数据源</button>}
      <button type="button" className="button" disabled={!valid || busy} onClick={onPreview}>预览数据</button>
      <button type="button" className="button primary" disabled={!valid || busy} onClick={onSave}>保存设置</button>
    </div>
  </section>;
}

function ScoreRuleSettings({ rules, onChange }) {
  return <fieldset className="score-rules">
    <legend>分类筛选规则</legend>
    <div className="score-rule-thresholds">
      <label>满分
        <input type="number" min="0" step="any" value={rules.fullScore}
          onChange={event => onChange({ ...rules, fullScore: event.target.value })} />
      </label>
      <label>中间档起分
        <input type="number" min="0" step="any" value={rules.middleMin}
          onChange={event => onChange({ ...rules, middleMin: event.target.value })} />
      </label>
    </div>
    <label>待核验状态关键词
      <input type="text" value={rules.pendingStatuses} placeholder="待核验，风险"
        onChange={event => onChange({ ...rules, pendingStatuses: event.target.value })} />
    </label>
    <p className="score-rule-note">分数档根据分数字段统计。状态包含任一关键词的记录，按核验进度显示在「待核验」卡中。</p>
    {!validScoreRules(rules) && <p className="error" role="alert">请填写状态关键词，并使中间档起分大于等于 0 且低于满分。</p>}
  </fieldset>;
}

const emptySource = () => ({ tableId: '', dateField: '', mode: 'count' });

function RecordDetails({ report, metricIndex, selection, queryLabel, host, onClose }) {
  const dialog = useRef(null);
  const [limit, setLimit] = useState(30);
  const [opening, setOpening] = useState('');
  const [fallback, setFallback] = useState(null);
  const [error, setError] = useState('');
  const rows = recordsInRange(report, selection, metricIndex);
  const showScores = report.mode === 'scores';
  const showReview = report.reviewIndex != null;
  const reviewedOnly = showReview && metricIndex >= report.reviewIndex;
  const reviewedPending = reviewedOnly && report.pendingIndex != null
    && metricIndex === report.reviewIndex + report.pendingIndex;
  const detailCategory = reviewedPending ? '原待核验' : report.metrics[metricIndex];

  useEffect(() => { dialog.current.showModal(); }, []);

  async function open(recordId) {
    setOpening(recordId);
    setFallback(null);
    setError('');
    try {
      const url = await withTimeout(host.openRecord(report.tableId, recordId));
      if (url) setFallback({ recordId, url });
    } catch {
      setError('无法打开该记录，请重试或检查记录的阅读权限。');
    } finally {
      setOpening('');
    }
  }

  return <dialog ref={dialog} className="detail-dialog" aria-labelledby="detail-title" onClose={onClose}>
    <header className="detail-header">
      <div>
        <h2 id="detail-title">{report.name} · {reviewedOnly && '人工核验完成 · '}{detailCategory}</h2>
        <p>{queryLabel} · {numberFormat.format(rows.length)} 条记录</p>
      </div>
      <button type="button" className="button" onClick={() => dialog.current.close()} autoFocus>关闭</button>
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    {rows.length ? <div className="detail-scroll">
      <table className="detail-table">
        <thead><tr><th scope="col">记录</th><th scope="col">日期</th>
          {showScores && <><th scope="col">分数</th><th scope="col">状态</th></>}
          {showReview && <th scope="col" className="detail-review">人工核验完成</th>}
        </tr></thead>
        <tbody>{rows.slice(0, limit).map(row => <tr key={row.recordId}>
          <td>{fallback?.recordId === row.recordId
            ? <a href={fallback.url} target="_blank" rel="noopener noreferrer">打开 {row.label}</a>
            : host
              ? <button type="button" className="record-link" disabled={!!opening} onClick={() => open(row.recordId)}>
                {opening === row.recordId ? '正在打开…' : row.label}
              </button>
              : row.label}</td>
          <td>{row.day}</td>
          {showScores && <>
            <td>{row.score?.trim?.() || row.score || (row.score === 0 ? 0 : '—')}</td>
            <td>{row.reviewChecked ? '已人工核验' : row.status || '—'}</td>
          </>}
          {showReview && <td className="detail-review">
            <span className={`review-check${row.reviewChecked ? ' is-checked' : ''}`} role="img"
              aria-label={row.reviewChecked ? '已勾选' : '未勾选'} title={row.reviewChecked ? '已勾选' : '未勾选'}>
              {row.reviewChecked && '✓'}
            </span>
          </td>}
        </tr>)}</tbody>
      </table>
    </div> : <p>所选日期没有这类记录。</p>}
    {rows.length > limit && <button type="button" className="button detail-more" onClick={() => setLimit(limit + 30)}>显示更多</button>}
  </dialog>;
}

function App() {
  const [month, setMonth] = useState(today);
  const [selection, setSelection] = useState(monthRange(today));
  const [draft, setDraft] = useState(selection);
  const [validation, setValidation] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(embedded);
  const [reports, setReports] = useState(() => embedded ? [] : demoSources(today));
  const [host, setHost] = useState(null);
  const [sources, setSources] = useState([emptySource()]);
  const [details, setDetails] = useState(null);

  useEffect(() => {
    if (!embedded) return;
    let active = true;
    (async () => {
      try {
        const adapter = await import('./feishu.js');
        if (!active) return;
        setHost(adapter);
        const existing = await withTimeout(adapter.getSavedSources());
        if (!active || !existing.length) return;
        setSources(existing);
        const loaded = await withTimeout(adapter.loadSources(existing));
        if (active) setReports(loaded);
      } catch (problem) {
        if (active) setNotice(problem.message ?? '飞书组件加载失败');
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function load(save = false) {
    if (!host) return;
    setDetails(null);
    setBusy(true);
    setNotice('');
    try {
      setReports(await withTimeout(host.loadSources(sources)));
      if (save && !await withTimeout(host.saveSources(sources))) throw new Error('飞书未保存设置，请重试');
    } catch (problem) {
      setReports([]);
      setNotice(problem.message ?? '读取统计失败');
    } finally {
      setBusy(false);
    }
  }

  function apply(range) {
    setDetails(null);
    setSelection(range);
    setDraft(range);
    setValidation('');
  }

  function applyDates(event) {
    event.preventDefault();
    if (!draft.from || !draft.to || draft.from > draft.to) {
      setValidation('请填写日期，截止日期须为开始日期或之后。');
      return;
    }
    apply(draft);
    setMonth(calendarDate(draft.from));
  }

  const activeDays = date => dayKey(date) >= selection.from && dayKey(date) <= selection.to;
  const datesWithRecords = date => reports.some(report => report.days.get(dayKey(date))?.some(count => count > 0));
  const singleDay = selection.from === selection.to;
  const queryLabel = singleDay ? shortDate(selection.from) : `${shortDate(selection.from)}至${shortDate(selection.to)}`;

  return <main className="dashboard">
    <header className="header">
      <div><h1>日历联动看板</h1><p>{embedded ? '按所选日期字段统计 · 北京时间' : '交互示例'}</p></div>
      {host && !host.configuring && (reports.length > 0 || notice) && <button type="button" className="button" onClick={() => load()} disabled={busy}>刷新数据</button>}
    </header>
    {host?.configuring && <SourceSettings host={host} sources={sources} onChange={setSources} busy={busy} onPreview={() => load()} onSave={() => load(true)} />}
    <div className="workspace">
      <section className="calendar panel" aria-label="月历选日期">
        <DayPicker locale={zhCN} weekStartsOn={1} month={month} onMonthChange={setMonth} today={today}
          mode="single" selected={singleDay ? calendarDate(selection.from) : undefined}
          onDayClick={date => { const day = dayKey(date); apply({ from: day, to: day }); }}
          modifiers={{ inRange: activeDays, hasRecords: datesWithRecords }}
          modifiersClassNames={{ inRange: 'inRange', hasRecords: 'hasRecords' }}
          formatters={{ formatCaption: value => `${value.getFullYear()} 年 ${value.getMonth() + 1} 月` }}
          labels={{ labelPrevious: () => '上个月', labelNext: () => '下个月', labelDayButton: date => dayKey(date) }} />
        <button type="button" className="button month-button" onClick={() => apply(monthRange(month))}>查看整月</button>
      </section>
      <section className="statistics" aria-label="日期范围和统计">
        <form className="range panel" onSubmit={applyDates}>
          <label>开始日期<input type="date" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
          <label>截止日期<input type="date" value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
          <button className="button primary" type="submit">筛选</button>
          {validation && <p role="alert" className="error">{validation}</p>}
        </form>
        <div className="selection" aria-live="polite">{queryLabel}</div>
        {busy && <p className="state" role="status">正在读取飞书统计…</p>}
        {notice && <p className="state error" role="alert">{notice}</p>}
        {!busy && !notice && !reports.length && <p className="state">请设置数据源后预览。</p>}
        {reports.map((report, index) => {
          const counts = sumRange(report.days, selection, report.metrics.length);
          const { reviewIndex } = report;
          const scoreMetrics = reviewIndex == null ? report.metrics : report.metrics.slice(0, reviewIndex);
          return <section className="metric-group" key={`${index}-${report.name}`} aria-label={report.name}>
            <h2>{report.name}</h2>
            <div className={scoreMetrics.length === 1 ? 'cards single-card' : 'cards'}>
              {scoreMetrics.map((metric, metricIndex) => {
                const total = numberFormat.format(counts[metricIndex]);
                const reviewedIndex = reviewIndex == null ? null : reviewIndex + metricIndex;
                const reviewed = reviewedIndex == null ? null : numberFormat.format(counts[reviewedIndex]);
                const isPendingProgress = metricIndex === report.pendingIndex && reviewedIndex != null;
                const originalPending = isPendingProgress ? numberFormat.format(counts[metricIndex] + counts[reviewedIndex]) : null;
                return <div className={`metric-card metric-${metricIndex}`} key={metric}>
                  <button type="button" className="metric"
                    aria-haspopup="dialog" disabled={busy}
                    aria-label={`${report.name}，${metric}，${isPendingProgress ? `剩余 ${total} 条，原共 ${originalPending} 条` : `${total} 条`}，查看明细`}
                    onClick={() => setDetails({ report, metricIndex })}>
                    <span className="metric-label">{metric}{isPendingProgress && <small className="metric-original">原共 {originalPending} 条</small>}</span>
                    <span className="metric-value">{total}<span className="metric-chevron" aria-hidden="true">›</span></span>
                  </button>
                  {reviewedIndex != null && <button type="button" className="metric-review"
                    aria-haspopup="dialog" disabled={busy}
                    aria-label={`${report.name}，人工核验完成，${metric}，${reviewed} 条，查看明细`}
                    onClick={() => setDetails({ report, metricIndex: reviewedIndex })}>
                    <span>人工核验</span>
                    <span className="metric-review-value">{reviewed}<span className="metric-chevron" aria-hidden="true">›</span></span>
                  </button>}
                </div>;
              })}
            </div>
          </section>;
        })}
      </section>
    </div>
    {details && <RecordDetails {...details} selection={selection} queryLabel={queryLabel} host={host} onClose={() => setDetails(null)} />}
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
