import { groupSignals, signalDots } from './longwin.js?v=6785c2b63c64';
import {
  maximumDrawdown,
  drawdownSeries,
  drawdownTroughs,
  stages,
  rebounds,
  since2015,
  summary,
  presetWindow,
  dateWindow,
  PRICE_BASES,
  isPeriodic,
  periodCloses,
  loadCatalog,
  loadManifest,
  loadHistory,
  stageAverages,
} from './data.js?v=84c241036d0c';
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmt = (v, d) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', {
        minimumFractionDigits: d ?? (Math.abs(v) < 10 ? 4 : 2),
        maximumFractionDigits: d ?? (Math.abs(v) < 10 ? 4 : 2),
      })
    : '—';
const pct = (v) => (Number.isFinite(v) ? (v * 100).toFixed(2) + '%' : '—');
const sourceName = {
  csindex: '中证指数官网',
  sina_hk: '新浪港股指数',
  sina_archive: '新浪历史归档',
  csv: 'CSV补录',
  eastmoney: '东方财富',
  tencent: '腾讯财经',
  yahoo: 'Yahoo Finance',
  stooq: 'Stooq',
  sina_global: '新浪国际行情',
  sina_futures: '新浪期货',
  sina_forex: '新浪外汇',
  sge: '上金所',
  lbma: 'LBMA 定盘价归档',
};
const sourceForDate = (m, date) =>
  m.source?.historical_sources?.find((s) => date >= s.first && date <= s.last) ?? m.source;
const benchmarkFor = (m) => m.source?.historical_sources?.find((s) => s.provider === 'lbma');
function sourceList(m) {
  const sources = [...(m.source?.historical_sources ?? []), m.source];
  return [...new Set(sources.map((s) => sourceName[s?.provider] ?? '—'))].join(' / ');
}
const statusName = {
  available: '已入库',
  stale: '保留旧数据',
  blocked: '访问受限',
  unavailable: '待补齐',
  pending: '待导入',
};
const state = {
  catalog: [],
  manifest: { assets: {} },
  tableRange: 'all',
  tableBasis: 'intraday',
  tableStart: null,
  tableEnd: null,
  tableSummaries: new Map(),
  tableLoadToken: 0,
  chartBasis: 'intraday',
  page: 1,
  pageSize: 15,
  asset: 'csi300',
  preset: 'all',
  points: [],
  visible: [],
  loadToken: 0,
  rows: [],
};
let syncFloatingHeader = null;
const meta = (id) => state.manifest.assets[id] ?? { status: 'pending', count: 0 };
const assetById = (id) => state.catalog.find((a) => a.id === id);
const hasHistory = (id) => (meta(id).count ?? 0) > 0;
const hasGap = (id) =>
  hasHistory(id) && assetById(id)?.reference_start && meta(id).first > assetById(id).reference_start;
const getSummary = (id, range = state.tableRange, basis = state.tableBasis) =>
  range === 'custom'
    ? (state.tableSummaries.get(id)?.[basis] ?? null)
    : (meta(id).summaries_by_basis?.[basis]?.[range] ??
      (basis === 'close' ? meta(id).summaries?.[range] : null));
const tableRangeLabel = () =>
  state.tableRange === 'custom'
    ? `自选日期：${state.tableStart} — ${state.tableEnd}`
    : state.tableRange === 'all'
      ? '历史至今'
      : '2015高点至今';
const tableLatest = (id, s) =>
  s?.latest ?? (state.tableRange === 'custom' ? null : getSummary(id, 'all', 'close')?.latest);
const basisName = (basis) =>
  ({ intraday: '日内高低（跨日）', close: '日收盘', weekly: '周收盘价', monthly: '月收盘价' })[basis];
const pointName = (basis) => (basis === 'weekly' ? '周收盘点' : basis === 'monthly' ? '月收盘点' : '交易日');
const trendName = (basis) => (isPeriodic(basis) ? basisName(basis) : '日收盘');
const periodNote = (basis) =>
  basis === 'weekly'
    ? '周一至周日取末次交易日收盘；未结束的末周按截至日快照暂估'
    : basis === 'monthly'
      ? '自然月取末次交易日收盘；未结束的末月按截至日快照暂估'
      : '';
const alertNames = { reached: '已达到', near: '临近目标', far: '未临近', unavailable: '不可计算' };
function alertMarkup(target, depth) {
  const status = target?.status ?? 'unavailable';
  return `<div class="level-line"><span class="level-label">${depth}%</span><span class="target-alert ${status}">${alertNames[status]}</span></div>`;
}
function remainingMarkup(target, depth) {
  return `<div class="level-line"><span class="level-label">${depth}%</span><span>${target?.status === 'reached' ? '已达 · 0.00%' : pct(target?.remainingDrop)}</span></div>`;
}
function levelsMarkup(s) {
  return [70, 80]
    .map(
      (depth) =>
        `<div class="level-line"><span class="level-label">${depth}%</span>${fmt(s?.targets?.[String(depth)]?.level)}</div>`,
    )
    .join('');
}

function tableLoading(busy) {
  $('#apply-table-dates').disabled = busy;
  $('#apply-table-dates').textContent = busy ? '计算中…' : '应用';
  $('#export-table').disabled = busy;
  $('.table-card').setAttribute('aria-busy', String(busy));
}
function tablePreset(range) {
  ++state.tableLoadToken;
  tableLoading(false);
  state.tableRange = range;
  state.page = 1;
  $('#table-date-controls').hidden = true;
  $('#table-custom-range').setAttribute('aria-expanded', 'false');
  $('#table-date-error').textContent = '';
  $('#table-date-status').textContent = '';
  renderTable();
}
async function applyTableDates() {
  const start = $('#table-date-start').value,
    end = $('#table-date-end').value;
  $('#table-date-error').textContent = '';
  try {
    dateWindow([], start, end);
  } catch (error) {
    $('#table-date-error').textContent = error.message;
    return;
  }
  const token = ++state.tableLoadToken,
    assets = state.catalog.filter((a) => hasHistory(a.id)),
    results = new Map(),
    failures = [];
  let cursor = 0,
    completed = 0;
  tableLoading(true);
  $('#table-date-status').textContent = `正在读取历史并计算 0 / ${assets.length}…`;
  async function worker() {
    while (cursor < assets.length && token === state.tableLoadToken) {
      const asset = assets[cursor++];
      try {
        const points = await loadHistory(asset.id);
        if (token !== state.tableLoadToken) return;
        const window = dateWindow(points, start, end).points;
        results.set(
          asset.id,
          Object.fromEntries(PRICE_BASES.map((basis) => [basis, summary(window, 'all', basis)])),
        );
      } catch (error) {
        failures.push(asset.name);
      }
      if (token === state.tableLoadToken)
        $('#table-date-status').textContent = `正在读取历史并计算 ${++completed} / ${assets.length}…`;
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(6, assets.length) }, () => worker()));
    if (token !== state.tableLoadToken) return;
    if (failures.length) {
      $('#table-date-error').textContent =
        `${failures.length} 个标的读取失败（${failures.slice(0, 3).join('、')}），本次日期筛选未应用，请重试。`;
      return;
    }
    state.tableStart = start;
    state.tableEnd = end;
    state.tableSummaries = results;
    state.tableRange = 'custom';
    state.page = 1;
    renderTable();
  } finally {
    if (token === state.tableLoadToken) {
      tableLoading(false);
      $('#table-date-status').textContent = '';
    }
  }
}
function setupFloatingHeader() {
  const scroller = $('.table-scroll'),
    source = scroller.querySelector('table'),
    overlay = document.createElement('div');
  overlay.className = 'table-floating-head';
  overlay.hidden = true;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.inert = true;
  document.body.append(overlay);
  let frame = null,
    dirty = true;
  function update() {
    frame = null;
    if (dirty) {
      const table = document.createElement('table'),
        columns = document.createElement('colgroup'),
        head = source.tHead.cloneNode(true);
      for (const th of source.tHead.rows[0].cells) {
        const col = document.createElement('col');
        col.style.width = th.getBoundingClientRect().width + 'px';
        columns.append(col);
      }
      head.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      table.append(columns, head);
      table.style.width = source.getBoundingClientRect().width + 'px';
      overlay.replaceChildren(table);
      dirty = false;
    }
    const bounds = scroller.getBoundingClientRect(),
      tableBounds = source.getBoundingClientRect(),
      head = source.tHead.getBoundingClientRect();
    const top = Math.max(0, $('header').getBoundingClientRect().bottom);
    overlay.hidden = !(head.top < top && tableBounds.bottom > top && bounds.width > 0);
    if (!overlay.hidden) {
      overlay.style.left = bounds.left + 'px';
      overlay.style.width = bounds.width + 'px';
      overlay.style.top = Math.min(top, tableBounds.bottom - head.height) + 'px';
      overlay.scrollLeft = scroller.scrollLeft;
    }
  }
  const schedule = (measure = false) => {
    dirty = dirty || measure;
    if (frame === null) frame = requestAnimationFrame(update);
  };
  window.addEventListener('scroll', () => schedule(), { passive: true });
  window.addEventListener('resize', () => schedule(true), { passive: true });
  scroller.addEventListener('scroll', () => schedule(), { passive: true });
  const observer = new ResizeObserver(() => schedule(true));
  for (const element of [source, source.tHead, scroller]) observer.observe(element);
  syncFloatingHeader = () => schedule(true);
  schedule();
}

