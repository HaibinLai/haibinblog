type Kind = 'A' | 'B' | 'C';
type Product = { i: number; j: number; k: number; a: string; b: string; c: string };
type CacheEntry = { dirty: boolean };

const el = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing matrix I/O lab element: ${id}`);
  return node as T;
};
const html = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const kind = (key: string): Kind => key[0] as Kind;
const sub = (key: string) => `${key[0]}<sub>${key.slice(1)}</sub>`;
const requestedMode = new URLSearchParams(location.search).get('mode');
const mode = requestedMode === 'hierarchy' || requestedMode === 'curve' ? requestedMode : 'game';
el(mode).hidden = false;

if (window.parent !== window) {
  const reportHeight = () => window.parent.postMessage({ type: 'matrix-io-height', height: Math.ceil(document.querySelector('.lab')!.getBoundingClientRect().height) + 3 }, location.origin);
  new ResizeObserver(reportHeight).observe(document.querySelector('.lab')!);
  window.addEventListener('load', reportHeight);
}

if (mode === 'game') initGame();
if (mode === 'hierarchy') initHierarchy();
if (mode === 'curve') initCurve();

function initGame() {
  const a: Record<string, number> = { A00: 1, A01: 2, A10: 3, A11: 4 };
  const b: Record<string, number> = { B00: 2, B01: 1, B10: 1, B11: 3 };
  const cKeys = ['C00', 'C01', 'C10', 'C11'];
  const sourceKeys = [...Object.keys(a), ...Object.keys(b), ...cKeys];
  const products: Product[] = [];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
    products.push({ i, j, k, a: `A${i}${k}`, b: `B${k}${j}`, c: `C${i}${j}` });
  }
  const mInput = el<HTMLInputElement>('game-m');
  let slots: (string | null)[] = [];
  let dirty = new Set<string>();
  let slowC = new Set<string>();
  let cValues: Record<string, number> = {};
  let used = new Set<number>();
  let reads = 0;
  let writes = 0;
  let message = '';

  function reset() {
    slots = Array(Number(mInput.value)).fill(null);
    dirty = new Set(); slowC = new Set(); used = new Set();
    cValues = Object.fromEntries(cKeys.map((key) => [key, 0]));
    reads = 0; writes = 0;
    message = '试着装入 A₀₀、B₀₀ 和 C₀₀：三个方块就位后会自动计算。';
    render();
  }

  const hasRemainingUse = (key: string) => products.some((p, index) =>
    !used.has(index) && (p.a === key || p.b === key || p.c === key));

  function settle() {
    const calculated: string[] = [];
    for (const [index, p] of products.entries()) {
      if (used.has(index) || ![p.a, p.b, p.c].every((key) => slots.includes(key))) continue;
      cValues[p.c] += a[p.a] * b[p.b];
      used.add(index); dirty.add(p.c);
      calculated.push(`${p.a}×${p.b}→${p.c}`);
    }
    const returned: string[] = [];
    for (const [index, key] of slots.entries()) {
      if (!key || hasRemainingUse(key)) continue;
      if (kind(key) === 'C' && dirty.has(key)) {
        writes++; slowC.add(key); dirty.delete(key);
        returned.push(`${key}（写回 +1）`);
      } else returned.push(key);
      slots[index] = null;
    }
    if (calculated.length) message += ` 自动计算 ${calculated.join('、')}（乘法 I/O +0）。`;
    if (returned.length) message += ` 已无后续用途，自动归还 ${returned.join('、')}。`;
  }

  function load(key: string, slotIndex: number) {
    if (slots.includes(key)) { message = `${key} 已经在快存储中。`; render(); return; }
    if (slots[slotIndex] !== null) { message = '请先移出这个槽位的方块。'; render(); return; }
    if (!hasRemainingUse(key)) { message = `${key} 已经不再需要。`; render(); return; }
    if (kind(key) === 'C') {
      if (slowC.has(key)) { reads++; message = `从慢存储重新读取 ${key}，I/O +1。`; }
      else { message = `在快存储创建 ${key}=0，尚无慢存储读取。`; }
    } else {
      reads++; message = `从慢存储读取 ${key}，I/O +1。`;
    }
    slots[slotIndex] = key;
    settle();
    render();
  }

  function evict(slotIndex: number) {
    const key = slots[slotIndex];
    if (!key) return;
    if (kind(key) === 'C' && dirty.has(key)) {
      writes++; slowC.add(key); dirty.delete(key);
      message = `将 ${key}=${cValues[key]} 写回慢存储，I/O +1。`;
    } else message = `移出 ${key}，无数据写回。`;
    slots[slotIndex] = null;
    render();
  }

  function tile(key: string, fromCache = false) {
    const value = kind(key) === 'A' ? a[key] : kind(key) === 'B' ? b[key] : cValues[key];
    const extra = kind(key) === 'C'
      ? dirty.has(key) ? '待写回' : slowC.has(key) ? '慢存储有副本' : '首次创建免费'
      : `${value}`;
    const node = document.createElement('button');
    node.type = 'button'; node.className = 'tile';
    node.dataset.kind = kind(key); node.dataset.key = key;
    node.innerHTML = `<strong>${sub(key)}</strong><small>${html(extra)}</small>`;
    const unavailable = !fromCache && (slots.includes(key) || !hasRemainingUse(key));
    node.disabled = unavailable;
    node.setAttribute('aria-label', fromCache ? `移出快存储中的 ${key}` : unavailable
      ? `${key}${slots.includes(key) ? ' 已在快存储中' : ' 已完成全部计算'}` : `装入 ${key}，值 ${value}`);
    let pointerStart: { x: number; y: number; id: number } | null = null;
    let ghost: HTMLElement | null = null;
    let suppressClick = false;
    const clearDropTargets = () => document.querySelectorAll('.slot.over, .evict.over').forEach((target) => target.classList.remove('over'));
    node.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
      node.setPointerCapture(event.pointerId);
    });
    node.addEventListener('pointermove', (event) => {
      if (!pointerStart || event.pointerId !== pointerStart.id) return;
      if (!ghost && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) < 7) return;
      if (!ghost) {
        ghost = node.cloneNode(true) as HTMLElement;
        ghost.classList.add('drag-ghost');
        ghost.removeAttribute('id');
        document.body.append(ghost);
        node.classList.add('dragging');
      }
      ghost.style.left = `${event.clientX}px`;
      ghost.style.top = `${event.clientY}px`;
      clearDropTargets();
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.slot, .evict');
      target?.classList.add('over');
    });
    node.addEventListener('pointerup', (event) => {
      if (!pointerStart || event.pointerId !== pointerStart.id) return;
      const wasDragging = Boolean(ghost);
      const target = wasDragging ? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.slot, .evict') : null;
      ghost?.remove(); ghost = null; node.classList.remove('dragging'); clearDropTargets(); pointerStart = null;
      if (!wasDragging) return;
      suppressClick = true;
      if (target?.classList.contains('evict') && fromCache) {
        const index = slots.indexOf(key); if (index >= 0) evict(index);
      } else if (target?.classList.contains('slot')) {
        const index = Number(target.dataset.index);
        if (fromCache) {
          const old = slots.indexOf(key);
          if (old >= 0 && slots[index] === null) { slots[old] = null; slots[index] = key; message = `把 ${key} 移到槽位 ${index + 1}；无 I/O。`; render(); }
        } else load(key, index);
      }
    });
    node.addEventListener('pointercancel', () => {
      ghost?.remove(); ghost = null; node.classList.remove('dragging'); clearDropTargets(); pointerStart = null;
    });
    node.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; }
      if (fromCache) { const index = slots.indexOf(key); if (index >= 0) evict(index); }
      else {
        const index = slots.indexOf(null);
        if (index < 0) { message = '快存储满了：先移出一个方块。'; render(); }
        else load(key, index);
      }
    });
    return node;
  }

  function render() {
    el('game-m-label').textContent = `${slots.length} words`;
    const source = el('game-source'); source.replaceChildren();
    for (const k of ['A', 'B', 'C'] as Kind[]) {
      const group = document.createElement('div');
      group.innerHTML = `<p class="matrix-label">${k}${k === 'C' ? ' · 部分和' : ' · 输入'}</p>`;
      const tiles = document.createElement('div'); tiles.className = 'tiles';
      for (const key of sourceKeys.filter((item) => kind(item) === k)) tiles.append(tile(key));
      group.append(tiles); source.append(group);
    }
    const slotRoot = el('game-slots'); slotRoot.replaceChildren();
    slots.forEach((key, index) => {
      const box = document.createElement('div'); box.className = 'slot'; box.tabIndex = 0; box.dataset.index = String(index);
      box.innerHTML = `<span class="slot-no">槽位 ${index + 1}</span>`;
      if (key) {
        box.append(tile(key, true));
        const action = document.createElement('button'); action.type = 'button'; action.className = 'slot-action'; action.textContent = '移出';
        action.addEventListener('click', () => evict(index)); box.append(action);
      } else {
        const empty = document.createElement('span'); empty.className = 'muted'; empty.textContent = '空'; box.append(empty);
      }
      box.addEventListener('dragover', (event) => { event.preventDefault(); box.classList.add('over'); });
      box.addEventListener('dragleave', () => box.classList.remove('over'));
      box.addEventListener('drop', (event) => {
        event.preventDefault(); box.classList.remove('over');
        const payload = event.dataTransfer?.getData('text/plain') || '';
        if (payload.startsWith('source:')) load(payload.slice(7), index);
        if (payload.startsWith('cache:')) {
          const moving = payload.slice(6), old = slots.indexOf(moving);
          if (old >= 0 && slots[index] === null) { slots[old] = null; slots[index] = moving; message = `把 ${moving} 移到槽位 ${index + 1}；无 I/O。`; render(); }
        }
      });
      slotRoot.append(box);
    });
    const productRoot = el('game-products'); productRoot.replaceChildren();
    products.forEach((p, index) => {
      const item = document.createElement('div');
      item.className = `product${used.has(index) ? ' done' : ''}`;
      item.innerHTML = `${sub(p.a)} × ${sub(p.b)} → ${sub(p.c)}${used.has(index) ? ' ✓' : ' · 等待数据'}`;
      productRoot.append(item);
    });
    el('game-status').textContent = message;
    el('game-progress').textContent = `${used.size} / 8 项已算`;
    const done = used.size === 8 && cKeys.every((key) => slowC.has(key) && !dirty.has(key));
    el('game-metrics').innerHTML = [
      ['读取', reads], ['写回', writes], ['总 I/O', reads + writes], ['完成', `${used.size}/8`],
    ].map(([label, value]) => `<div class="metric"><strong>${value}</strong><span>${label}</span></div>`).join('');
    if (done) el('game-status').textContent = `完成！C=[[${cValues.C00}, ${cValues.C01}], [${cValues.C10}, ${cValues.C11}]]，总 I/O=${reads + writes} words。${reads + writes === 12 ? '你达到了本实验的输入输出端点下界。' : ''}`;
  }

  const evictZone = el('game-evict');
  evictZone.addEventListener('dragover', (event) => { event.preventDefault(); evictZone.classList.add('over'); });
  evictZone.addEventListener('dragleave', () => evictZone.classList.remove('over'));
  evictZone.addEventListener('drop', (event) => {
    event.preventDefault(); evictZone.classList.remove('over');
    const payload = event.dataTransfer?.getData('text/plain') || '';
    if (payload.startsWith('cache:')) { const index = slots.indexOf(payload.slice(6)); if (index >= 0) evict(index); }
  });
  mInput.addEventListener('input', reset);
  el('game-reset').addEventListener('click', reset);
  reset();
}

function initHierarchy() {
  const n = 16;
  const blockSize = 4;
  const totalSteps = n ** 3;
  const a = (i: number, k: number) => 1 + ((i * 3 + k * 2) % 5);
  const b = (k: number, j: number) => 1 + ((k * 4 + j) % 4);
  const m1Input = el<HTMLInputElement>('sim-m1');
  const m2Input = el<HTMLInputElement>('sim-m2');
  const seekInput = el<HTMLInputElement>('sim-seek');
  const orderInput = el<HTMLSelectElement>('sim-order');
  let stepIndex = 0;

  function steps(): Product[] {
    const list: Product[] = [];
    const push = (i: number, j: number, k: number) => list.push({ i, j, k, a: `A${i},${k}`, b: `B${k},${j}`, c: `C${i},${j}` });
    if (orderInput.value === 'ijk') for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) push(i, j, k);
    if (orderInput.value === 'ikj') for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) push(i, j, k);
    if (orderInput.value === 'block') for (let ii = 0; ii < n; ii += blockSize) for (let jj = 0; jj < n; jj += blockSize) for (let kk = 0; kk < n; kk += blockSize)
      for (let i = ii; i < ii + blockSize; i++) for (let j = jj; j < jj + blockSize; j++) for (let k = kk; k < kk + blockSize; k++) push(i, j, k);
    return list;
  }
  let all = steps();

  function simulate(count: number) {
    const m1 = Number(m1Input.value), m2 = Number(m2Input.value);
    const l1 = new Map<string, CacheEntry>(), l2 = new Map<string, CacheEntry>();
    const seenC = new Set<string>(), dramC = new Set<string>();
    const cValues = new Map<string, number>();
    let q12 = 0, q2d = 0, title = '尚未开始';
    let events: string[] = [];
    const log = (value: string) => events.push(value);
    const touch = (map: Map<string, CacheEntry>, key: string) => { const entry = map.get(key)!; map.delete(key); map.set(key, entry); };

    function evictL1(key: string) {
      const entry = l1.get(key)!;
      if (entry.dirty) {
        const parent = l2.get(key);
        if (!parent) throw new Error(`Inclusion broken for ${key}`);
        parent.dirty = true; q12++; log(`${key}: L1 → L2 (写回)`);
      }
      l1.delete(key);
    }
    function evictL2(key: string) {
      if (l1.has(key)) evictL1(key);
      const entry = l2.get(key)!;
      if (entry.dirty) { q2d++; dramC.add(key); log(`${key}: L2 → DRAM (写回)`); }
      l2.delete(key);
    }
    function access(key: string) {
      if (l1.has(key)) { touch(l1, key); touch(l2, key); return; }
      let freshC = false;
      if (!l2.has(key)) {
        if (l2.size >= m2) evictL2(l2.keys().next().value!);
        if (kind(key) === 'C' && !seenC.has(key)) { seenC.add(key); freshC = true; log(`${key}: 首次置零`); }
        else { q2d++; log(`${key}: DRAM → L2`); }
        l2.set(key, { dirty: false });
      } else touch(l2, key);
      if (l1.size >= m1) evictL1(l1.keys().next().value!);
      l1.set(key, { dirty: false });
      if (!freshC) { q12++; log(`${key}: L2 → L1`); }
    }
    for (let index = 0; index < count; index++) {
      const p = all[index];
      events = [];
      access(p.a); access(p.b); access(p.c);
      cValues.set(p.c, (cValues.get(p.c) || 0) + a(p.i, p.k) * b(p.k, p.j));
      l1.get(p.c)!.dirty = true;
      title = `${p.a} × ${p.b} → ${p.c}（+${a(p.i, p.k) * b(p.k, p.j)}）`;
      log(`执行 ${title}`);
    }
    if (count === all.length) {
      events = [`${totalSteps} 次乘法已完成；冲刷所有脏 C。`];
      for (const key of [...l1.keys()]) if (kind(key) === 'C' && l1.get(key)?.dirty) {
        l1.get(key)!.dirty = false; l2.get(key)!.dirty = true; q12++; log(`${key}: L1 → L2 (最终写回)`);
      }
      for (const key of [...l2.keys()]) if (kind(key) === 'C' && l2.get(key)?.dirty) {
        l2.get(key)!.dirty = false; dramC.add(key); q2d++; log(`${key}: L2 → DRAM (最终写回)`);
      }
      title = `${totalSteps} 次乘法完成，C 已写回 DRAM`;
      const expected = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) =>
        Array.from({ length: n }, (_, k) => a(i, k) * b(k, j)).reduce((sum, value) => sum + value, 0)));
      if (!expected.every((row, i) => row.every((value, j) => cValues.get(`C${i},${j}`) === value))) throw new Error('Matrix multiplication result mismatch');
      if (dramC.size !== n * n) throw new Error('Final outputs were not stored');
    }
    return { l1, l2, dramC, q12, q2d, title, events };
  }

  function keyList(target: string, keys: Iterable<string>, cache?: Map<string, CacheEntry>) {
    const items = [...keys];
    el(target).innerHTML = items.slice(-12).map((key) => `<span class="key ${kind(key).toLowerCase()}${cache?.get(key)?.dirty ? ' dirty' : ''}">${key}</span>`).join('')
      + (items.length > 12 ? `<span class="muted">+${items.length - 12} 个</span>` : '');
  }
  function render() {
    const m1 = Number(m1Input.value), m2 = Number(m2Input.value);
    const state = simulate(stepIndex);
    el('sim-m1-label').textContent = `${m1} words`;
    el('sim-m2-label').textContent = `${m2} words`;
    el('sim-l1-cap').textContent = `${state.l1.size} / ${m1} words`;
    el('sim-l2-cap').textContent = `${state.l2.size} / ${m2} words`;
    el('sim-q12').textContent = `${state.q12} words`;
    el('sim-q2d').textContent = `${state.q2d} words`;
    el('sim-step-title').textContent = state.title;
    el('sim-progress').textContent = `${stepIndex} / ${totalSteps} 次标量乘法`;
    seekInput.value = String(stepIndex);
    keyList('sim-l1-keys', state.l1.keys(), state.l1);
    keyList('sim-l2-keys', state.l2.keys(), state.l2);
    keyList('sim-dram-keys', state.dramC);
    el('sim-events').innerHTML = state.events.length ? state.events.slice(-9).map((event) => `<p>${html(event)}</p>`).join('') : '<p>点击“下一次乘法”开始。</p>';
    const max = Math.max(1, state.q12, state.q2d);
    el('sim-bars').innerHTML = [
      ['L1 ↔ L2', state.q12, false], ['L2 ↔ DRAM', state.q2d, true],
    ].map(([label, value, second]) => `<div class="bar-row"><span>${label}</span><div class="bar-track"><div class="bar-fill${second ? ' secondary' : ''}" style="width:${100 * Number(value) / max}%"></div></div><strong>${value}</strong></div>`).join('');
    (el<HTMLButtonElement>('sim-step')).disabled = stepIndex >= totalSteps;
    (el<HTMLButtonElement>('sim-batch')).disabled = stepIndex >= totalSteps;
  }
  function reset() { stepIndex = 0; render(); }
  m1Input.addEventListener('input', () => {
    if (Number(m2Input.value) < Number(m1Input.value)) m2Input.value = m1Input.value;
    m2Input.min = m1Input.value; reset();
  });
  m2Input.addEventListener('input', reset);
  orderInput.addEventListener('change', () => { all = steps(); reset(); });
  seekInput.addEventListener('input', () => { stepIndex = Number(seekInput.value); render(); });
  el('sim-reset').addEventListener('click', reset);
  el('sim-step').addEventListener('click', () => { stepIndex = Math.min(totalSteps, stepIndex + 1); render(); });
  el('sim-batch').addEventListener('click', () => { stepIndex = Math.min(totalSteps, stepIndex + blockSize ** 3); render(); });
  el('sim-run').addEventListener('click', () => { stepIndex = totalSteps; render(); });
  m2Input.min = m1Input.value;
  render();
}

function initCurve() {
  const nInput = el<HTMLInputElement>('curve-n'), mInput = el<HTMLInputElement>('curve-m');
  const series = [
    { name: '经典 α=3', alpha: 3, color: '#a33f5c' },
    { name: 'Strassen α=log₂7', alpha: Math.log2(7), color: '#bf873d' },
    { name: '示意 α=2.30', alpha: 2.3, color: '#387d88' },
  ];
  const q = (ne: number, me: number, alpha: number) => 2 ** (2 * ne) + 2 ** (alpha * ne - (alpha / 2 - 1) * me);
  function render() {
    const ne = Number(nInput.value), maxMe = Math.min(32, 2 * ne);
    mInput.max = String(maxMe);
    if (Number(mInput.value) > maxMe) mInput.value = String(maxMe);
    const me = Number(mInput.value);
    el('curve-n-label').textContent = `n=2^${ne}`;
    el('curve-m-label').textContent = `M=2^${me} words`;
    const x0 = 50, x1 = 478, y0 = 20, y1 = 216;
    const logValues = series.flatMap((item) => Array.from({ length: maxMe - 3 }, (_, index) => Math.log10(q(ne, index + 4, item.alpha))));
    const low = Math.floor(Math.min(...logValues)), high = Math.ceil(Math.max(...logValues));
    const x = (m: number) => x0 + (m - 4) / Math.max(1, maxMe - 4) * (x1 - x0);
    const y = (v: number) => y1 - (v - low) / Math.max(1, high - low) * (y1 - y0);
    const grid = Array.from({ length: high - low + 1 }, (_, index) => low + index).map((value) =>
      `<line x1="${x0}" y1="${y(value)}" x2="${x1}" y2="${y(value)}" stroke="#eee6e3"/><text x="${x0 - 7}" y="${y(value) + 4}" text-anchor="end" font-size="10" fill="#766a6e">${value}</text>`).join('');
    const paths = series.map((item) => {
      const points = Array.from({ length: maxMe - 3 }, (_, index) => {
        const m = index + 4; return `${x(m).toFixed(1)},${y(Math.log10(q(ne, m, item.alpha))).toFixed(1)}`;
      }).join(' ');
      return `<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    }).join('');
    const currentDots = series.map((item) => `<circle cx="${x(me)}" cy="${y(Math.log10(q(ne, me, item.alpha)))}" r="4.5" fill="${item.color}" stroke="white" stroke-width="1.5"/>`).join('');
    el('curve-svg').innerHTML = `${grid}<line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#8b7f82"/><line x1="${x0}" y1="${y0}" x2="${x0}" y2="${y1}" stroke="#8b7f82"/><line x1="${x(me)}" y1="${y0}" x2="${x(me)}" y2="${y1}" stroke="#9b8b8e" stroke-dasharray="4 3"/>${paths}${currentDots}<text x="${x0}" y="${y1 + 17}" font-size="10" fill="#766a6e">M=2⁴</text><text x="${x1}" y="${y1 + 17}" text-anchor="end" font-size="10" fill="#766a6e">M=2^${maxMe}</text><text x="${x0}" y="12" font-size="10" fill="#766a6e">log₁₀ Q（words）</text>`;
    el('curve-values').innerHTML = series.map((item) => `<div style="--line:${item.color}"><span>${item.name}</span><strong style="display:block;margin:3px 0 0 18px;font-variant-numeric:tabular-nums">≈ 10^${Math.log10(q(ne, me, item.alpha)).toFixed(2)} words</strong></div>`).join('');
  }
  nInput.addEventListener('input', render);
  mInput.addEventListener('input', render);
  render();
}
