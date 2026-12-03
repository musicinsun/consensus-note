(() => {
  'use strict';

  const get = (id) => document.getElementById(id);
  const svgNS = 'http://www.w3.org/2000/svg';
  const reportUrl = (receipt) => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${receipt}`;
  const latestDataUrl = 'https://raw.githubusercontent.com/musicinsun/consensus-note/main/paradise-data.js';
  const numbers = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
  const fixed = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const isNumber = (value) => Number.isFinite(value);
  const monthLabel = (month) => `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
  const lastYear = (month) => `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
  const color = (name) => `var(--${name})`;
  const regions = [
    { key: 'seoul', label: '서울', color: color('s-price') },
    { key: 'busan', label: '부산', color: color('s-spread') },
    { key: 'incheon', label: '인천', color: color('s-spread2') },
    { key: 'jeju', label: '제주', color: color('accent'), dash: '5 3' },
  ];
  const drop = { key: 'drop', label: '드롭액', unit: '억원', color: color('drop'), value: (r) => r.drop };
  const hold = { key: 'hold', label: '홀드율', unit: '%', color: color('hold-rate'), value: (r) => r.hold };
  const national = { key: 'inbound', label: '전국 방한 외래관광객', unit: '명', color: color('inbound'), value: (r) => r.inbound };
  const formatValue = (value, unit) => isNumber(value)
    ? `${unit === '%' || unit === '억원' ? fixed.format(value) : numbers.format(value)}${unit === '%' ? '%' : ` ${unit}`}` : '미집계';
  let payload = window.PARADISE;
  let windowMonths = 36;
  let drawnWidth = 0;
  let selectedRows = [];

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function svgNode(tag, attrs, text) {
    const el = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function timeSeries(data) {
    const rows = new Map();
    function entry(month) {
      if (!rows.has(month)) rows.set(month, { month });
      return rows.get(month);
    }
    for (const [month, tableDrop, tableRevenue, receipt] of data.casino) {
      Object.assign(entry(month), { drop: tableDrop / 100, revenue: tableRevenue / 100, hold: tableRevenue / tableDrop * 100, receipt });
    }
    for (const [month, count] of data.inbound) entry(month).inbound = count;
    for (const { key } of regions) {
      for (const [month, count] of data.regions[key] || []) entry(month)[key] = count;
    }
    const dates = [...rows.keys()].sort();
    const [year, month] = dates[0].split('-').map(Number);
    for (let date = new Date(Date.UTC(year, month - 1, 1)); date.toISOString().slice(0, 7) <= dates.at(-1); date.setUTCMonth(date.getUTCMonth() + 1)) {
      entry(date.toISOString().slice(0, 7));
    }
    return [...rows.values()].sort((a, b) => a.month.localeCompare(b.month));
  }

  function bounds(values, divisions) {
    const max = Math.max(...values, 1);
    const targetStep = max / divisions;
    const magnitude = 10 ** Math.floor(Math.log10(targetStep));
    const step = [1, 2, 2.5, 5, 10].find((number) => number * magnitude >= targetStep) * magnitude;
    return step * divisions;
  }

  function plot(container, title, rows, series) {
    container.replaceChildren();
    if (!rows.some((row) => series.some((line) => isNumber(line.value(row))))) {
      container.append(node('p', '확인된 월별 데이터가 없습니다.', 'paradise-empty'));
      return;
    }
    const dual = series.some((line) => line.axis === 'right');
    const width = Math.max(container.clientWidth, 240);
    const height = width < 430 ? 215 : 254;
    const pad = { left: dual || series[0].unit !== '%' ? 47 : 36, right: dual ? 50 : 13, top: 17, bottom: 25 };
    const plotBottom = height - pad.bottom;
    const plotRight = width - pad.right;
    const divisions = 4;
    const seriesFor = (axis) => series.filter((line) => (line.axis || 'left') === axis);
    const maximum = {};
    for (const axis of dual ? ['left', 'right'] : ['left']) {
      maximum[axis] = bounds(seriesFor(axis).flatMap((line) => rows.map(line.value).filter(isNumber)), divisions);
    }
    const x = (index) => pad.left + index * (plotRight - pad.left) / Math.max(rows.length - 1, 1);
    const y = (value, axis = 'left') => plotBottom - value * (plotBottom - pad.top) / maximum[axis];
    const axisLabel = (value, line) => line.unit === '%' ? `${numbers.format(value)}%`
      : line.unit === '명' && maximum[line.axis || 'left'] >= 10000 ? `${numbers.format(value / 10000)}만` : numbers.format(value);

    const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, class: 'plot', role: 'img', tabindex: '0',
      'aria-label': `${title}. 좌우 방향키로 월별 수치를 탐색할 수 있습니다.` });
    for (let i = 0; i <= divisions; i++) {
      const value = maximum.left * i / divisions;
      const yy = y(value);
      svg.append(svgNode('line', { x1: pad.left, x2: plotRight, y1: yy, y2: yy }));
      svg.append(svgNode('text', { x: pad.left - 7, y: yy + 4, 'text-anchor': 'end' }, axisLabel(value, seriesFor('left')[0])));
      if (dual) {
        svg.append(svgNode('text', { x: plotRight + 7, y: yy + 4 }, axisLabel(maximum.right * i / divisions, seriesFor('right')[0])));
      }
    }

    const ticks = Math.min(width < 430 ? 4 : 7, rows.length);
    for (let i = 0; i < ticks; i++) {
      const index = Math.round(i * (rows.length - 1) / Math.max(ticks - 1, 1));
      const label = rows[index].month.slice(width < 430 ? 2 : 0).replace('-', '.');
      svg.append(svgNode('text', { x: x(index), y: height - 6, 'text-anchor': 'middle' }, label));
    }

    for (const line of series) {
      let previous = false;
      const path = rows.map((row, index) => {
        const value = line.value(row);
        const command = previous ? 'L' : 'M';
        previous = isNumber(value);
        return previous ? `${command}${x(index).toFixed(2)},${y(value, line.axis).toFixed(2)}` : '';
      }).join('');
      svg.append(svgNode('path', { d: path, stroke: line.color, ...(line.dash && { 'stroke-dasharray': line.dash }) }));
      for (const [index, row] of rows.entries()) {
        const value = line.value(row);
        if (isNumber(value) && !isNumber(line.value(rows[index - 1] || {})) && !isNumber(line.value(rows[index + 1] || {}))) {
          svg.append(svgNode('circle', { cx: x(index), cy: y(value, line.axis), r: 3.4, fill: line.color }));
        }
      }
    }

    const focus = svgNode('g', { 'aria-hidden': 'true' });
    svg.append(focus);
    const readout = node('div', undefined, 'paradise-readout');
    readout.setAttribute('aria-live', 'polite');
    const latestCommon = dual ? rows.findLastIndex((row) => series.every((line) => isNumber(line.value(row)))) : -1;
    let activeIndex = latestCommon >= 0 ? latestCommon : rows.findLastIndex((row) => series.some((line) => isNumber(line.value(row))));
    function select(index) {
      activeIndex = Math.max(0, Math.min(rows.length - 1, index));
      const selected = rows[activeIndex];
      const xx = x(activeIndex);
      focus.replaceChildren(svgNode('line', { x1: xx, x2: xx, y1: pad.top, y2: plotBottom, class: 'crosshair' }));
      readout.replaceChildren(node('strong', monthLabel(selected.month)));
      for (const line of series) {
        const value = line.value(selected);
        const label = line.shortLabel || line.label;
        readout.append(document.createTextNode(`  ·  ${label} ${formatValue(value, line.unit)}`));
        if (isNumber(value)) focus.append(svgNode('circle', { cx: xx, cy: y(value, line.axis), r: 4.5, fill: line.color }));
      }
    }
    function point(event) {
      const rectangle = svg.getBoundingClientRect();
      const px = (event.clientX - rectangle.left) * width / rectangle.width;
      const index = Math.round((px - pad.left) / (plotRight - pad.left) * (rows.length - 1));
      if (index !== activeIndex) select(index);
    }
    svg.addEventListener('pointermove', (event) => { if (event.pointerType !== 'touch') point(event); });
    svg.addEventListener('click', point);
    svg.addEventListener('keydown', (event) => {
      const indices = { ArrowLeft: activeIndex - 1, ArrowRight: activeIndex + 1, Home: 0, End: rows.length - 1 };
      if (!Object.hasOwn(indices, event.key)) return;
      event.preventDefault();
      select(indices[event.key]);
    });
    container.append(svg);
    if (series.length > 1) {
      const legend = node('div', undefined, 'legend');
      for (const line of series) {
        const item = node('span');
        const swatch = node('span', undefined, 'swatch');
        swatch.style.background = line.color;
        item.append(swatch, document.createTextNode(line.axis === 'right' ? `${line.label} (오른쪽 ${line.unit})`
          : dual ? `${line.label} (왼쪽 ${line.unit})` : line.label));
        legend.append(item);
      }
      container.append(legend);
    }
    container.append(readout);
    select(activeIndex);
  }

  function kpis(all) {
    const panel = get('paradise-kpis');
    panel.replaceChildren();
    for (const series of [drop, hold, national]) {
      const latest = all.findLast((row) => isNumber(series.value(row)));
      if (!latest) continue;
      const card = node('div', undefined, 'paradise-kpi');
      card.style.setProperty('--series-color', series.color);
      const yearAgo = all.find((row) => row.month === lastYear(latest.month));
      const value = series.value(latest);
      const prior = yearAgo && series.value(yearAgo);
      const change = isNumber(prior) && prior !== 0 ? (series === hold ? value - prior : 100 * (value / prior - 1)) : null;
      const changeText = isNumber(change) ? ` · YoY ${change >= 0 ? '+' : ''}${fixed.format(change)}${series === hold ? '%p' : '%'}` : '';
      card.append(node('div', series.label, 'metric-label'), node('strong', formatValue(value, series.unit), 'metric-value'),
        node('div', `${monthLabel(latest.month)}${changeText}`, 'metric-detail'));
      panel.append(card);
    }
  }

  const columns = [
    ['기준월', 'month'], ['테이블 드롭액 (억원)', 'drop'], ['테이블 매출 (억원)', 'revenue'],
    ['홀드율 (%)', 'hold'], ['전국 입국 (명)', 'inbound'],
    ...regions.map(({ key, label }) => [`${label} 외국인 방문 (연인원)`, key]), ['공시 원문', 'receipt'],
  ];

  function table(rows) {
    const table = node('table');
    const header = table.createTHead().insertRow();
    for (const [label] of columns) header.append(node('th', label));
    const body = table.createTBody();
    for (const row of rows.slice().reverse()) {
      const tr = body.insertRow();
      const month = node('th', row.month);
      month.scope = 'row';
      tr.append(month);
      for (const [, key] of columns.slice(1)) {
        const value = row[key];
        const cell = tr.insertCell();
        if (key === 'receipt' && /^\d{14}$/.test(value)) {
          const link = node('a', 'DART');
          link.href = reportUrl(value);
          link.setAttribute('aria-label', `${monthLabel(row.month)} DART 공시`);
          cell.append(link);
        } else if (isNumber(value)) cell.textContent = ['drop', 'revenue', 'hold'].includes(key) ? fixed.format(value) : numbers.format(value);
        else cell.textContent = '—';
      }
    }
    get('paradise-table').replaceChildren(table);
  }

  function pearson(pairs) {
    const n = pairs.length;
    if (n < 2) return null;
    const [sumX, sumY] = pairs.reduce(([sx, sy], [x, y]) => [sx + x, sy + y], [0, 0]);
    let product = 0;
    let squaresX = 0;
    let squaresY = 0;
    for (const [x, y] of pairs) {
      const dx = x - sumX / n;
      const dy = y - sumY / n;
      product += dx * dy;
      squaresX += dx ** 2;
      squaresY += dy ** 2;
    }
    const denominator = Math.sqrt(squaresX * squaresY);
    return denominator > 0 ? Math.max(-1, Math.min(1, product / denominator)) : null;
  }

  function correlations(rows, all) {
    const body = get('correlation-results');
    const byMonth = new Map(all.map((row) => [row.month, row]));
    const comparisons = [
      { key: national.key, label: '전국 방한 외래관광객' },
      ...regions.map(({ key, label }) => ({ key, label: `${label} 외국인 방문` })),
    ];
    const period = get('correlation-period');
    const label = `${monthLabel(rows[0].month)}~${monthLabel(rows.at(-1).month)} 선택`;
    if (period.textContent !== label) period.textContent = label;
    body.replaceChildren();
    for (const comparison of comparisons) {
      const levels = [];
      const changes = [];
      for (const row of rows) {
        const visitors = row[comparison.key];
        if (!isNumber(row.drop) || !isNumber(visitors)) continue;
        levels.push([row.drop, visitors]);
        const prior = byMonth.get(lastYear(row.month));
        if (prior?.drop > 0 && prior[comparison.key] > 0) {
          changes.push([row.drop / prior.drop - 1, visitors / prior[comparison.key] - 1]);
        }
      }
      const tr = body.insertRow();
      const heading = node('th', comparison.label);
      heading.scope = 'row';
      tr.append(heading);
      for (const pairs of [levels, changes]) {
        const coefficient = pearson(pairs);
        const value = coefficient === null ? node('span', '계산 불가', 'unavailable') : node('strong', signed.format(coefficient));
        tr.insertCell().append(value, node('span', `${numbers.format(pairs.length)}개월`, 'sample-size'));
      }
    }
  }

  function csv() {
    const data = selectedRows.map((row) => columns.map(([, key]) => {
      if (key === 'receipt') return /^\d{14}$/.test(row[key]) ? reportUrl(row[key]) : '';
      if (key === 'hold') return isNumber(row.hold) ? row.hold.toFixed(4) : '';
      return row[key] ?? '';
    }));
    const contents = [columns.map(([label]) => label), ...data].map((line) => line.join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', contents], { type: 'text/csv;charset=utf-8' }));
    const link = node('a');
    link.href = url;
    link.download = `paradise-${selectedRows[0].month}-${selectedRows.at(-1).month}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function draw({ plotsOnly = false } = {}) {
    if (!payload || !payload.casino?.length || !payload.inbound?.length || !payload.regions) {
      get('paradise-status').textContent = '데이터를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.';
      get('correlation-results').rows[0].cells[0].textContent = '데이터를 불러오지 못했습니다.';
      return;
    }
    const all = timeSeries(payload);
    const rows = windowMonths ? all.slice(-windowMonths) : all;
    const plotInfo = [
      ['drop', '테이블 드롭액', '억원', [drop]], ['hold', '테이블 홀드율', '테이블 매출 ÷ 드롭액', [hold]],
      ['national', '전국 방한 외래관광객', '입국 인원', [national]],
      ['region', '카지노 소재 지역 외국인 방문', '월별 방문 연인원', regions.map((region) => ({ ...region, unit: '명', value: (r) => r[region.key] }))],
      ['comparison', '전국 인바운드와 파라다이스 드롭액', '같은 기준월로 비교', [drop, { ...national, axis: 'right', shortLabel: '전국 입국', dash: '5 3' }]],
    ];
    for (const [id, title, unit, series] of plotInfo) {
      const latest = all.findLast((row) => series.every((line) => isNumber(line.value(row))));
      const regionLatest = series.map((line) => all.findLast((row) => isNumber(line.value(row)))?.month).filter(Boolean).sort();
      const basis = id === 'region' ? regionLatest.at(-1) : latest?.month;
      get(`${id}-date`).textContent = basis ? `${unit} · ${monthLabel(basis)}까지${id === 'comparison' ? ' 두 지표 모두 확인' : ''}` :
        id === 'region' ? '한국관광공사 지역 데이터 연결 대기' : unit;
      plot(get(`${id}-chart`), title, rows, series);
    }
    if (plotsOnly) return;
    selectedRows = rows;
    get('paradise-status').textContent = `${monthLabel(rows[0].month)}~${monthLabel(rows.at(-1).month)} 조회 중. 자료별 발표 시차로 최근 기준월이 다를 수 있습니다.`;
    get('paradise-csv').disabled = false;
    kpis(all);
    table(rows);
    correlations(rows, all);
  }

  document.querySelectorAll('.paradise-ranges button').forEach((button) => button.addEventListener('click', () => {
    document.querySelectorAll('.paradise-ranges button').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    windowMonths = Number(button.dataset.months);
    draw();
  }));
  get('paradise-csv').addEventListener('click', csv);
  const wrap = document.querySelector('main.paradise');
  drawnWidth = wrap.clientWidth;
  if ('ResizeObserver' in window) new ResizeObserver(() => {
    if (wrap.clientWidth === drawnWidth) return;
    drawnWidth = wrap.clientWidth;
    draw({ plotsOnly: true });
  }).observe(wrap);
  draw();

  // Actions data commits are readable even when the static Pages bundle has not rebuilt yet.
  if (location.hostname === 'musicinsun.github.io') {
    fetch(latestDataUrl, { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) return;
      const value = (await response.text()).match(/^window\.PARADISE = ([\s\S]+);\s*$/);
      if (!value) return;
      const incoming = JSON.parse(value[1]);
      if (incoming.casino?.length >= (payload?.casino?.length ?? 1) && incoming.inbound?.length >= (payload?.inbound?.length ?? 1) &&
          regions.every(({ key }) => Array.isArray(incoming.regions?.[key]) && incoming.regions[key].length >= (payload?.regions?.[key]?.length ?? 0))) {
        payload = incoming;
        draw();
      }
    }).catch(() => {});
  }
})();