function statusHTML(id) {
  const m = meta(id),
    gap = hasGap(id);
  return `<span class="data-status ${m.status === 'available' && !gap ? '' : m.status === 'stale' || gap ? 'warning' : 'error'}">${gap ? '早期未齐' : (statusName[m.status] ?? '待核验')}</span>`;
}
function downloadCSV(filename, rows) {
  const csv =
    '\uFEFF' +
    rows
      .map((row) => row.map((v) => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
      .join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function filteredRows() {
  const group = $('#table-group').value,
    query = $('#table-search').value.trim().toLowerCase(),
    filter = $('#table-alert').value;
  let rows = state.catalog.filter((a) => {
    if (
      (group !== 'all' && a.group !== group) ||
      (query && !(a.name + ' ' + a.code).toLowerCase().includes(query))
    )
      return false;
    const s = getSummary(a.id),
      states = Object.values(s?.targets ?? {}).map((t) => t.status);
    return (
      filter === 'all' ||
      (filter === 'near'
        ? states.includes('near')
        : filter === 'reached'
          ? states.includes('reached')
          : (s?.alert ?? 'unavailable') === filter)
    );
  });
  if ($('#table-sort').value === 'drawdown')
    rows.sort(
      (a, b) => (getSummary(a.id)?.mdd?.drawdown ?? Infinity) - (getSummary(b.id)?.mdd?.drawdown ?? Infinity),
    );
  return rows;
}
function renderTable() {
  state.rows = filteredRows();
  const total = state.rows.length,
    pages = Math.max(1, Math.ceil(total / state.pageSize));
  state.page = Math.min(state.page, pages);
  const custom = state.tableRange === 'custom',
    ready = state.rows.filter((a) => (custom ? getSummary(a.id)?.count : hasHistory(a.id)));
  $('#table-count').textContent = `${total}`;
  $('#table-period').textContent =
    (custom
      ? tableRangeLabel()
      : state.tableRange === 'all'
        ? '历史至今：数据源可用范围'
        : '2015高点至今：从各标的当年所选口径高点起算') +
    ' · ' +
    basisName(state.tableBasis) +
    (isPeriodic(state.tableBasis) ? ' · ' + periodNote(state.tableBasis) : '');
  $('#table-alert-context').textContent = custom
    ? '预警按区间末快照计算 · 非交易日使用区间内最近交易日'
    : '预警：距目标仍需下跌 ≤20% · 最新入库快照';
  $('#table-latest-heading').textContent = custom ? '区间末点位' : '最新点位';
  document
    .querySelectorAll('#table-range button')
    .forEach((b) => b.classList.toggle('selected', b.dataset.range === state.tableRange));
  const pointType = state.tableBasis === 'intraday' ? '日内' : basisName(state.tableBasis);
  $('#peak-heading').textContent = '回撤峰值 · ' + pointType;
  $('#trough-heading').textContent = '回撤谷值 · ' + pointType;
  $('#page-label').textContent = `${state.page} / ${pages}`;
  $('#previous-page').disabled = state.page <= 1;
  $('#next-page').disabled = state.page >= pages;
  const records = ready.reduce((n, a) => n + (custom ? getSummary(a.id).count : meta(a.id).count), 0),
    dates = ready.map((a) => (custom ? getSummary(a.id).start : meta(a.id).first)).sort();
  const gaps = custom
    ? total - ready.length
    : state.rows.filter((a) => !hasHistory(a.id) || hasGap(a.id)).length;
  const matches = (status) =>
    state.rows.filter((a) => Object.values(getSummary(a.id)?.targets ?? {}).some((t) => t.status === status))
      .length;
  const metrics = [
    [
      'assets',
      custom ? '区间有数据标的' : '已入库标的',
      `${ready.length}<small> / ${total}</small>`,
      custom ? `${gaps} 个区间无数据` : `${gaps} 个历史待补齐`,
    ],
    [
      'data',
      custom ? '区间日线总数' : '历史日线总数',
      records.toLocaleString('en-US'),
      dates.length ? '始于 ' + dates[0] : '暂无日线',
    ],
    ['reached', '已达目标', matches('reached'), '已跌至 70% 或 80% 目标'],
    ['near', '临近目标', matches('near'), '距任一目标仍需跌 ≤20%'],
  ];
  $('#metrics').innerHTML = metrics
    .map(
      ([icon, label, value, hint]) =>
        `<div class="metric ${icon}"><span class="metric-icon"><svg aria-hidden="true" class="icon"><use href="#icon-${icon}"/></svg></span><div>${label}<strong>${value}</strong><p>${hint}</p></div></div>`,
    )
    .join('');
  const rows = state.rows.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
  $('.table-scroll').scrollLeft = 0;
  $('#table-body').innerHTML =
    rows
      .map((asset) => {
        const m = meta(asset.id),
          s = getSummary(asset.id),
          d = s?.mdd,
          latest = tableLatest(asset.id, s);
        const reason =
          custom && !s
            ? '所选日期内无可用日线'
            : state.tableBasis === 'intraday'
              ? state.tableRange === '2015' && !s
                ? '无法确定2015高点，可切换收盘'
                : '有效日内高低价不足，可切换收盘'
              : '此范围无可用记录';
        return `<tr class="${state.asset === asset.id ? 'selected-asset' : ''} ${hasHistory(asset.id) ? '' : 'unavailable-row'}" ${hasHistory(asset.id) ? `data-asset="${asset.id}" data-alert-state="${s?.alert ?? 'unavailable'}" tabindex="0" role="button" aria-label="查看${esc(asset.name)}走势"` : ''}><td><b>${esc(asset.name)}</b><small>${esc(asset.code)} · ${esc(asset.group)}</small></td>
 <td class="strong decline-value">${pct(d?.drawdown)}${d ? `<div class="bar"><div style="width:${Math.min(100, -d.drawdown * 100)}%"></div></div>` : `<small class="calculation-note">${reason}</small>`}</td>
 <td class="latest"><b>${fmt(latest?.value)}</b><small>${latest?.date ?? '—'} · ${esc(asset.unit)}</small></td>
 <td class="target-alerts">${[70, 80].map((depth) => alertMarkup(s?.targets?.[String(depth)], depth)).join('')}</td>
 <td class="target-remaining">${[70, 80].map((depth) => remainingMarkup(s?.targets?.[String(depth)], depth)).join('')}</td>
 <td>${fmt(d?.peak.value)}<small>${d?.peak.date ?? '—'}</small></td>
 <td>${fmt(d?.trough.value)}<small>${d?.trough.date ?? '—'}</small></td>
 <td>${d?.days.toLocaleString() ?? '—'}</td>
 <td class="target-baseline">${fmt(s?.peak?.value)}<small>${s?.peak?.date ?? '—'}</small></td>
 <td class="target-levels">${levelsMarkup(s)}</td>
 <td class="source-info">${m.first ?? '—'} — ${m.last ?? '—'}<small>${esc(sourceList(m))} · ${(m.count ?? 0).toLocaleString()}日</small>${s && isPeriodic(state.tableBasis) ? `<small>${s.basisCount.toLocaleString()} 个${pointName(state.tableBasis)}</small>` : ''}${s ? `<small class="coverage-note">计算起点 ${s.calculationStart ?? '无有效高低价'}${s.excludedOhlcCount ? ` · 排除 ${s.excludedOhlcCount} 日缺失/异常高低价` : ''}</small>` : ''}${custom ? `<small class="coverage-note">${s ? `区间 ${s.start} — ${s.end} · ${s.count.toLocaleString()}日` : '所选日期内无可用日线'}</small>` : ''}${state.tableRange === '2015' && s ? `<small class="coverage-note">${esc(s.note)}</small>` : ''}</td><td>${statusHTML(asset.id)}</td></tr>`;
      })
      .join('') || '<tr><td colspan="12" class="empty">没有匹配的标的，请调整筛选。</td></tr>';
  syncFloatingHeader?.();
}
function renderAudit() {
  const m = meta('shanghai'),
    close = m.summaries_by_basis?.close?.all,
    day = m.summaries_by_basis?.intraday?.all,
    v = state.manifest.validation;
  $('#data-audit-body').innerHTML =
    `<p>${esc($('#updated-at').textContent)}。共 ${state.catalog.length} 个标的，${state.catalog.filter((a) => hasHistory(a.id)).length} 个已入库。标注“早期未齐”表示未覆盖参考图的早期年份。各标的覆盖区间与来源见表格右侧，缺失日线不做模拟补点。同一标的可能已达到 70% 目标、同时临近 80% 目标，两项分别统计。</p><p>上证指数收盘口径：${close?.mdd?.peak.date} 的 ${fmt(close?.mdd?.peak.value)} → ${close?.mdd?.trough.date} 的 ${fmt(close?.mdd?.trough.value)}；日内高低口径：${day?.mdd?.peak.date} 的 ${fmt(day?.mdd?.peak.value)} → ${day?.mdd?.trough.date} 的 ${fmt(day?.mdd?.trough.value)}。两组日期与点位不可混用。</p><p>最新入库点位 ${fmt(close?.latest.value)}，日期 ${close?.latest.date ?? '—'}。${v?.summary ? esc(v.summary) : '页面显示的是已入库行情快照，不是实时逐笔价。'}</p><p>70%目标 = 所选范围最高点 × 30%；80%目标 = 所选范围最高点 × 20%。仍需下跌 = max(0，1 − 目标点位 ÷ 当前点位)；仍需下跌 ≤20% 为临近，当前≤目标为已达到。“目标基准最高点”与“最大回撤峰点”可能属于不同年份，已分别列出。</p><p>峰谷用时按标的实际日线记录统计交易日，不计起点，计入终点。日内口径只比较跨交易日的先峰后谷；无效或缺失高低价不参与计算，也不以收盘价补造。</p>`;
}
let plan,
  planLoading = false;
const planEnabled = () => $('#longwin-buy').checked || $('#longwin-sell').checked;
function clearSignals() {
  $('#plan-status').textContent = '';
  $('#plan-details').hidden = true;
  $('.plan-list').replaceChildren();
}
async function changeSignals() {
  if (planEnabled() && !plan) {
    if (planLoading) return;
    planLoading = true;
    $('#plan-status').textContent = '读取调仓记录…';
    try {
      const res = await fetch('data/longwin150.json?v=99c60b5c02e9', { cache: 'no-store' });
      if (!res.ok) throw Error();
      const payload = await res.json();
      if (payload.plan !== '长赢指数投资计划-150份' || !payload.orders?.length) throw Error();
      plan = payload;
    } catch {
      if (planEnabled()) {
        $('#longwin-buy').checked = $('#longwin-sell').checked = false;
        $('#plan-status').textContent = '调仓记录加载失败，请重新勾选重试。';
      }
      return;
    } finally {
      planLoading = false;
    }
  }
  if (state.visible.length) renderChart();
  else clearSignals();
}
function chartSignals(raw, points, start, end) {
  clearSignals();
  if (!planEnabled() || !plan) return new Map();
  const scope = $('#longwin-scope').value;
  const { groups, rows, missing } = groupSignals(plan, {
    assetId: state.asset,
    scope,
    buy: $('#longwin-buy').checked,
    sell: $('#longwin-sell').checked,
    start,
    end,
    raw,
    points,
  });
  const status = $('#plan-status');
  if (!rows.length) {
    const related =
      scope === 'matched' && plan.orders.filter((r) => plan.funds[r.code].asset === state.asset);
    if (related && !related.length) status.textContent = '该标的暂无对应基金，可切换至「全计划对照」';
    else if (related && related.at(-1).date < state.points[0].date)
      status.textContent = '对应操作早于行情起点，无法标记';
    else status.textContent = '本区间无所选方向的操作';
    return groups;
  }
  const buys = rows.filter((r) => r.side === 'buy').length;
  const summary = [
    buys && `买入 ${buys} 笔`,
    rows.length > buys && `卖出 ${rows.length - buys} 笔`,
    `${groups.size} 个标记`,
    missing && `${missing} 笔无当日行情`,
    scope === 'all' && '全部基金操作，仅对照时间',
    isPeriodic(state.chartBasis) ? '按周期末收盘合并' : '按信号日收盘标记',
  ];
  status.textContent = summary.filter(Boolean).join(' · ');
  $('#plan-details').hidden = false;
  $('.plan-list').innerHTML = rows
    .reverse()
    .map(
      (r) =>
        `<div><time>${esc(r.date)}</time><b class="${r.side}">${r.side === 'buy' ? '买入' : '卖出'} ${r.units} 份</b><span>${esc(r.code)}　${esc(r.name)}</span><span>${esc(assetById(state.asset).name)} · ${r.day ? '收盘 ' + fmt(r.day.value) : '无当日行情'}</span></div>`,
    )
    .join('');
  return groups;
}
function renderAverages(declines, rises) {
  const panel = $('#stage-averages');
  panel.hidden = false;
  function block(type, intervals, field, label) {
    const mean = stageAverages(intervals, field);
    const change = mean.change === null ? '—' : (mean.change > 0 ? '+' : '') + pct(mean.change);
    const duration = mean.days === null ? '—' : fmt(mean.days, 2) + ' 个交易日';
    const sample = mean.changeCount === mean.count ? '' : ` · 幅度可算 ${mean.changeCount} 段`;
    return `<div class="stage-average ${type}">
        <span>${type === 'decline' ? '↘' : '↗'} ${label} <small>${mean.count} 段${sample}</small></span>
        <span>平均${label === '下跌' ? '跌幅' : '涨幅'} <b>${change}</b></span>
        <span>平均用时 <b>${duration}</b></span>
      </div>`;
  }
  panel.innerHTML = block('decline', declines, 'drawdown', '下跌') + block('rebound', rises, 'gain', '上涨');
}

function clearSelection() {
  $('#stage-selection').hidden = true;
  $('#selection-text').textContent = '';
  $('#selected-interval')?.remove();
  $('.stage[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
}
const scrollBehavior = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

function locateStage(card, stage, { x, y, top, bottom }) {
  clearSelection();
  card.setAttribute('aria-pressed', 'true');
  const { start, end, days, change, type } = stage;
  const from = x(start), to = x(end), middle = (from + to) / 2;
  const width = Math.max(6, to - from);
  const wrap = $('.plot-wrap');
  const panel = $('#stage-selection');
  panel.className = type;
  panel.hidden = false;
  $('#selection-text').innerHTML =
    `<b>${card.querySelector('.stage-number').textContent} · ${type === 'decline' ? '下跌' : '反弹'} ${change}</b>
      <span>${start.date}　${fmt(start.value)}　→　${end.date}　${fmt(end.value)}</span>
      <span>${days.toLocaleString()} 个交易日</span>`;
  // Always draw the selected endpoints, even if the overall stage layer is off.
  $('#plot').insertAdjacentHTML('beforeend', `
    <g id="selected-interval" class="${type}" pointer-events="none">
      <rect x="${middle - width / 2}" width="${width}" y="${top}" height="${bottom - top}" fill="currentColor" opacity=".13"/>
      <path d="M${from} ${top}V${bottom}M${to} ${top}V${bottom}" stroke="currentColor" stroke-dasharray="3 3" opacity=".7"/>
      <path d="M${middle - 7} ${top - 15}h14l-7 10Z" fill="currentColor"/>
      <line x1="${from}" y1="${y(start)}" x2="${to}" y2="${y(end)}" stroke="currentColor" stroke-width="3"/>
      ${[start,end].map(p=>`<circle cx="${x(p)}" cy="${y(p)}" r="7" fill="none" stroke="white" stroke-width="5"/>
        <circle cx="${x(p)}" cy="${y(p)}" r="7" fill="none" stroke="currentColor" stroke-width="2.5"/>`).join('')}
    </g>`);
  $('#tooltip').style.display='none';
  $('#crosshair').setAttribute('visibility','hidden');
  wrap.scrollLeft = middle - wrap.clientWidth / 2;
  $('#back-to-stage').focus({preventScroll:true});
  panel.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
}

function clearPlot(message, title = '暂未取得历史数据') {
  clearSelection();
  $('#stage-averages').hidden = true;
  $('#stage-list').onclick = null;
  clearSignals();
  $('#drawdown-summary').hidden = true;
  $('#drawdown-summary').textContent = '';
  $('#plot').innerHTML = '';
  $('#plot').style.display = 'none';
  $('#tooltip').style.display = 'none';
  let empty = $('.plot-wrap .chart-empty');
  if (!empty) {
    empty = document.createElement('div');
    empty.className = 'chart-empty';
    $('.plot-wrap').append(empty);
  }
  empty.innerHTML = `<strong>${esc(title)}</strong><p>${esc(message)}</p><small>不会使用模拟行情替代缺失数据。</small>`;
  $('#stage-list').innerHTML = '';
  $('#stage-count').textContent = '0 段';
  $('#visible-period').textContent = '';
  $('#benchmark-note').hidden = true;
  $('#chart-source').textContent = '';
  state.visible = [];
}
async function selectAsset(id, preset = state.preset, basis = state.chartBasis, dates = null) {
  const customDates =
    preset === 'custom' ? (dates ?? { start: $('#date-start').value, end: $('#date-end').value }) : null;
  $('#ratio-option').hidden = !['gold', 'silver'].includes(id);
  state.asset = id;
  state.preset = preset;
  state.chartBasis = basis;
  $('#chart-basis').value = basis;
  const token = ++state.loadToken,
    asset = assetById(id),
    m = meta(id);
  state.points = [];
  state.visible = [];
  document
    .querySelectorAll('tr[data-asset]')
    .forEach((row) => row.classList.toggle('selected-asset', row.dataset.asset === id));
  $('#chart-asset').value = id;
  $('#chart-title').innerHTML = `${esc(asset.name)} <span>${esc(asset.code)}</span>`;
  $('#chart-subtitle').textContent =
    `${asset.group} · ${asset.unit} · 走势为${trendName(state.chartBasis)} · 回撤按${basisName(state.chartBasis)}`;
  $('#chart-summary').textContent = '';
  $('#chart-quality').textContent = '';
  $('#range-error').textContent = '';
  $('#date-start').value = '';
  $('#date-end').value = '';
  $('#export-chart').disabled = true;
  if (!hasHistory(id)) {
    clearPlot(
      (m.errors ?? [])
        .map(
          (e) => `${sourceName[e.provider] ?? e.provider}：${e.blocked ? '网络访问受限' : '未返回可用历史'}`,
        )
        .join('；') || '该标的尚未执行成功的历史导入。',
    );
    $('#chart-quality').textContent = asset.note;
    return;
  }
  clearPlot('正在加载已入库的完整日线…', '加载中');
  try {
    const points = await loadHistory(id);
    if (token !== state.loadToken) return;
    state.points = points;
    if (!m.summaries) {
      m.summaries = { all: summary(points), 2015: summary(points, '2015') };
      renderTable();
    }
    for (const input of ['#date-start', '#date-end']) {
      $(input).min = points[0].date;
      $(input).max = points.at(-1).date;
    }
    if (customDates) {
      $('#date-start').value = customDates.start;
      $('#date-end').value = customDates.end;
      document.querySelectorAll('#chart-range button').forEach((b) => b.classList.remove('selected'));
      renderChart();
    } else setRange(preset);
  } catch (error) {
    if (token === state.loadToken) {
      clearPlot(error.message, '读取历史文件失败');
      $('#range-error').textContent = '请重新导入该标的后刷新页面。';
    }
  }
}
function setRange(preset) {
  state.preset = preset;
  document
    .querySelectorAll('#chart-range button')
    .forEach((b) => b.classList.toggle('selected', b.dataset.range === preset));
  if (!state.points.length) return;
  const window = presetWindow(state.points, preset, state.chartBasis);
  $('#date-start').value = window.start ?? '';
  $('#date-end').value = window.end ?? '';
  if (window.points.length < 2) {
    $('#range-error').textContent = window.note;
    $('#chart-quality').textContent = window.note;
    $('#chart-summary').textContent = '';
    clearPlot(window.note, '所选口径数据不足');
    $('#export-chart').disabled = true;
    return;
  }
  renderChart();
}
// Sampling affects only the drawing. Calculations and CSV retain every daily close.
function drawingPoints(points) {
  if (points.length <= 2400) return points;
  const result = [points[0]],
    size = Math.ceil(points.length / 1100);
  for (let i = 1; i < points.length - 1; i += size) {
    const bucket = points.slice(i, Math.min(i + size, points.length - 1));
    const min = bucket.reduce((a, b) => (a.value < b.value ? a : b)),
      max = bucket.reduce((a, b) => (a.value > b.value ? a : b));
    result.push(...[min, max].sort((a, b) => a.date.localeCompare(b.date)));
  }
  result.push(points.at(-1));
  return result;
}
let metalRatios;
async function toggleRatio() {
  const toggle = $('#ratio-toggle');
  const status = $('#ratio-status');
  status.textContent = '';
  if (toggle.checked && !metalRatios) {
    status.textContent = '加载中…';
    try {
      const [gold, silver] = await Promise.all([loadHistory('gold'), loadHistory('silver')]);
      const prices = new Map(silver.map(p => [p.date, p.value]));
      metalRatios = new Map();
      for (const { date, value } of gold) {
        const denominator = prices.get(date);
        if (value > 0 && denominator > 0) metalRatios.set(date, value / denominator);
      }
      status.textContent = '';
    } catch {
      if (toggle.checked) status.textContent = '加载失败，请重试';
      toggle.checked = false;
    }
  }
  renderChart();
}

function ratioOverlay(points, x, right, top, bottom, values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.1, 0.025);
  const span = high - low + 2 * pad;
  const y = value => bottom - (value - low + pad) / span * (bottom - top);
  let svg = `<g fill="#7041b5" font-size="11"><text x="${right}" y="${top - 16}">金银比</text>`;
  for (let i = 0; i <= 4; i++) {
    const tick = low - pad + span * i / 4;
    svg += `<text x="${right}" y="${y(tick) + 4}">${tick.toFixed(2)}</text>`;
  }
  // Break the line wherever the other metal has no quote for this exact date.
  let path = '';
  let connected = false;
  for (const point of points) {
    const ratio = metalRatios.get(point.date);
    if (ratio !== undefined) {
      const coords = `${x(point).toFixed(2)},${y(ratio).toFixed(2)}`;
      path += connected ? 'L' + coords : 'M' + coords + 'h0';
    }
    connected = ratio !== undefined;
  }
  return svg + `<path class="ratio-line" d="${path}" fill="none" stroke="#7041b5" stroke-width="1.6" stroke-linecap="round"/></g>`;
}

function renderChart() {
  if (!state.points.length) return;
  const start = $('#date-start').value,
    end = $('#date-end').value,
    raw = state.points.filter((p) => p.date >= start && p.date <= end),
    points = isPeriodic(state.chartBasis) ? periodCloses(raw, state.chartBasis) : raw;
  $('#export-chart').textContent = isPeriodic(state.chartBasis)
    ? `↓ ${basisName(state.chartBasis)} CSV`
    : '↓ 日线 CSV';
  $('#period-method-hint').textContent = isPeriodic(state.chartBasis)
    ? periodNote(state.chartBasis)
    : '2015模式从当年所选口径高点起算 · 走势线保留每日收盘';
  $('#tooltip').style.display = 'none';
  if (!start || !end || start > end || points.length < 2) {
    $('#range-error').textContent = `请选择包含至少两个${pointName(state.chartBasis)}的有效日期范围。`;
    $('#chart-summary').textContent = '';
    clearPlot(`该时间窗口没有足够的${pointName(state.chartBasis)}。`, '无法计算所选区间');
    $('#export-chart').disabled = true;
    return;
  }
  clearSelection();
  state.visible = points;
  $('#range-error').textContent = '';
  $('.plot-wrap .chart-empty')?.remove();
  $('#plot').style.display = 'block';
  $('#export-chart').disabled = false;
  const asset = assetById(state.asset),
    m = meta(state.asset),
    dd = maximumDrawdown(raw, state.chartBasis),
    threshold = Number($('#decline-threshold').value),
    recovery = Number($('#recovery-threshold').value),
    ss = stages(raw, threshold, recovery, state.chartBasis),
    rs = rebounds(raw, threshold, recovery, state.chartBasis),
    showDecline = $('#decline-toggle').checked,
    showRebound = $('#rebound-toggle').checked,
    showMax = showDecline && $('#max-toggle').checked && dd,
    showStages = $('#stage-toggle').checked;
  const showAmplitude = $('#drawdown-toggle').checked,
    amplitudes = showAmplitude ? drawdownSeries(raw, state.chartBasis) : [],
    validAmplitudes = amplitudes.filter((p) => Number.isFinite(p.value)),
    showAmplitudePlot = validAmplitudes.length > 0,
    amplitudeByDate = new Map(amplitudes.map((p) => [p.date, p]));
  $('#drawdown-summary').hidden = !showAmplitude;
  if (showAmplitude) {
    const latest = amplitudes.at(-1),
      deepest = validAmplitudes.reduce((a, b) => (!a || b.value < a.value ? b : a), null);
    $('#drawdown-summary').innerHTML = deepest
      ? `<span>${latest?.date === points.at(-1).date ? '截至日' : '最近可算'}回撤幅度 <b>${pct(latest?.value)}</b> · ${latest?.date}</span><span>区间最深 <b>${pct(deepest.value)}</b> · ${deepest.date}</span><small>相对所选窗口内此前最高点 · ≥10% 区间加深 · ${esc(basisName(state.chartBasis))}${state.chartBasis === 'intraday' ? '（前日及更早最高价至当日最低价）' : ''}</small>`
      : '<span>所选口径没有足够的有效峰谷计算回撤幅度，可切换日、周或月收盘价。</span>';
  } else $('#drawdown-summary').textContent = '';
  $('#chart-subtitle').textContent =
    `${asset.group} · ${asset.unit} · 走势为${trendName(state.chartBasis)} · 回撤按${basisName(state.chartBasis)}`;
  const benchmark = benchmarkFor(m);
  const includesFix = benchmark && points[0].date <= benchmark.last;
  $('#benchmark-note').hidden = !includesFix;
  if (includesFix) {
    const intraday = state.chartBasis === 'intraday';
    const since = m.summaries_by_basis.intraday.all.calculationStart;
    $('#chart-subtitle').textContent = `${asset.group} · ${asset.unit} · 回撤按${basisName(state.chartBasis)}`;
    $('#period-method-hint').textContent = '浅金色区间为定盘价';
    $('#benchmark-note span').textContent =
      `${benchmark.first} 至 ${benchmark.last} 为${benchmark.name}。` +
      (intraday
        ? `该段仅展示走势，日内高低价从 ${since} 开始。 `
        : '该段以定盘价作为每日基准，参与回撤与阶段统计。');
    $('#use-close').hidden = !intraday;
  }
  $('#chart-summary').className = showDecline
    ? ''
    : showRebound
      ? 'chart-summary-rebound'
      : 'chart-summary-neutral';
  $('#chart-summary').innerHTML =
    showDecline && dd
      ? `<span class="summary-label">所选区间最大回撤</span><strong>${pct(dd.drawdown)}</strong><span>${dd.peak.date} <i>→</i> ${dd.trough.date}</span><span class="summary-days">用时 ${dd.days.toLocaleString()} 个交易日</span>`
      : showRebound
        ? '<span class="rebound-color">反弹区间</span><span>以所选口径的阶段谷底为基准，标记至后续阶段高点。</span>'
        : showDecline && !dd
          ? '<span>该口径缺少有效高低价，暂不计算回撤；可切换日收盘。</span>'
          : '<span>当前仅展示价格走势。</span>';
  const showRatio = !$('#ratio-option').hidden && $('#ratio-toggle').checked && metalRatios;
  const ratios = showRatio ? points.map(p => metalRatios.get(p.date)).filter(Number.isFinite) : [];
  if (showRatio) $('#ratio-status').textContent = ratios.length ? '' : '区间内无同日报价';
  const plot = $('#plot'),
    allLabels = $('#all-labels').checked;
  const width = $('.plot-wrap').clientWidth;
  const W = allLabels ? Math.max(width, 1120) : width;
  const H = Math.min(460, Math.max(350, W * 0.36)),
    L = 68,
    R = (showAmplitudePlot ? 69 : 0) + (ratios.length ? 55 : showAmplitudePlot ? 0 : 38),
    T = 36,
    B = 38;
  plot.setAttribute('viewBox', `0 0 ${W} ${H}`);
  plot.style.minWidth = allLabels ? '1120px' : '';
  const minValue = points.reduce(
      (n, p) => Math.min(n, p.value),
      Math.min(dd?.trough.value ?? Infinity, ...ss.map((s) => s.trough.value)),
    ),
    maxValue = points.reduce(
      (n, p) => Math.max(n, p.value),
      Math.max(dd?.peak.value ?? -Infinity, ...ss.map((s) => s.peak.value), ...rs.map((r) => r.peak.value)),
    ),
    logPrice = includesFix && minValue > 0 && $('#log-price').checked,
    scale = logPrice ? Math.log : (v) => v,
    span = scale(maxValue) - scale(minValue) || Math.max(Math.abs(scale(maxValue)) * 0.1, 1),
    min = scale(minValue) - span * 0.13,
    max = scale(maxValue) + span * 0.15,
    first = Date.parse(points[0].date),
    last = Date.parse(points.at(-1).date),
    x = (p) => L + ((Date.parse(p.date) - first) / (last - first)) * (W - L - R),
    y = (p) => T + ((max - scale(p.value)) / (max - min)) * (H - T - B);
  const amplitudeDepth = validAmplitudes.reduce((deepest, p) => Math.max(deepest, -p.value), 0),
    amplitudeStep = Math.max(0.1, Math.ceil(amplitudeDepth / 6 / 0.1 - 1e-12) * 0.1),
    amplitudeFloor = Math.max(
      amplitudeStep,
      Math.ceil(amplitudeDepth / amplitudeStep - 1e-12) * amplitudeStep,
    ),
    amplitudeY = (p) => T + (-p.value / amplitudeFloor) * (H - T - B);
  const signals = chartSignals(raw, points, start, end);
  const linePoints = drawingPoints(points);
  // Preserve the exact marked observations when sampling a long price history.
  if (signals.size && linePoints !== points) {
    const drawn = new Set(linePoints.map((p) => p.date));
    for (const { point } of signals.values()) if (!drawn.has(point.date)) linePoints.push(point);
    linePoints.sort((a, b) => a.date.localeCompare(b.date));
  }
  const path = linePoints.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)},${y(p).toFixed(2)}`).join(' ');
  let svg =
    '<defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#11947e" stop-opacity=".14"/><stop offset="1" stop-color="#11947e" stop-opacity=".012"/></linearGradient></defs>';
  if (includesFix) {
    const edge = Math.min(W - R, x({ date: benchmark.last }));
    svg += `<rect class="fix-period" x="${L}" width="${edge - L}" y="${T}" height="${H - T - B}" fill="#dfa842" opacity=".11"/>`;
    if (edge < W - R)
      svg += `<line x1="${edge}" x2="${edge}" y1="${T}" y2="${H - B}" stroke="#b68737" stroke-dasharray="4 4"/>`;
  }
  for (let i = 0; i <= 4; i++) {
    const tick = min + ((max - min) * i) / 4,
      value = logPrice ? Math.exp(tick) : tick,
      Y = y({ value });
    svg += `<line x1="${L}" x2="${W - R}" y1="${Y}" y2="${Y}" stroke="#e3ebed"/><text x="${L - 6}" y="${Y + 4}" text-anchor="end" fill="#617782" font-size="11">${fmt(value, Math.abs(value) < 10 ? 2 : 0)}</text>`;
  }
  const dateTicks = Math.max(
    1,
    Math.min(7, Math.floor((W - L - R) / 90), points.length - 1),
  );
  for (let i = 0; i <= dateTicks; i++) {
    const stamp = first + ((last - first) * i) / dateTicks,
      X = L + ((W - L - R) * i) / dateTicks;
    const label = new Date(stamp).toISOString().slice(0, last - first < 370 * 86400000 ? 10 : 7);
    svg += `<text x="${X}" y="${H - 12}" text-anchor="${i === 0 ? 'start' : i === dateTicks ? 'end' : 'middle'}" fill="#617782" font-size="11">${label}</text>`;
  }
  if (showMax)
    svg += `<rect x="${x(dd.peak)}" width="${Math.max(0, x(dd.trough) - x(dd.peak))}" y="${T}" height="${H - T - B}" fill="var(--chart-decline)" opacity=".075"/>`;
  svg += `<path class="price-area" d="${path} L${x(points.at(-1))},${H - B} L${L},${H - B} Z" fill="url(#fill)"/>`;
  if (showAmplitudePlot) {
    const curve = drawingPoints(validAmplitudes)
        .map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)},${amplitudeY(p).toFixed(2)}`)
        .join(' '),
      cut = amplitudeY({ value: -0.1 });
    svg += `<defs><clipPath id="drawdown-depth-clip"><rect x="${L}" y="${cut}" width="${W - L - R}" height="${Math.max(0, H - B - cut)}"/></clipPath></defs><path class="drawdown-area" d="${curve} L${x(validAmplitudes.at(-1))},${T} L${x(validAmplitudes[0])},${T} Z"/><path class="drawdown-line" d="${curve}"/><path class="drawdown-deep-line" d="${curve}" clip-path="url(#drawdown-depth-clip)"/>`;
    for (let i = 0; i <= Math.round(amplitudeFloor / amplitudeStep); i++) {
      const value = -i * amplitudeStep,
        Y = amplitudeY({ value });
      svg += `<g class="drawdown-axis"><line x1="${W - R}" x2="${W - R + 5}" y1="${Y}" y2="${Y}"/><text x="${W - R + 10}" y="${Y + 4}">${value === 0 ? '0%' : pct(value)}</text></g>`;
    }
    svg += `<text class="drawdown-axis-title" x="${W - R + 4}" y="${T - 16}">回撤幅度</text>`;
  }
  svg += `<path class="price-line" d="${path}"/>`;
  if (ratios.length)
    svg += ratioOverlay(points, x, W - 48, T, H - B, ratios);
  // Keep all intervals on the plot. By default, annotate the largest moves first.
  const labels = [],
    candidates = [];
  function label(point, text, type, below, project = y, required = false) {
    const width = Array.from(text).reduce((n, c) => n + (/[一-龥]/.test(c) ? 13 : 7.5), 12);
    const cx = Math.max(L + width / 2, Math.min(W - R - width / 2, x(point)));
    const preferred = project(point) + (below ? 21 : -21);
    let cy;
    for (let attempt = 0; attempt < (required || allLabels ? 18 : 2); attempt++) {
      const offset = (below ? 1 : -1) * (attempt % 2 ? 1 : -1) * Math.ceil(attempt / 2) * 23;
      const candidate = preferred + offset;
      if (candidate < 12 || candidate > H - B + 10) continue;
      if (
        !labels.some((b) => Math.abs(b.x - cx) < (b.width + width) / 2 + 6 && Math.abs(b.y - candidate) < 23)
      ) {
        cy = candidate;
        break;
      }
    }
    if (cy === undefined) {
      if (!required && !allLabels) return '';
      cy = Math.max(12, Math.min(H - B + 10, preferred));
    }
    labels.push({ x: cx, y: cy, width });
    return `<g class="change-label ${type}-label"><text class="${required ? 'turning-label' : ''}" x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(text)}</text></g>`;
  }
  function interval(start, end, type, extra = '') {
    const radius = extra ? 4 : 3;
    return `<g class="${type}-mark ${extra}"><line class="interval-line" x1="${x(start)}" y1="${y(start)}" x2="${x(end)}" y2="${y(end)}"/><circle class="interval-point" cx="${x(start)}" cy="${y(start)}" r="${radius}"/><circle class="interval-point" cx="${x(end)}" cy="${y(end)}" r="${radius}"/></g>`;
  }
  let annotations = '';
  if (showAmplitudePlot)
    for (const p of drawdownTroughs(amplitudes)
      .sort((a, b) => a.value - b.value)
      .slice(0, 12))
      candidates.push({
        point: p,
        text: pct(p.value),
        type: 'drawdown',
        below: true,
        project: amplitudeY,
        size: -p.value,
      });
  if (showDecline && showStages)
    for (const s of ss) {
      svg += interval(s.peak, s.trough, 'decline');
      candidates.push({
        point: s.trough,
        text: `下跌 ${pct(s.drawdown)}`,
        type: 'decline',
        below: true,
        size: -s.drawdown,
      });
    }
  if (showRebound && showStages)
    for (const r of rs) {
      svg += interval(r.trough, r.peak, 'rebound');
      candidates.push({
        point: r.peak,
        text: r.nonpositiveBase ? '转正 · 不计百分比' : `反弹 +${pct(r.gain)}`,
        type: 'rebound',
        below: false,
        size: r.gain ?? 1,
      });
    }
  if (showMax) {
    svg += interval(dd.peak, dd.trough, 'decline', 'max-drawdown-mark');
    for (const [p, name] of [
      [dd.peak, '峰值'],
      [dd.trough, '谷值'],
    ]) {
      const text = name + ' ' + fmt(p.value) + ' · ' + p.date;
      annotations += label(p, text, 'decline', p === dd.trough, y, true);
    }
    if (!showStages) annotations += label(dd.trough, `最大回撤 ${pct(dd.drawdown)}`, 'decline', false);
  }
  const maxLabels = Math.floor((W - L - R) / 135);
  for (const c of candidates.sort((a, b) => b.size - a.size)) {
    if (!allLabels && labels.length >= maxLabels) break;
    if (!allLabels && labels.some((b) => Math.abs(b.x - x(c.point)) < 105)) continue;
    annotations += label(c.point, c.text, c.type, c.below, c.project);
  }
  svg +=
    annotations +
    signalDots(signals, x, y) +
    `<line id="crosshair" pointer-events="none" y1="${T}" y2="${H - B}" stroke="#708984" stroke-dasharray="3 4" visibility="hidden"/>`;
  $('#plot').innerHTML = svg;
  $('#plot').setAttribute(
    'aria-label',
    (showAmplitudePlot ? '历史走势、回撤幅度百分比与下跌反弹区间' : '历史走势与下跌反弹区间') +
      (ratios.length ? '、金银比（右轴）' : ''),
  );
  const records = [
    ...(showDecline
      ? ss.map((s) => ({
          ...s,
          type: 'decline',
          start: s.peak,
          end: s.trough,
          change: pct(s.drawdown),
          status: s.ongoing ? '区间末尚未确认反弹' : s.nonpositiveBase ? '负价后转正' : '已反弹分段',
        }))
      : []),
    ...(showRebound
      ? rs.map((r) => ({
          ...r,
          type: 'rebound',
          start: r.trough,
          end: r.peak,
          change: r.nonpositiveBase ? '不计%' : '+' + pct(r.gain),
          status: r.nonpositiveBase ? '谷底≤0，百分比不定义' : '谷底至后续高点',
        }))
      : []),
  ].sort((a, b) => a.start.date.localeCompare(b.start.date));
  renderAverages(ss, rs);
  $('#stage-count').textContent = `显示 ${records.length} / ${ss.length + rs.length} 段`;
  const list = $('#stage-list');
  list.innerHTML = records.length
    ? records.map((s, i) => `
      <button type="button" class="stage ${s.type}" data-index="${i}" aria-controls="plot" aria-pressed="false">
        <span class="stage-number">${String(i + 1).padStart(2, '0')}</span>
        <span class="stage-dates"><b>${s.type === 'decline' ? '↘ 下跌' : '↗ 反弹'} · ${s.start.date.slice(0, 4)} — ${s.end.date.slice(0, 4)}</b>
        <small>${s.start.date} → ${s.end.date}</small></span>
        <strong>${s.change}</strong>
        <span class="stage-duration">${s.days.toLocaleString()} 个交易日</span>
        <em>${s.status}</em>
      </button>`).join('')
    : '<p class="empty">当前展示项和阈值下，没有符合条件的阶段区间。</p>';
  list.onclick = event => {
    const card = event.target.closest('button.stage');
    if (card) locateStage(card, records[Number(card.dataset.index)], { x, y, top: T, bottom: H - B });
  };
  $('#visible-period').textContent =
    `${points[0].date} — ${points.at(-1).date} · ${points.length.toLocaleString()} 个${pointName(state.chartBasis)}`;
  $('#chart-source').textContent =
    `${sourceList(m)} · ${m.source?.symbol ?? asset.code} · ${asset.unit}${W > width ? ' · 横向滚动查看全图' : ''}`;
  const scope = summary(raw, 'all', state.chartBasis);
  const notes = [
    asset.note,
    periodNote(state.chartBasis),
    scope?.excludedOhlcCount
      ? `${basisName(state.chartBasis)}计算排除 ${scope.excludedOhlcCount} 日缺失/异常高低价，有效计算起点 ${scope.calculationStart ?? '暂无'}。`
      : '',
    hasGap(asset.id)
      ? `早期缺口：参考范围从 ${asset.reference_start} 起，当前来源仅从 ${m.first} 起；此处最大回撤仅代表已覆盖区间。`
      : '',
    m.source?.archive_sources?.length ? '早期区间补充自新浪历史归档；重叠日期优先保留主来源。' : '',
    `可用历史 ${m.first} — ${m.last}；不保证覆盖指数基日起全部回溯。`,
    state.preset === '2015' ? since2015(state.points, state.chartBasis).note : '',
    m.ohlc_warning_count
      ? `${m.ohlc_warning_count} 条源记录高低价关系异常；日内模式已排除，收盘模式保留原始close字段。`
      : '',
    m.status === 'stale' ? '数据尚未更新至近期，当前展示保留的已验证历史。' : '',
    points.some((p) => p.value <= 0) ? '包含零价或负价：跌幅可能超过100%，非正谷底不计算反弹百分比。' : '',
  ];
  $('#chart-quality').textContent = notes.filter(Boolean).join(' ');
  $('#plot').onpointermove = (e) => {
    const rect = $('#plot').getBoundingClientRect(),
      sx = ((e.clientX - rect.left) / rect.width) * W,
      hovered = signals.get(e.target.dataset.date),
      point = hovered?.point ?? points.reduce((a, b) => (Math.abs(x(a) - sx) < Math.abs(x(b) - sx) ? a : b)),
      line = $('#crosshair');
    line.setAttribute('x1', x(point));
    line.setAttribute('x2', x(point));
    line.setAttribute('visibility', 'visible');
    const tip = $('#tooltip'),
      wrap = $('.plot-wrap'),
      wrapRect = wrap.getBoundingClientRect(),
      amplitude = amplitudeByDate.get(point.date);
    tip.style.display = 'block';
    tip.style.left =
      wrap.scrollLeft + Math.max(0, Math.min(wrap.clientWidth - 215, e.clientX - wrapRect.left + 12)) + 'px';
    tip.style.top = '45px';
    tip.innerHTML = `${point.date}<br><b>${esc(asset.name)} ${fmt(point.value)}</b><br><small>${includesFix && point.date <= benchmark.last ? esc(benchmark.name) : trendName(state.chartBasis)} · ${esc(asset.unit)}</small>${showAmplitude ? `<br><span class="drawdown-tooltip">回撤幅度 ${pct(amplitude?.value)}</span>${Number.isFinite(amplitude?.value) ? `<br><small>基准峰点 ${amplitude.peak.date} · ${fmt(amplitude.peak.value)}</small>` : ''}` : ''}`;
    if (showRatio)
      tip.innerHTML += `<br><b style="color:#d6bcff">金银比 ${metalRatios.get(point.date)?.toFixed(2) ?? '暂无同日报价'}</b>`;
    const group = signals.get(point.date);
    if (group) {
      const lines = group.rows
        .slice(0, 4)
        .map(
          (r) =>
            `<div class="trade-tip">${r.side === 'buy' ? '买入' : '卖出'} ${r.units} 份 · ${r.date}<br>${esc(r.name)} (${esc(r.code)})</div>`,
        );
      if (group.rows.length > 4) lines.push(`另有 ${group.rows.length - 4} 笔，见下方明细`);
      tip.innerHTML += lines.join('');
      tip.style.top = Math.max(0, Math.min(45, wrap.clientHeight - tip.offsetHeight)) + 'px';
      if (e.clientX - wrapRect.left > wrap.clientWidth / 2)
        tip.style.left = wrap.scrollLeft + e.clientX - wrapRect.left - tip.offsetWidth - 12 + 'px';
    }
  };
  $('#plot').onpointerleave = () => {
    $('#tooltip').style.display = 'none';
    $('#crosshair')?.setAttribute('visibility', 'hidden');
  };
}
function bind() {
  setupFloatingHeader();
  $('#back-to-stage').onclick = () => {
    const card = $('.stage[aria-pressed="true"]');
    card?.focus({preventScroll: true});
    card?.scrollIntoView({block: 'center', behavior: scrollBehavior()});
  };
  $('#clear-selection').onclick = clearSelection;
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('#stage-selection').hidden) clearSelection();
  });
  for (const id of ['#longwin-buy', '#longwin-sell', '#longwin-scope']) $(id).onchange = changeSignals;
  let plotWidth = $('.plot-wrap').clientWidth;
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width === plotWidth) return;
    plotWidth = width;
    if (state.visible.length) renderChart();
  }).observe($('.plot-wrap'));
  const links = [...document.querySelectorAll('nav a')];
  function updateNav() {
    const bottom =
      window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const current = bottom
      ? '#method'
      : $('#chart-section').getBoundingClientRect().top <= 80
        ? '#chart-section'
        : '#overview';
    for (const link of links) {
      link.classList.toggle('active', link.hash === current);
      if (link.hash === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }
  window.addEventListener('scroll', updateNav, { passive: true });
  updateNav();
  const scroller = $('.table-scroll');
  const updateHint = () =>
    ($('.scroll-hint').hidden = scroller.scrollWidth <= scroller.clientWidth + scroller.scrollLeft + 1);
  const observer = new ResizeObserver(updateHint);
  observer.observe(scroller);
  observer.observe(scroller.querySelector('table'));
  scroller.addEventListener('scroll', updateHint, { passive: true });

  $('#table-range').onclick = (e) => {
    const range = e.target.dataset.range;
    if (!range) return;
    if (range === 'custom') {
      $('#table-date-controls').hidden = false;
      $('#table-custom-range').setAttribute('aria-expanded', 'true');
      $('#table-date-start').focus();
    } else tablePreset(range);
  };
  $('#table-date-form').onsubmit = (e) => {
    e.preventDefault();
    applyTableDates();
  };
  for (const id of ['#table-group', '#table-sort', '#table-alert'])
    $(id).onchange = () => {
      state.page = 1;
      renderTable();
    };
  $('#table-search').oninput = () => {
    state.page = 1;
    renderTable();
  };
  function turnPage(delta) {
    state.page += delta;
    renderTable();
    if ($('.table-top').getBoundingClientRect().top < 80) $('.table-top').scrollIntoView();
  }
  $('#previous-page').onclick = () => turnPage(-1);
  $('#next-page').onclick = () => turnPage(1);
  const drill = (target) => {
    const row = target.closest('tr[data-asset]');
    if (row) {
      selectAsset(
        row.dataset.asset,
        state.tableRange,
        state.tableBasis,
        state.tableRange === 'custom' ? { start: state.tableStart, end: state.tableEnd } : null,
      );
      $('#chart-section').scrollIntoView({ behavior: 'smooth' });
    }
  };
  $('#table-body').onclick = (e) => drill(e.target);
  $('#table-body').onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      drill(e.target);
    }
  };
  $('#table-basis').onchange = (e) => {
    state.tableBasis = e.target.value;
    state.page = 1;
    renderTable();
  };
  $('#use-close').onclick = () => {
    $('#chart-basis').value = 'close';
    $('#chart-basis').dispatchEvent(new Event('change'));
    $('#chart-basis').focus({ preventScroll: true });
  };
  $('#chart-basis').onchange = (e) => {
    state.chartBasis = e.target.value;
    if (state.preset === 'custom') renderChart();
    else setRange(state.preset);
  };
  $('#chart-asset').onchange = (e) => selectAsset(e.target.value);
  $('#chart-range').onclick = (e) => {
    if (e.target.dataset.range) setRange(e.target.dataset.range);
  };
  $('#apply-dates').onclick = () => {
    state.preset = 'custom';
    document.querySelectorAll('#chart-range button').forEach((b) => b.classList.remove('selected'));
    renderChart();
  };
  for (const id of [
    '#decline-toggle',
    '#rebound-toggle',
    '#drawdown-toggle',
    '#max-toggle',
    '#stage-toggle',
    '#all-labels',
    '#log-price',
    '#decline-threshold',
    '#recovery-threshold',
  ])
    $(id).onchange = renderChart;
  $('#ratio-toggle').onchange = toggleRatio;
  $('#export-table').onclick = () =>
    downloadCSV('观澜-回撤监控.csv', [
      [
        '标的',
        '代码',
        '市场',
        '时间维度',
        '价格口径',
        '最大回撤',
        '最大回撤峰值日期',
        '最大回撤峰值',
        '最大回撤谷值日期',
        '最大回撤谷值',
        '所用交易日',
        '目标基准最高点',
        '目标基准日期',
        '跌70%目标点位',
        '距70%仍需下跌',
        '70%预警',
        '跌80%目标点位',
        '距80%仍需下跌',
        '80%预警',
        '最新快照日期',
        '最新点位',
        '单位',
        '源历史起点',
        '源历史末日',
        '计算起点',
        '来源',
        '数据状态',
        '周期说明',
      ],
      ...state.rows.map((a) => {
        const m = meta(a.id),
          s = getSummary(a.id),
          latest = tableLatest(a.id, s),
          d = s?.mdd,
          t70 = s?.targets?.['70'],
          t80 = s?.targets?.['80'];
        return [
          a.name,
          a.code,
          a.group,
          tableRangeLabel(),
          basisName(state.tableBasis),
          pct(d?.drawdown),
          d?.peak.date,
          d?.peak.value,
          d?.trough.date,
          d?.trough.value,
          d?.days,
          s?.peak?.value,
          s?.peak?.date,
          t70?.level,
          pct(t70?.remainingDrop),
          alertNames[t70?.status ?? 'unavailable'],
          t80?.level,
          pct(t80?.remainingDrop),
          alertNames[t80?.status ?? 'unavailable'],
          latest?.date,
          latest?.value,
          a.unit,
          m.first,
          m.last,
          s?.calculationStart,
          sourceList(m),
          statusName[m.status],
          [periodNote(state.tableBasis), benchmarkFor(m) ? a.note : ''].filter(Boolean).join(' '),
        ];
      }),
    ]);
  $('#export-chart').onclick = () => {
    if (!state.visible.length) return;
    const a = assetById(state.asset),
      m = meta(a.id),
      periodic = isPeriodic(state.chartBasis);
    const benchmark = benchmarkFor(m);
    const includesFix = benchmark && state.visible[0].date <= benchmark.last;
    const rows = periodic
      ? [
          ['日期', basisName(state.chartBasis) + (includesFix ? '（含定盘价）' : ''), '单位', '来源', '源代码', '口径说明'],
          ...state.visible.map((p) => [
            p.date,
            p.value,
            a.unit,
            sourceName[sourceForDate(m, p.date)?.provider],
            sourceForDate(m, p.date)?.symbol,
            includesFix && p.date <= benchmark.last ? benchmark.name : periodNote(state.chartBasis),
          ]),
        ]
      : [
          ['日期', includesFix ? '收盘或定盘价' : '收盘', '开盘', '最高', '最低', '单位', '来源', '源代码'],
          ...state.visible.map((p) => [
            p.date,
            p.value,
            p.open,
            p.high,
            p.low,
            a.unit,
            sourceName[sourceForDate(m, p.date)?.provider],
            sourceForDate(m, p.date)?.symbol,
          ]),
        ];
    if ($('#drawdown-toggle').checked) {
      const amplitudes = new Map(drawdownSeries(state.visible, state.chartBasis).map((p) => [p.date, p]));
      rows[0].push('回撤幅度', '基准峰点日期', '基准峰点', '回撤口径');
      state.visible.forEach((p, i) => {
        const d = amplitudes.get(p.date);
        rows[i + 1].push(
          Number.isFinite(d?.value) ? pct(d.value) : '',
          d?.peak?.date ?? '',
          d?.peak?.value ?? '',
          basisName(state.chartBasis),
        );
      });
    }
    downloadCSV(`${a.name}-${periodic ? basisName(state.chartBasis) : '历史日线'}.csv`, rows);
  };
}
async function boot() {
  try {
    [state.catalog, state.manifest] = await Promise.all([loadCatalog(), loadManifest()]);
    const groups = [...new Set(state.catalog.map((a) => a.group))];
    $('#table-group').innerHTML =
      '<option value="all">全部市场</option>' + groups.map((g) => `<option>${esc(g)}</option>`).join('');
    $('#chart-asset').innerHTML = groups
      .map(
        (g) =>
          `<optgroup label="${esc(g)}">${state.catalog
            .filter((a) => a.group === g)
            .map(
              (a) =>
                `<option value="${a.id}">${esc(a.name)} · ${a.code}${hasHistory(a.id) ? (hasGap(a.id) ? '（早期未齐）' : '') : '（待补齐）'}</option>`,
            )
            .join('')}</optgroup>`,
      )
      .join('');

    const days = Object.values(state.manifest.assets)
      .filter((m) => m.count)
      .map((m) => m.last)
      .sort();
    const latest = days.at(-1),
      onLatest = days.filter((d) => d === latest).length;
    const lagging = state.catalog.filter((a) => hasHistory(a.id) && meta(a.id).last !== latest);
    const note =
      lagging.length <= 2
        ? lagging.map((a) => a.name + ' 截至 ' + meta(a.id).last).join('，')
        : '其余标的日期见明细';
    $('#coverage-notice').textContent = `${onLatest} 个标的截至 ${latest}${note ? '  ·  ' + note : ''}`;
    $('#updated-at').textContent =
      '更新于 ' +
      new Date(state.manifest.generated_at)
        .toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false })
        .slice(0, 16) +
      ' 北京时间';
    $('#table-date-start').value = '2015-01-01';
    $('#table-date-end').value = latest;
    $('#table-date-start').max = latest;
    $('#table-date-end').max = latest;
    const params = new URLSearchParams(location.search);
    const asset = params.get('asset'),
      basis = params.get('basis');
    if (assetById(asset) && hasHistory(asset)) state.asset = asset;
    $('#log-price').checked = params.get('scale') === 'log';
    if (PRICE_BASES.includes(basis)) {
      state.chartBasis = state.tableBasis = basis;
      $('#table-basis').value = basis;
    }
    bind();
    renderTable();
    renderAudit();
    await selectAsset(state.asset);
    if (asset === state.asset && location.hash === '#chart-section') $('#chart-section').scrollIntoView();
  } catch (error) {
    $('#coverage-notice').textContent = '无法读取数据目录：' + error.message;
    clearPlot('请先运行历史数据同步脚本，确认 data/manifest.json 存在。', '数据尚未就绪');
  }
}
boot();
