'use strict';
/* Party Cauldron — N1·N2·N3 수정 확인 시험 (2026-11-14)
 * N1 빈 이름 무피드백 / N2 중복 행 / N3 최소 글씨·글씨 토글.
 * 실행: node + jsdom, APP_DIR 환경변수로 대상 앱 폴더 지정. 하네스는 regress.js와 동일 방식.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');

const APP_DIR = process.env.APP_DIR || path.join(__dirname, 'app');
const PORT = 8941;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  const p = path.join(APP_DIR, decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'text/plain' });
    res.end(buf);
  });
});

const pageErrors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => {
  const m = String(e && e.message || e);
  if (/scrollIntoView|Could not parse CSS|not implemented: navigation/i.test(m)) return;
  if (pageErrors.length < 200) pageErrors.push(m.slice(0, 200));
});
vc.on('error', m => { if (pageErrors.length < 200) pageErrors.push(String(m).slice(0, 200)); });

function fetchText(url) {
  return new Promise((res, rej) => { http.get(url, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(b)); }).on('error', rej); });
}
function tick(ms) { return new Promise(r => setTimeout(r, ms || 10)); }

async function newPage(state) {
  const url = `http://127.0.0.1:${PORT}/index.html`;
  const html = await fetchText(url);
  const dom = new JSDOM(html, {
    url, resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {};
      w.__sfxOsc = 0; w.__sfxVib = 0;
      w.AudioContext = class {
        constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
        createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, start() { w.__sfxOsc++; }, stop() {} }; }
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
        resume() { return Promise.resolve(); }
      };
      try { Object.defineProperty(w.navigator, 'vibrate', { value: () => { w.__sfxVib++; return true; }, configurable: true }); } catch (e) {}
      if (state) {
        try {
          const ls = w.localStorage;
          if (state.inventory !== undefined) ls.setItem('pc_inventory', JSON.stringify(state.inventory));
          if (state.shopping !== undefined) ls.setItem('pc_shopping', JSON.stringify(state.shopping));
          if (state.party !== undefined) ls.setItem('pc_party', JSON.stringify(state.party));
          if (state.lang !== undefined) ls.setItem('pc_lang', JSON.stringify(state.lang));
          else ls.setItem('pc_lang', JSON.stringify('ko')); // 기준선 고정 (2026-11-29): regress.js와 같은 사유 — 언어를 명시하지 않은 케이스는 한국어 표면 기준
          if (state.sound !== undefined) ls.setItem('pc_sound', JSON.stringify(state.sound));
          if (state.font !== undefined) ls.setItem('pc_font', JSON.stringify(state.font));
          if (state.seeded !== undefined) ls.setItem('pc_seeded', JSON.stringify(state.seeded));
          else if (state.inventory !== undefined) ls.setItem('pc_seeded', 'true');
        } catch (e) {}
      }
    },
  });
  await new Promise(res => {
    if (dom.window.document.readyState === 'complete') res();
    else { dom.window.addEventListener('load', res); setTimeout(res, 10000); }
  });
  await tick(30);
  return dom;
}
const $ = (dom, sel) => dom.window.document.querySelector(sel);
const $$ = (dom, sel) => Array.from(dom.window.document.querySelectorAll(sel));
function invOf(dom) { try { return JSON.parse(dom.window.localStorage.getItem('pc_inventory') || '[]'); } catch (e) { return []; } }
function dateStr(daysAgo) { const d = new Date(); d.setDate(d.getDate() - daysAgo); return d.toISOString().slice(0, 10); }
function listNames(dom, id) { return $$(dom, `#${id} article h4`).map(h => h.textContent.trim()); }
function submitIngredient(dom, { name, qty, unit, daysAgo }) {
  const d = dom.window.document;
  d.querySelector('#ingName').value = name;
  d.querySelector('#ingQty').value = qty;
  const u = d.querySelector('#ingUnit'); if (unit && Array.from(u.options).some(o => o.value === unit)) u.value = unit;
  const dt = d.querySelector('#ingDate'); if (daysAgo !== null && daysAgo !== undefined) dt.value = dateStr(daysAgo);
  d.querySelector('#addForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

const results = [];
async function CASE(id, title, fn) {
  let ok = false, ev = '';
  try { const r = await fn(); ok = !!r.ok; ev = r.ev || ''; }
  catch (e) { ok = false; ev = 'throw: ' + String(e && e.message || e).slice(0, 160); }
  results.push({ id, title, ok, ev });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${title}  — ${ev}`);
}

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));

  /* ---- N1: 빈 이름 피드백 ---- */
  await CASE('N1-1', '빈 이름 제출 → 안내 문구 표시 + 미등록 (한)', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    const before = invOf(dom).length;
    submitIngredient(dom, { name: '', qty: 2, unit: '개', daysAgo: 0 });
    const err = $(dom, '#formError');
    const ok = err.hidden === false && err.textContent.includes('재료 이름을 넣어 주세요') && invOf(dom).length === before;
    const ev = `문구="${err.textContent}" 표시=${!err.hidden} 재고 ${before}→${invOf(dom).length}`;
    dom.window.close();
    return { ok, ev };
  });
  await CASE('N1-2', '공백만 있는 이름 → 같은 안내', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: '   ', qty: 2, unit: '개', daysAgo: 0 });
    const err = $(dom, '#formError');
    const ok = err.hidden === false && err.textContent.includes('재료 이름') && invOf(dom).length === 0;
    dom.window.close();
    return { ok, ev: `문구="${err.textContent}" 재고=${invOf(dom).length}` };
  });
  await CASE('N1-3', '빈 이름 제출 → 안내 문구 (영)', async () => {
    const dom = await newPage({ inventory: [], party: 2, lang: 'en' });
    submitIngredient(dom, { name: '', qty: 2, unit: '개', daysAgo: 0 });
    const err = $(dom, '#formError');
    const ok = err.hidden === false && err.textContent === 'Please enter an ingredient name. Nothing was saved.' && invOf(dom).length === 0;
    dom.window.close();
    return { ok, ev: `문구="${err.textContent}"` };
  });
  await CASE('N1-4', '이름 오류 후 정상 제출하면 문구 사라지고 등록됨', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: '', qty: 2, unit: '개', daysAgo: 0 });
    submitIngredient(dom, { name: '두부', qty: 1, unit: '모', daysAgo: 0 });
    const err = $(dom, '#formError');
    const ok = err.hidden === true && invOf(dom).length === 1 && invOf(dom)[0].name === '두부';
    dom.window.close();
    return { ok, ev: `오류숨김=${err.hidden} 재고=${invOf(dom).length}` };
  });

  /* ---- N2: 중복 합치기 ---- */
  await CASE('N2-1', '같은 재료·단위·날짜 두 번 → 한 행으로 합산', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: '미역', qty: 100, unit: 'g', daysAgo: 0 });
    submitIngredient(dom, { name: '미역', qty: 200, unit: 'g', daysAgo: 0 });
    const inv = invOf(dom);
    const rows = $$(dom, '#inventoryList .inv-item').length;
    const ok = inv.length === 1 && inv[0].qty === 300 && rows === 1;
    dom.window.close();
    return { ok, ev: `재고=${inv.length}건 수량=${inv[0] && inv[0].qty} DOM행=${rows}` };
  });
  await CASE('N2-2', '같은 재료 다른 단위 → 합치지 않음', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: '미역', qty: 100, unit: 'g', daysAgo: 0 });
    submitIngredient(dom, { name: '미역', qty: 1, unit: '팩', daysAgo: 0 });
    const inv = invOf(dom);
    const ok = inv.length === 2;
    dom.window.close();
    return { ok, ev: `재고=${inv.length}건` };
  });
  await CASE('N2-3', '같은 재료·단위 다른 입고일 → 합치지 않음 (유통기한 보존)', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: '미역', qty: 100, unit: 'g', daysAgo: 0 });
    submitIngredient(dom, { name: '미역', qty: 100, unit: 'g', daysAgo: 3 });
    const inv = invOf(dom);
    const ok = inv.length === 2 && inv[0].added !== inv[1].added;
    dom.window.close();
    return { ok, ev: `재고=${inv.length}건 날짜=${inv.map(i => i.added).join(',')}` };
  });
  await CASE('N2-4', '나눠 넣어도 합산 총량으로 매칭 동일 (두부김치)', async () => {
    const base = [
      { name: '김치', qty: 1000, unit: 'g', added: dateStr(0) },
      { name: '돼지고기', qty: 1000, unit: 'g', added: dateStr(0) },
      { name: '대파', qty: 10, unit: '대', added: dateStr(0) },
      { name: '참기름', qty: 100, unit: '큰술', added: dateStr(0) },
    ];
    const dom = await newPage({ inventory: base, party: 2 });
    submitIngredient(dom, { name: '두부', qty: 100, unit: 'g', daysAgo: 0 });
    submitIngredient(dom, { name: '두부', qty: 200, unit: 'g', daysAgo: 0 });
    const can = listNames(dom, 'canMakeList');
    const tofuRows = invOf(dom).filter(i => i.name === '두부');
    const ok = can.includes('두부김치') && tofuRows.length === 1 && tofuRows[0].qty === 300;
    dom.window.close();
    return { ok, ev: `canMake=${JSON.stringify(can)} 두부행=${tofuRows.length} 수량=${tofuRows[0] && tofuRows[0].qty}` };
  });
  await CASE('N2-5', '영어 이름(Tofu)+한글 이름(두부) → 정본 한 행으로 합산', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    submitIngredient(dom, { name: 'Tofu', qty: 1, unit: '모', daysAgo: 0 });
    submitIngredient(dom, { name: '두부', qty: 1, unit: '모', daysAgo: 0 });
    const inv = invOf(dom);
    const ok = inv.length === 1 && inv[0].name === '두부' && inv[0].qty === 2;
    dom.window.close();
    return { ok, ev: `재고=${inv.length}건 이름=${inv[0] && inv[0].name} 수량=${inv[0] && inv[0].qty}` };
  });

  /* ---- N3: 최소 글씨 + 토글 ---- */
  await CASE('N3-1', 'style.css 최소 글씨 13px 이상 (12px 잔존 0)', async () => {
    const css = fs.readFileSync(path.join(APP_DIR, 'style.css'), 'utf8');
    const sizes = Array.from(css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)).map(m => Number(m[1]));
    const min = Math.min.apply(null, sizes);
    return { ok: min >= 13, ev: `최소=${min}px 표본=${sizes.length}개` };
  });
  await CASE('N3-2', '글씨 토글: 클릭 → 크게 적용·저장·라벨 변경, 재방문 유지', async () => {
    const dom = await newPage({ inventory: [], party: 2 });
    const d = dom.window.document;
    const initOk = !d.body.classList.contains('font-large') && $(dom, '#fontLabel').textContent === '글씨 보통';
    $(dom, '#fontToggle').click();
    const after = d.body.classList.contains('font-large') && $(dom, '#fontLabel').textContent === '글씨 크게'
      && dom.window.localStorage.getItem('pc_font') === '"large"' && $(dom, '#fontToggle').getAttribute('aria-pressed') === 'true';
    dom.window.close();
    const dom2 = await newPage({ inventory: [], party: 2, font: 'large' });
    const persist = dom2.window.document.body.classList.contains('font-large') && $(dom2, '#fontLabel').textContent === '글씨 크게';
    $(dom2, '#fontToggle').click();
    const back = !dom2.window.document.body.classList.contains('font-large') && dom2.window.localStorage.getItem('pc_font') === '"normal"';
    dom2.window.close();
    return { ok: initOk && after && persist && back, ev: `초기=${initOk} 클릭후=${after} 재방문유지=${persist} 되돌리기=${back}` };
  });
  await CASE('N3-3', '글씨 토글 라벨 (영) — 한글 0', async () => {
    const dom = await newPage({ inventory: [], party: 2, lang: 'en' });
    const l1 = $(dom, '#fontLabel').textContent;
    $(dom, '#fontToggle').click();
    const l2 = $(dom, '#fontLabel').textContent;
    const ok = l1 === 'Text normal' && l2 === 'Text large' && !/[가-힣]/.test(l1 + l2);
    dom.window.close();
    return { ok, ev: `"${l1}" → "${l2}"` };
  });
  await CASE('N3-4', '크게 모드에서도 재고·레시피 렌더 정상', async () => {
    const dom = await newPage({ inventory: [{ name: '두부', qty: 1, unit: '모', added: dateStr(0) }], party: 2, font: 'large' });
    const rows = $$(dom, '#inventoryList .inv-item').length;
    const cards = $$(dom, '#allList article').length;
    const ok = dom.window.document.body.classList.contains('font-large') && rows === 1 && cards > 0;
    dom.window.close();
    return { ok, ev: `재고행=${rows} 레시피카드=${cards}` };
  });

  const passed = results.filter(r => r.ok).length;
  console.log(`\nVERIFY-N123 ${passed}/${results.length} PASS · 페이지 오류 ${pageErrors.length}건`);
  if (pageErrors.length) console.log('페이지 오류:', pageErrors.slice(0, 3).join(' | '));
  server.close();
  process.exit(passed === results.length && pageErrors.length === 0 ? 0 : 1);
})();
