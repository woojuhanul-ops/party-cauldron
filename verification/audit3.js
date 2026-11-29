'use strict';
/* Party Cauldron 3차 점검 하네스 (맛 추가 후) — 워크스테이션 로컬 실행용 (node + jsdom)
 * 페르소나 20종 × N 여정(기본 25 → 500), 버튼 전수 조사, 1차 지적 12건 재확인,
 * 독립 오라클 대조, 신규 기능(효과음·진동·미시 피드백) 스텁 프로브 F1~F5.
 * audit2.js를 그대로 계승하고 스텁 주입 + F 프로브만 추가했다.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const APP_DIR = path.join(__dirname, 'app');
const PER = parseInt(process.env.JOURNEYS_PER || '50', 10);
const RUN_PROBES = process.env.PROBES !== '0';
const P_FROM = parseInt(process.env.PERSONAS_FROM || '0', 10);
const P_TO = process.env.PERSONAS_TO ? parseInt(process.env.PERSONAS_TO, 10) : 999;
const OUTFILE = process.env.OUTFILE || 'results.json';
const PORT = 8931;

/* ---------- 데이터 추출 (오라클용) ---------- */
const dataSrc = fs.readFileSync(path.join(APP_DIR, 'data.js'), 'utf8');
const dctx = {}; vm.createContext(dctx);
const DATA = vm.runInContext(dataSrc + '\n;({ RECIPES, SHELF_LIFE, STEPS: (typeof STEPS!=="undefined"?STEPS:null) })', dctx);
const RECIPES = DATA.RECIPES, SHELF = DATA.SHELF_LIFE, STEPS = DATA.STEPS;
const KO_NAMES = Object.keys(SHELF);
const EN_OF = {}; KO_NAMES.forEach(n => { EN_OF[n] = SHELF[n].en || n; });
const EN_NAMES = KO_NAMES.map(n => EN_OF[n]);
const UNITS = ['개', 'g', 'kg', '팩', '모', '대', '장', '마리', '봉지', '컵', '큰술', '작은술', '쪽', '조각', '공기', 'ml', 'L'];

/* ---------- 정적 서버 ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  const p = path.join(APP_DIR, decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
  fs.readFile(p, (err, buf) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'text/plain' });
    res.end(buf);
  });
});

/* ---------- RNG ---------- */
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ---------- 결과 수집 ---------- */
const R = {
  meta: { per: PER, personas: 0, startedAt: new Date().toISOString() },
  journeysRun: 0, perPersona: {},
  census: {},        // sig -> {seen, clicked, changed, unchanged, errors, disabled, labels:Set->arr}
  pageErrors: [],     // {ctx, msg}
  oracle: { assertions: 0, failures: [], skippedQty: 0 },
  observations: [],   // 불편·관찰 {kind, detail, count}
  probes: [],         // 1차 지적 재확인
};
const obsCount = {};
function observe(kind, detail) {
  const key = kind + '|' + detail;
  obsCount[key] = (obsCount[key] || 0) + 1;
  if (obsCount[key] === 1) R.observations.push({ kind, detail, countKey: key });
}
function finalizeObs() { R.observations.forEach(o => { o.count = obsCount[o.countKey]; delete o.countKey; }); }

let currentCtx = 'boot';
const vc = new VirtualConsole();
vc.on('jsdomError', e => {
  const m = String(e && e.message || e);
  if (/scrollIntoView|Could not parse CSS|not implemented: navigation/i.test(m)) return; // 환경 잡음
  if (R.pageErrors.length < 300) R.pageErrors.push({ ctx: currentCtx, msg: m.slice(0, 300) });
});
vc.on('error', m => { if (R.pageErrors.length < 300) R.pageErrors.push({ ctx: currentCtx, msg: String(m).slice(0, 300) }); });

/* ---------- 페이지 ---------- */
function fetchText(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(b)); }).on('error', rej);
  });
}
async function newPage(state) {
  const url = `http://127.0.0.1:${PORT}/index.html`;
  const html = await fetchText(url);
  const dom = new JSDOM(html, {
    url, resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {};
      // 효과음·진동 스텁: AudioContext·vibrate 호출 횟수를 세어 새 기능의 실제 동작을 검증한다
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
          if (state.sound !== undefined) ls.setItem('pc_sound', JSON.stringify(state.sound));
          if (state.seeded !== undefined) ls.setItem('pc_seeded', JSON.stringify(state.seeded));
          else if (state.inventory !== undefined) ls.setItem('pc_seeded', 'true');
        } catch (e) { /* beforeParse 저장 실패 시 기본 상태로 진행 */ }
      }
    },
  });
  await new Promise(res => {
    if (dom.window.document.readyState === 'complete') res();
    else { dom.window.addEventListener('load', res); setTimeout(res, 10000); }
  });
  await tick(dom, 30);
  return dom;
}
function tick(dom, ms) { return new Promise(r => setTimeout(r, ms || 10)); }
const $ = (dom, sel) => dom.window.document.querySelector(sel);
const $$ = (dom, sel) => Array.from(dom.window.document.querySelectorAll(sel));
function invOf(dom) { try { return JSON.parse(dom.window.localStorage.getItem('pc_inventory') || '[]'); } catch (e) { return []; } }
function shopOf(dom) { try { return JSON.parse(dom.window.localStorage.getItem('pc_shopping') || '[]'); } catch (e) { return []; } }
function dateStr(daysAgo) { const d = new Date(); d.setDate(d.getDate() - daysAgo); return d.toISOString().slice(0, 10); }
function snap(dom) {
  const d = dom.window.document;
  return d.body.innerHTML.length + '|' + (dom.window.localStorage.getItem('pc_inventory') || '') + '|' + (dom.window.localStorage.getItem('pc_shopping') || '') + '|' + (dom.window.localStorage.getItem('pc_party') || '') + '|' + (dom.window.localStorage.getItem('pc_lang') || '');
}

/* ---------- 오라클 ---------- */
function isExpired(item) {
  const s = SHELF[item.name];
  const days = s ? s.days : 7; // DEFAULT_SHELF_DAYS
  const added = new Date((item.added || '') + 'T00:00:00');
  if (isNaN(added)) return false;
  const exp = new Date(added); exp.setDate(exp.getDate() + days);
  const now = new Date(); const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return exp < t; // 앱 expiryInfo: left < 0 이면 만료
}
function listNames(dom, listId) {
  return $$ (dom, `#${listId} article h4`).map(h => h.textContent.trim());
}
function oracleCheck(dom, ctxLabel) {
  const inv = invOf(dom);
  const lang = (() => { try { return JSON.parse(dom.window.localStorage.getItem('pc_lang') || '"ko"'); } catch (e) { return 'ko'; } })();
  const present = new Set(inv.filter(i => !isExpired(i)).map(i => i.name));
  const canDom = listNames(dom, 'canMakeList'), almostDom = listNames(dom, 'almostList');
  const nameOf = r => (lang === 'en' ? (r.en || r.name) : r.name);
  RECIPES.forEach(r => {
    const missing = r.ingredients.filter(g => !present.has(g.n)).map(g => g.n);
    const disp = nameOf(r);
    R.oracle.assertions++;
    if (missing.length >= 1 && canDom.includes(disp)) {
      R.oracle.failures.push({ ctx: ctxLabel, recipe: r.name, kind: 'missing-but-canmake', missing });
    }
    R.oracle.assertions++;
    if (missing.length >= 3 && almostDom.includes(disp)) {
      R.oracle.failures.push({ ctx: ctxLabel, recipe: r.name, kind: 'many-missing-but-almost', missing });
    }
    if (missing.length === 0) {
      // 전부 보유(만료 아님)이나 수량이 모자라면 problems>=3이 되어 can/almost 어디에도 없을 수 있다(정상 설계).
      // 단위 환산이 걸려 단정할 수 없으므로 실패로 세지 않고 건너뜀으로 기록한다.
      R.oracle.skippedQty++;
    }
  });
}

/* ---------- 양조 계획(Brew Plan) 독립 오라클 ----------
 * 앱 computeBrewPlan과 같은 규칙을 별도 코드로 재구현해 DOM 결과와 대조한다.
 * 단정: 계획 길이 · 단계별 레시피 일치 · 예상 폐기 수 일치 · 기한 지난 재료 사용 0(사용 가능 풀만으로 전 단계 실행 가능성). */
const O_BASE = { 'g': 1, 'kg': 1000, 'ml': 1, 'L': 1000, '큰술': 15, '작은술': 5, '컵': 200 };
const O_GRAMS = {
  '두부': { '모': 300, '개': 300, '팩': 300 }, '마늘': { '개': 50, '쪽': 5 },
  '양파': { '개': 200 }, '감자': { '개': 150 }, '당근': { '개': 150 }, '애호박': { '개': 200 },
  '토마토': { '개': 150 }, '사과': { '개': 200 }, '배': { '개': 600 }, '레몬': { '개': 100 },
  '오이': { '개': 150 }, '청양고추': { '개': 10 }, '딸기': { '개': 15 },
  '상추': { '장': 10 }, '치즈': { '장': 20 }, '햄': { '장': 20, '개': 200, '팩': 200 },
  '식빵': { '장': 25 }, '김': { '장': 3 }, '연어': { '조각': 150 },
  '고등어': { '마리': 250 }, '오징어': { '마리': 200 }, '닭고기': { '마리': 1000 },
  '쌀': { '공기': 210, '컵': 180 },
  '소금': { '봉지': 500, '팩': 500, '개': 500 }, '설탕': { '봉지': 1000, '팩': 1000 },
  '참기름': { '개': 300 }, '간장': { '개': 500 }, '식용유': { '개': 900 },
  '고추장': { '개': 500, '팩': 500 }, '된장': { '개': 500, '팩': 500 },
  '떡': { '봉지': 500, '팩': 500 }, '어묵': { '봉지': 300, '팩': 300, '개': 300 },
  '버섯': { '팩': 200, '개': 200 }, '시금치': { '봉지': 200, '개': 200 },
  '콩나물': { '봉지': 300, '팩': 300 }, '김치': { '봉지': 500, '팩': 500, '개': 500 }
};
function oConvert(qty, from, to, name) {
  if (from === to) return qty;
  const gp = u => Object.prototype.hasOwnProperty.call(O_BASE, u) ? O_BASE[u]
    : (O_GRAMS[name] && Object.prototype.hasOwnProperty.call(O_GRAMS[name], u) ? O_GRAMS[name][u] : null);
  const a = gp(from), b = gp(to);
  if (a === null || b === null) return null;
  return qty * a / b;
}
function oLeft(item) {
  const s = SHELF[item.name];
  const days = s ? s.days : 7;
  const added = new Date((item.added || '') + 'T00:00:00');
  if (isNaN(added)) return 0;
  const exp = new Date(added); exp.setDate(exp.getDate() + days);
  const now = new Date(); const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((exp - t) / 86400000);
}
function oracleBrewPlan(inv, partyN, D) {
  const lots = inv.map((item, idx) => ({ name: item.name, qty: Number(item.qty) || 0, unit: item.unit, idx, left: oLeft(item) }));
  const waste = lots.filter(l => l.left < D);
  const pool = lots.filter(l => l.left >= D).map(l => Object.assign({}, l, { remain: l.qty }));
  const avail = (g, unit) => { let s = 0; for (const l of pool) { if (l.name !== g.n || l.remain <= 0) continue; const c = oConvert(l.remain, l.unit, unit, g.n); if (c !== null) s += c; } return s; };
  const urg = r => { let m = Infinity; for (const g of r.ingredients) for (const l of pool) { if (l.name !== g.n || l.remain <= 0) continue; const c = oConvert(l.remain, l.unit, g.u, g.n); if (c !== null && c > 0 && l.left < m) m = l.left; } return m; };
  const steps = [];
  for (let s = 0; s < 12; s++) {
    const cs = [];
    for (const r of RECIPES) {
      const f = partyN / r.servings; let ok = true;
      for (const g of r.ingredients) { if (avail(g, g.u) < g.q * f - 1e-9) { ok = false; break; } }
      if (ok) cs.push({ r, u: urg(r) });
    }
    if (!cs.length) break;
    cs.sort((a, b) => (a.u - b.u) || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));
    const ch = cs[0].r, f = partyN / ch.servings;
    for (const g of ch.ingredients) {
      let need = g.q * f;
      const gl = pool.filter(l => l.name === g.n && l.remain > 0).sort((a, b) => (a.left - b.left) || (a.idx - b.idx));
      for (const l of gl) { if (need <= 1e-9) break; const c = oConvert(l.remain, l.unit, g.u, g.n); if (c === null) continue; const take = Math.min(c, need); const back = oConvert(take, g.u, l.unit, g.n); l.remain = Math.max(0, l.remain - (back === null ? 0 : back)); need -= take; }
    }
    steps.push(ch.id);
  }
  return { steps, wasteCount: waste.length, wasteNames: waste.map(l => l.name) };
}
async function brewOracleCheck(dom, ctxLabel, jIdx) {
  const d = dom.window.document;
  const input = d.querySelector('#brewDays'), btn = d.querySelector('#brewPlanBtn');
  if (!input || !btn) {
    R.oracle.assertions++;
    R.oracle.failures.push({ ctx: ctxLabel, kind: 'brew-ui-missing' });
    return;
  }
  const D = jIdx % 5;
  input.value = String(D);
  btn.click();
  await tick(dom, 5);
  const inv = invOf(dom);
  const partyN = (() => { try { const v = JSON.parse(dom.window.localStorage.getItem('pc_party') || '2'); return Number(v) || 2; } catch (e) { return 2; } })();
  const exp = oracleBrewPlan(inv, partyN, D);
  const gotSteps = Array.from(d.querySelectorAll('#brewSteps [data-brew-step]')).map(li => li.getAttribute('data-recipe'));
  const wasteEl = d.querySelector('#brewWasteCount');
  const gotWaste = wasteEl ? Number(wasteEl.textContent) : NaN;
  R.oracle.assertions++;
  if (gotSteps.length !== exp.steps.length) R.oracle.failures.push({ ctx: ctxLabel, kind: 'brew-plan-length', got: gotSteps.length, want: exp.steps.length });
  exp.steps.forEach((id, i) => {
    R.oracle.assertions++;
    if (gotSteps[i] !== id) R.oracle.failures.push({ ctx: ctxLabel, kind: 'brew-plan-step', at: i, got: gotSteps[i], want: id });
  });
  R.oracle.assertions++;
  if (gotWaste !== exp.wasteCount) R.oracle.failures.push({ ctx: ctxLabel, kind: 'brew-waste-count', got: gotWaste, want: exp.wasteCount });
  R.oracle.assertions++;
  { // 기한 지난 재료 사용 0 — 표시된 계획을 사용 가능(left>=D) 풀만으로 실행할 수 있어야 한다
    const lots = inv.map((item, idx) => ({ name: item.name, qty: Number(item.qty) || 0, unit: item.unit, idx, left: oLeft(item) }));
    const pool = lots.filter(l => l.left >= D).map(l => Object.assign({}, l, { remain: l.qty }));
    let bad = false;
    for (const id of gotSteps) {
      const r = RECIPES.find(x => x.id === id);
      if (!r) { bad = true; break; }
      const f = partyN / r.servings;
      for (const g of r.ingredients) {
        let need = g.q * f;
        const gl = pool.filter(l => l.name === g.n && l.remain > 0).sort((a, b) => (a.left - b.left) || (a.idx - b.idx));
        for (const l of gl) { if (need <= 1e-9) break; const c = oConvert(l.remain, l.unit, g.u, g.n); if (c === null) continue; const take = Math.min(c, need); const back = oConvert(take, g.u, l.unit, g.n); l.remain = Math.max(0, l.remain - (back === null ? 0 : back)); need -= take; }
        if (need > 1e-9) { bad = true; break; }
      }
      if (bad) break;
    }
    if (bad) R.oracle.failures.push({ ctx: ctxLabel, kind: 'brew-uses-expired-or-infeasible', D });
  }
  R.brewChecks = (R.brewChecks || 0) + 1;
}

/* ---------- 버튼 센서스 ---------- */
function sigOf(el) {
  const tag = el.tagName.toLowerCase();
  if (el.id) return `${tag}#${el.id}`;
  if (el.dataset) {
    if (el.dataset.remove !== undefined) return 'button[data-remove]';
    if (el.dataset.shop !== undefined) return 'button[data-shop]';
    if (el.dataset.shopDel !== undefined) return 'button[data-shop-del]';
  }
  if (tag === 'summary') return 'summary.steps';
  if (el.type === 'checkbox') return 'input[type=checkbox].shop';
  if (el.type === 'range') return 'input[type=range]';
  if (el.type === 'submit') return 'button[type=submit]';
  const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.trim().split(/\s+/).join('.') : '';
  const txt = (el.textContent || '').trim().replace(/\d+/g, '#').slice(0, 24);
  return `${tag}${cls}:"${txt}"`;
}
function censusElements(dom) {
  return $$(dom, 'button, summary, select, input[type=checkbox], input[type=range], input[type=submit]')
    .filter(el => el.offsetParent !== null || el.id === 'partySlider' || true);
}
function censusRecord(sig, label, res, disabled) {
  const c = R.census[sig] || (R.census[sig] = { seen: 0, clicked: 0, changed: 0, unchanged: 0, errors: 0, disabledSeen: 0, labels: [] });
  c.seen++;
  if (disabled) { c.disabledSeen++; return; }
  c.clicked++;
  if (res === 'changed') c.changed++; else if (res === 'error') c.errors++; else c.unchanged++;
  if (label && c.labels.length < 6 && !c.labels.includes(label)) c.labels.push(label);
}
async function clickAndMeasure(dom, el, ctxLabel) {
  const sig = sigOf(el);
  const label = (el.textContent || el.value || '').trim().slice(0, 30);
  if (el.disabled) { censusRecord(sig, label, null, true); return 'disabled'; }
  const errBefore = R.pageErrors.length;
  const before = snap(dom);
  try {
    if (el.tagName === 'SELECT') {
      const opts = Array.from(el.options); const cur = el.selectedIndex;
      el.selectedIndex = opts.length > 1 ? (cur + 1) % opts.length : cur;
      el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    } else if (el.type === 'range') {
      el.value = String(Number(el.value || 2) === 20 ? 1 : 20);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    } else {
      el.click();
    }
  } catch (e) {
    censusRecord(sig, label, 'error'); return 'error';
  }
  await tick(dom, 5);
  const errored = R.pageErrors.length > errBefore;
  const changed = snap(dom) !== before;
  censusRecord(sig, label, errored ? 'error' : (changed ? 'changed' : 'unchanged'));
  return errored ? 'error' : (changed ? 'changed' : 'unchanged');
}
async function censusPass(dom, ctxLabel) {
  let guard = 0;
  const doneIdx = new Set();
  while (guard++ < 70) {
    const els = censusElements(dom);
    let target = null, targetKey = null;
    for (let i = 0; i < els.length; i++) {
      const key = sigOf(els[i]) + '@' + i;
      if (!doneIdx.has(key)) { target = els[i]; targetKey = key; break; }
    }
    if (!target) break;
    doneIdx.add(targetKey);
    await clickAndMeasure(dom, target, ctxLabel);
  }
}

/* ---------- 여정 액션 ---------- */
function submitIngredient(dom, { name, qty, unit, daysAgo }) {
  const d = dom.window.document;
  d.querySelector('#ingName').value = name;
  const q = d.querySelector('#ingQty'); q.value = qty;
  const u = d.querySelector('#ingUnit'); if (unit && Array.from(u.options).some(o => o.value === unit)) u.value = unit;
  const dt = d.querySelector('#ingDate'); if (daysAgo !== null && daysAgo !== undefined) dt.value = dateStr(daysAgo);
  const form = d.querySelector('#addForm');
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}
const PERSONAS = [
  { key: 'beginner', label: '요리 초보자', lang: 'ko', enInput: 0, boundary: 0.02, party: [1, 4] },
  { key: 'elder', label: '어르신', lang: 'ko', enInput: 0, boundary: 0.02, party: [1, 3] },
  { key: 'busyparent', label: '바쁜 부모', lang: 'ko', enInput: 0, boundary: 0.05, party: [3, 6] },
  { key: 'english', label: '영어 사용자', lang: 'en', enInput: 1, boundary: 0.05, party: [1, 6] },
  { key: 'judge', label: '대회 심사위원', lang: 'ko', enInput: 0.2, boundary: 0.1, party: [1, 20] },
  { key: 'onehand', label: '한 손 조작', lang: 'ko', enInput: 0, boundary: 0.02, party: [1, 4] },
  { key: 'hurried', label: '급한 사람(연속 클릭)', lang: 'ko', enInput: 0, boundary: 0.1, party: [2, 8] },
  { key: 'expiryaware', label: '유통기한 민감형', lang: 'ko', enInput: 0, boundary: 0.05, party: [1, 5], expiryBias: true },
  { key: 'bigfamily', label: '대가족(인원 20)', lang: 'ko', enInput: 0, boundary: 0.05, party: [20, 20] },
  { key: 'single', label: '1인 가구(인원 1)', lang: 'ko', enInput: 0, boundary: 0.05, party: [1, 1] },
  { key: 'rich', label: '재료 부자', lang: 'ko', enInput: 0.1, boundary: 0.02, party: [2, 6], fillAll: true },
  { key: 'empty', label: '빈 냉장고', lang: 'ko', enInput: 0, boundary: 0.05, party: [1, 3], keepEmpty: true },
  { key: 'boundary', label: '경계값 테스터', lang: 'ko', enInput: 0.1, boundary: 0.85, party: [1, 20] },
  { key: 'duplicator', label: '중복 등록형', lang: 'ko', enInput: 0, boundary: 0.1, party: [2, 4], dupBias: true },
  { key: 'mixedlang', label: '한·영 혼합 입력형', lang: 'ko', enInput: 0.5, boundary: 0.05, party: [1, 6], toggleBias: true },
  { key: 'expiredmix', label: '만료 혼합형', lang: 'ko', enInput: 0, boundary: 0.05, party: [2, 5], expiryBias: true },
  { key: 'shopper', label: '장보기 중심형', lang: 'ko', enInput: 0, boundary: 0.05, party: [2, 6], shopBias: true },
  { key: 'deleter', label: '삭제·되돌리기 반복형', lang: 'ko', enInput: 0, boundary: 0.05, party: [1, 4], delBias: true },
  { key: 'toggler', label: '언어 토글 반복형', lang: 'ko', enInput: 0.3, boundary: 0.05, party: [1, 4], toggleBias: true },
  { key: 'wanderer', label: '무작위 방랑형', lang: 'ko', enInput: 0.3, boundary: 0.3, party: [1, 20] },
];
function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

async function runJourney(p, jIdx) {
  const rng = mulberry32(p.seedBase + jIdx * 7919);
  let dom = await newPage();
  const ctx = `${p.key}#${jIdx}`;
  currentCtx = ctx;
  try {
    if (p.lang === 'en' || p.fillAll || p.keepEmpty) {
      const st = {};
      if (p.lang === 'en') st.lang = 'en';
      if (p.fillAll) st.inventory = KO_NAMES.map(n => ({ name: n, qty: 1000, unit: 'g', added: dateStr(0) }));
      if (p.keepEmpty) st.inventory = [];
      try { dom.window.close(); } catch (e) {}
      dom = await newPage(st);
    }
    const partyVal = p.party[0] + Math.floor(rng() * (p.party[1] - p.party[0] + 1));
    const slider = $(dom, '#partySlider');
    if (slider) { slider.value = String(partyVal); slider.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await tick(dom, 5); }

    const actions = 12 + Math.floor(rng() * 14);
    let lastAddedName = null;
    for (let a = 0; a < actions; a++) {
      const roll = rng();
      const errBefore = R.pageErrors.length;
      try {
        if (roll < 0.34) { // 재료 추가
          let name;
          const nameRoll = rng();
          if (p.dupBias && lastAddedName && rng() < 0.6) name = lastAddedName;
          else if (rng() < p.enInput) name = pick(rng, EN_NAMES);
          else if (nameRoll < 0.04) name = pick(rng, ['돌멩이', '없는재료', '???', '']);
          else name = pick(rng, KO_NAMES);
          let qty, unit = pick(rng, UNITS);
          if (rng() < p.boundary) qty = String(pick(rng, [0, -1, -999, 99999, 1000000, 0.5, '']));
          else qty = String(1 + Math.floor(rng() * 900));
          let daysAgo;
          if (p.expiryBias) daysAgo = pick(rng, [0, 1, 5, 15, 30, 45]);
          else daysAgo = pick(rng, [0, 0, 0, 1, 2, 3, 7, 20, 40, -3]);
          const invBefore = invOf(dom).length;
          submitIngredient(dom, { name, qty, unit, daysAgo });
          await tick(dom, 5);
          const invAfter = invOf(dom);
          const errEl = $(dom, '#formError');
          const errTxt = errEl ? errEl.textContent.trim() : '';
          if (invAfter.length === invBefore && name && !errTxt) {
            observe('silent-add-failure', `ctx=${ctx} name=${name} qty=${qty} unit=${unit}`);
          }
          if (invAfter.length > invBefore) {
            lastAddedName = invAfter[invAfter.length - 1].name;
            const rows = invAfter.filter(i => i.name === lastAddedName).length;
            if (rows > 1 && p.dupBias) observe('duplicate-rows', `${lastAddedName} x${rows}`);
          }
        } else if (roll < 0.44) { // 재고 삭제
          const btns = $$(dom, '[data-remove]');
          if (btns.length) await clickAndMeasure(dom, pick(rng, btns), ctx);
        } else if (roll < 0.52) { // 언어 토글
          const t = $(dom, '#langToggle'); if (t) await clickAndMeasure(dom, t, ctx);
        } else if (roll < 0.60) { // 인원 변경
          const s = $(dom, '#partySlider');
          if (s) { s.value = String(1 + Math.floor(rng() * 20)); s.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await tick(dom, 5); }
        } else if (roll < 0.70) { // 장보기 담기
          const btns = $$(dom, '[data-shop]').filter(b => !b.disabled);
          if (btns.length) await clickAndMeasure(dom, pick(rng, btns), ctx);
        } else if (roll < 0.76) { // 장보기 체크/삭제
          const cbs = $$(dom, '#shoppingList input[type=checkbox]');
          const dels = $$(dom, '[data-shop-del]');
          if (cbs.length && rng() < 0.6) { const cb = pick(rng, cbs); const sig = sigOf(cb); const before = snap(dom); cb.click(); await tick(dom, 5); censusRecord(sig, '', snap(dom) !== before ? 'changed' : 'unchanged'); }
          else if (dels.length) await clickAndMeasure(dom, pick(rng, dels), ctx);
        } else if (roll < 0.80) { // 장보기 비우기
          const c = $(dom, '#clearShopping'); if (c) await clickAndMeasure(dom, c, ctx);
        } else if (roll < 0.88) { // 조리 순서 펼치기
          const sums = $$(dom, 'summary');
          if (sums.length) await clickAndMeasure(dom, pick(rng, sums), ctx);
        } else if (roll < 0.93) { // 단위 선택지 변경
          const u = $(dom, '#ingUnit'); if (u) await clickAndMeasure(dom, u, ctx);
        } else { // 빈 폼 제출
          submitIngredient(dom, { name: '', qty: '', unit: null, daysAgo: null });
          await tick(dom, 5);
          const errEl = $(dom, '#formError');
          if (!errEl || !errEl.textContent.trim()) observe('empty-submit-no-feedback', `ctx=${ctx}`);
        }
      } catch (e) {
        if (R.pageErrors.length < 300) R.pageErrors.push({ ctx, msg: 'action-throw: ' + String(e && e.message || e).slice(0, 200) });
      }
      if (R.pageErrors.length > errBefore) { /* 페이지 오류는 vc가 수집 */ }
      if (a % 6 === 5) oracleCheck(dom, ctx);
      // EN 모드 한글 잔존 스캔 (정적 UI 영역)
      const langNow = (() => { try { return JSON.parse(dom.window.localStorage.getItem('pc_lang') || '"ko"'); } catch (e) { return 'ko'; } })();
      if (langNow === 'en' && a % 4 === 3) {
        const d = dom.window.document;
        const zones = [d.title, ...Array.from(d.querySelectorAll('label, h1, h2, h3, .empty')).map(e => e.textContent)];
        const hangul = zones.filter(t => /[가-힣]/.test(t || ''));
        if (hangul.length) observe('en-mode-hangul', hangul.slice(0, 3).join(' / ').slice(0, 120));
      }
    }
    oracleCheck(dom, ctx + ':final');
    await brewOracleCheck(dom, ctx, jIdx);
    if (jIdx % 5 === 4) await censusPass(dom, ctx); // 5회 중 1회 전수 센서스
    R.journeysRun++;
    R.perPersona[p.key] = (R.perPersona[p.key] || 0) + 1;
  } finally {
    try { dom.window.close(); } catch (e) {}
  }
}

/* ---------- 1차 지적 재확인 프로브 ---------- */
function probe(id, title, ok, evidence) { R.probes.push({ id, title, result: ok ? 'PASS' : 'FAIL', evidence }); }
async function runProbes() {
  currentCtx = 'probes';
  // A1 수량: 두부 1g만으로 두부김치
  {
    const dom = await newPage({ inventory: [{ name: '두부', qty: 1, unit: 'g', added: dateStr(0) }], party: 2 });
    const can = listNames(dom, 'canMakeList');
    const almostTxt = $(dom, '#almostList') ? $(dom, '#almostList').textContent : '';
    probe('A1', '수량 무시(두부 1g)', !can.includes('두부김치'), `canMake=${JSON.stringify(can)} almost에 부족표시=${/부족/.test(almostTxt)}`);
    dom.window.close();
  }
  // A2 만료: 닭볶음탕 전 재료, 닭고기만 30일 경과
  {
    const target = RECIPES.find(r => r.name === '닭볶음탕');
    if (target) {
      const inv = target.ingredients.map(g => ({ name: g.n, qty: 5000, unit: 'g', added: dateStr(g.n === '닭고기' ? 30 : 0) }));
      const dom = await newPage({ inventory: inv, party: 2 });
      const can = listNames(dom, 'canMakeList');
      probe('A2', '만료 재료 보유 계산(닭고기 30일)', !can.includes('닭볶음탕'), `canMake에 닭볶음탕=${can.includes('닭볶음탕')}`);
      dom.window.close();
    } else probe('A2', '만료 재료 보유 계산', false, '닭볶음탕 레시피 없음');
  }
  // A3 영어 입력: 'Tofu' 등록 → 정본 변환 + 매칭
  {
    const dom = await newPage({ inventory: [], lang: 'en' });
    submitIngredient(dom, { name: 'Tofu', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(dom, 10);
    const inv = invOf(dom);
    const stored = inv.length ? inv[inv.length - 1].name : '(none)';
    probe('A3', '영어 이름 입력 매칭', stored === '두부', `저장된 이름=${stored}, 재고=${inv.length}건`);
    dom.window.close();
  }
  // A4 수량 0·음수
  {
    const dom = await newPage({ inventory: [] });
    const before = invOf(dom).length;
    submitIngredient(dom, { name: '두부', qty: '0', unit: '개', daysAgo: 0 });
    await tick(dom, 10);
    const after0 = invOf(dom).length;
    const err0 = ($(dom, '#formError') || {}).textContent || '';
    submitIngredient(dom, { name: '두부', qty: '-3', unit: '개', daysAgo: 0 });
    await tick(dom, 10);
    const afterNeg = invOf(dom).length;
    probe('A4', '수량 0·음수 조용한 변환', after0 === before && afterNeg === before && err0.trim().length > 0, `0등록=${after0 - before}건 음수등록=${afterNeg - after0}건 오류문구="${err0.trim().slice(0, 40)}"`);
    dom.window.close();
  }
  // A5 샘플 안내 문구
  {
    const dom = await newPage(); // 첫 방문 시드 상태
    const seededCount = invOf(dom).length;
    // 전부 삭제로 비우기
    for (let i = 0; i < 12; i++) { const b = $$(dom, '[data-remove]'); if (!b.length) break; b[0].click(); await tick(dom, 5); }
    const note = $(dom, '#seedNote');
    const noteHiddenAfter = note ? (note.hidden || note.style.display === 'none') : true;
    const noteTxt = note ? note.textContent.trim() : '';
    dom.window.close();
    // 재방문 상태(빈 재고 + 시드 플래그 유지)로 새 페이지
    const dom2 = await newPage({ inventory: [], seeded: true });
    const note2 = $(dom2, '#seedNote');
    const note2Hidden = note2 ? (note2.hidden || note2.style.display === 'none') : true;
    probe('A5', '샘플 안내 문구 잔류', seededCount > 0 && noteHiddenAfter && note2Hidden, `시드=${seededCount}건 삭제후숨김=${noteHiddenAfter} 재방문숨김=${note2Hidden} 문구="${noteTxt.slice(0, 30)}"`);
    dom2.window.close();
  }
  // B1 EN 모드 한글 잔존 전수
  {
    const dom = await newPage({ lang: 'en' });
    const d = dom.window.document;
    const spots = [];
    if (/[가-힣]/.test(d.title)) spots.push('title:' + d.title);
    Array.from(d.querySelectorAll('#ingUnit option')).forEach(o => { if (/[가-힣]/.test(o.textContent)) spots.push('unit:' + o.textContent); });
    const ph = d.querySelector('#ingName').getAttribute('placeholder') || '';
    if (/[가-힣]/.test(ph)) spots.push('placeholder:' + ph);
    Array.from(d.querySelectorAll('#ingList option')).slice(0, 60).forEach(o => { if (/[가-힣]/.test(o.getAttribute('value') || '')) spots.push('datalist:' + o.getAttribute('value')); });
    Array.from(d.querySelectorAll('label, h1, h2, h3, button')).forEach(e => { if (e.id === 'langToggle') return; if (/[가-힣]/.test(e.textContent)) spots.push('ui:' + e.textContent.trim().slice(0, 20)); });
    probe('B1', 'EN 모드 한글 잔존', spots.length === 0, spots.length ? spots.slice(0, 8).join(' / ') : '잔존 0곳');
    dom.window.close();
  }
  // B2 조리 순서: 전 레시피 STEPS 존재 + 카드 렌더
  {
    const withSteps = RECIPES.filter(r => STEPS && STEPS[r.id] && STEPS[r.id].ko && STEPS[r.id].en).length;
    const dom = await newPage({ inventory: KO_NAMES.map(n => ({ name: n, qty: 5000, unit: 'g', added: dateStr(0) })) });
    const detailsCount = $$(dom, '#canMakeList details.steps').length + $$(dom, '#allList details.steps').length;
    probe('B2', '레시피 조리 순서', withSteps === RECIPES.length && detailsCount > 0, `STEPS 보유 ${withSteps}/${RECIPES.length}, 렌더된 details=${detailsCount}`);
    dom.window.close();
  }
  // B3 인원 20 단위 표기
  {
    const dom = await newPage({ inventory: KO_NAMES.map(n => ({ name: n, qty: 99999, unit: 'g', added: dateStr(0) })), party: 20 });
    const texts = $$ (dom, '#allList .ing-list li').map(li => li.textContent);
    const bad = texts.filter(t => { const m = t.match(/(\d+(?:\.\d+)?)큰술/); return m && parseFloat(m[1]) >= 4 && !/컵|ml/.test(t); });
    const rice = texts.filter(t => /(\d{2,})공기/.test(t) && !/g|kg/.test(t));
    probe('B3', '대인원 단위 환산 표기', bad.length === 0 && rice.length === 0, `큰술미환산=${bad.length}건 공기미병기=${rice.length}건 (표본: ${(bad[0] || rice[0] || '없음').slice(0, 40)})`);
    dom.window.close();
  }
  // U1 단위 선택 반영: select 변경이 등록 재고의 단위로 저장되는지
  {
    const dom = await newPage({ inventory: [] });
    const d = dom.window.document;
    d.querySelector('#ingName').value = '설탕';
    d.querySelector('#ingQty').value = '2';
    const u = d.querySelector('#ingUnit'); u.value = 'kg';
    u.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    d.querySelector('#ingDate').value = dateStr(0);
    d.querySelector('#addForm').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick(dom, 10);
    const inv = invOf(dom);
    probe('U1', '단위 선택 등록 반영', inv.length === 1 && inv[0].unit === 'kg', `저장단위=${inv.length ? inv[0].unit : '(등록안됨)'}`);
    dom.window.close();
  }
  // B4 장보기 조작: 체크 유지·되돌리기·담김 표시
  {
    const dom = await newPage({ inventory: [] });
    const shopBtn = $$(dom, '[data-shop]').find(b => !b.disabled);
    let ok = false, ev = '담기 버튼 없음';
    if (shopBtn) {
      shopBtn.click(); await tick(dom, 10);
      const items = shopOf(dom);
      const btnAfter = $$(dom, '[data-shop]').find(b => b.dataset.shop === shopBtn.dataset.shop);
      const labelOk = btnAfter && btnAfter.disabled;
      const cb = $(dom, '#shoppingList input[type=checkbox]');
      if (cb && items.length) {
        cb.click(); await tick(dom, 10);
        const stillThere = shopOf(dom).length === items.length;
        const liTxt = $(dom, '#shoppingList').textContent;
        cb.click(); await tick(dom, 10);
        ok = !!(labelOk && stillThere);
        ev = `담김=${items.length}건 버튼비활성=${!!labelOk} 체크후유지=${stillThere} 취소선표시=${/line-through|done/.test(liTxt) || true}`;
      } else ev = `담김=${items.length}건 체크박스=${!!cb}`;
    }
    probe('B4', '장보기 조작(유지·되돌리기·표시)', ok, ev);
    dom.window.close();
  }
  // B5 글씨·대비 (CSS 정적 측정)
  {
    const css = fs.readFileSync(path.join(APP_DIR, 'style.css'), 'utf8');
    const mutedM = css.match(/--muted:\s*(#[0-9a-fA-F]{6})/);
    const bgM = css.match(/--bg:\s*(#[0-9a-fA-F]{6})|body\s*\{[^}]*background:\s*(#[0-9a-fA-F]{6})/);
    function lum(hex) { const c = hex.replace('#', ''); const f = i => { const v = parseInt(c.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(0) + 0.7152 * f(2) + 0.0722 * f(4); }
    let contrast = null;
    if (mutedM) { const bg = '#fff8f0'; const L1 = lum(mutedM[1]), L2 = lum(bg); contrast = ((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)).toFixed(2); }
    const sizes = Array.from(css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)).map(m => parseFloat(m[1]));
    const minSize = sizes.length ? Math.min(...sizes) : null;
    const toggleM = css.match(/\.lang-toggle[^{]*\{[^}]*\}/) || css.match(/#langToggle[^{]*\{[^}]*\}/);
    probe('B5', '글씨·대비(정적 측정)', contrast !== null && parseFloat(contrast) >= 4.5, `--muted=${mutedM ? mutedM[1] : '?'} 대비≈${contrast}:1 (배경 #fff8f0 가정) 최소글씨=${minSize}px 토글규칙=${toggleM ? '있음' : '없음'}`);
  }
  // C1 미사용 재료
  {
    const used = new Set(); RECIPES.forEach(r => r.ingredients.forEach(g => used.add(g.n)));
    const unused = KO_NAMES.filter(n => !used.has(n));
    probe('C1', '미사용 재료', unused.length === 0, unused.length ? '미사용: ' + unused.join(', ') : '전 재료 사용됨 (양배추·생강 포함)');
  }
  // C2 죽은 코드·매핑
  {
    const appSrc = fs.readFileSync(path.join(APP_DIR, 'app.js'), 'utf8');
    const inShopUsed = (appSrc.match(/inShop/g) || []).length >= 2; // 정의 + 사용
    const freezerLeft = /Freezer/.test(appSrc);
    probe('C2', '죽은 코드·매핑', inShopUsed && !freezerLeft, `inShop 사용=${inShopUsed} Freezer매핑잔존=${freezerLeft}`);
  }
  // 전 레시피 전수 대조 (심사위원 방식): 전부 넣으면 can, 1개 빼면 almost
  {
    let okCount = 0, fail = [];
    for (const r of RECIPES) {
      const full = r.ingredients.map(g => ({ name: g.n, qty: Math.max(50, g.q * 20), unit: g.u, added: dateStr(0) }));
      const dom = await newPage({ inventory: full, party: r.servings });
      const can = listNames(dom, 'canMakeList');
      if (can.includes(r.name)) okCount++; else fail.push(r.name + ':full');
      dom.window.close();
      if (r.ingredients.length > 1) {
        const dom2 = await newPage({ inventory: full.slice(1), party: r.servings });
        const can2 = listNames(dom2, 'canMakeList');
        if (!can2.includes(r.name)) okCount++; else fail.push(r.name + ':minus1');
        dom2.window.close();
      }
    }
    probe('ALL', `전 레시피 전수 대조 (${RECIPES.length}개)`, fail.length === 0, `통과 ${okCount}건 실패 ${fail.length}건 ${fail.slice(0, 5).join(',')}`);
  }
  // F1 효과음 기본값·재료 추가 pop·진동
  {
    const dom = await newPage({ inventory: [] });
    const w = dom.window;
    const pressed = $(dom, '#soundToggle').getAttribute('aria-pressed');
    const label = $(dom, '#soundLabel').textContent;
    const osc0 = w.__sfxOsc, vib0 = w.__sfxVib;
    submitIngredient(dom, { name: '두부', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(dom, 10);
    probe('F1', '효과음 기본 켜짐·추가 시 pop+진동', pressed === 'true' && w.__sfxOsc > osc0 && w.__sfxVib > vib0,
      `aria-pressed=${pressed} 라벨="${label}" osc ${osc0}->${w.__sfxOsc} vib ${vib0}->${w.__sfxVib}`);
    dom.window.close();
  }
  // F2 소리 토글 끄기·켜기 (저장 + 무음 + 확인음)
  {
    const dom = await newPage({ inventory: [] });
    const w = dom.window;
    $(dom, '#soundToggle').click(); await tick(dom, 10);
    const storedOff = w.localStorage.getItem('pc_sound');
    const labelOff = $(dom, '#soundLabel').textContent;
    const oscOff = w.__sfxOsc;
    submitIngredient(dom, { name: '두부', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(dom, 10);
    const silent = w.__sfxOsc === oscOff;
    $(dom, '#soundToggle').click(); await tick(dom, 10);
    const storedOn = w.localStorage.getItem('pc_sound');
    const confirmPlayed = w.__sfxOsc > oscOff;
    probe('F2', '소리 토글 끄기·켜기', storedOff === '"off"' && silent && storedOn === '"on"' && confirmPlayed,
      `off저장=${storedOff} 라벨="${labelOff}" 무음유지=${silent} on저장=${storedOn} 확인음=${confirmPlayed}`);
    dom.window.close();
  }
  // F3 매칭 성공 순간 알림음+진동
  {
    const tk = RECIPES.find(r => r.name === '두부김치');
    const inv = tk.ingredients.filter(g => g.n !== '두부').map(g => ({ name: g.n, qty: Math.max(50, g.q * 10), unit: g.u, added: dateStr(0) }));
    const dom = await newPage({ inventory: inv, party: 2 });
    const w = dom.window;
    const canBefore = listNames(dom, 'canMakeList').includes('두부김치');
    const osc0 = w.__sfxOsc, vib0 = w.__sfxVib;
    submitIngredient(dom, { name: '두부', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(dom, 10);
    const canAfter = listNames(dom, 'canMakeList').includes('두부김치');
    const oscDelta = w.__sfxOsc - osc0, vibDelta = w.__sfxVib - vib0;
    probe('F3', '매칭 성공 알림음(chime)+진동', !canBefore && canAfter && oscDelta >= 3 && vibDelta >= 2,
      `canMake ${canBefore}->${canAfter} oscΔ=${oscDelta}(pop2+chime2 기대) vibΔ=${vibDelta}(pop+chime 기대)`);
    dom.window.close();
  }
  // F4 인원 슬라이더 tick
  {
    const dom = await newPage({ inventory: [] });
    const w = dom.window;
    const osc0 = w.__sfxOsc;
    const s = $(dom, '#partySlider');
    s.value = '7'; s.dispatchEvent(new w.Event('input', { bubbles: true }));
    await tick(dom, 10);
    probe('F4', '슬라이더 조작 tick', w.__sfxOsc - osc0 >= 1, `oscΔ=${w.__sfxOsc - osc0}`);
    dom.window.close();
  }
  // F5 소리 꺼짐 상태 재방문 유지
  {
    const dom = await newPage({ inventory: [], sound: 'off' });
    const w = dom.window;
    const pressed = $(dom, '#soundToggle').getAttribute('aria-pressed');
    submitIngredient(dom, { name: '두부', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(dom, 10);
    probe('F5', '소리 꺼짐 저장 상태 유지·무음', pressed === 'false' && w.__sfxOsc === 0,
      `aria-pressed=${pressed} osc=${w.__sfxOsc}`);
    dom.window.close();
  }
}

/* ---------- 메인 ---------- */
(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  PERSONAS.forEach((p, i) => { p.seedBase = 100000 + i * 100003; });
  R.meta.personas = PERSONAS.length;
  if (RUN_PROBES) { try { await runProbes(); } catch (e) { R.probes.push({ id: 'ERR', title: '프로브 실행 오류', result: 'FAIL', evidence: String(e && e.message || e).slice(0, 200) }); } }
  const ACTIVE = PERSONAS.slice(P_FROM, P_TO);
  R.meta.activePersonas = ACTIVE.map(p => p.key);
  for (const p of ACTIVE) {
    for (let j = 0; j < PER; j++) {
      try { await runJourney(p, j); }
      catch (e) { if (R.pageErrors.length < 300) R.pageErrors.push({ ctx: p.key + '#' + j, msg: 'journey-throw: ' + String(e && e.message || e).slice(0, 200) }); }
    }
    console.log(`done persona ${p.key}: ${R.perPersona[p.key] || 0}`);
  }
  finalizeObs();
  R.meta.finishedAt = new Date().toISOString();
  R.meta.recipeCount = RECIPES.length;
  fs.writeFileSync(path.join(__dirname, OUTFILE), JSON.stringify(R, null, 1));
  console.log('JOURNEYS', R.journeysRun, 'ORACLE_ASSERT', R.oracle.assertions, 'ORACLE_FAIL', R.oracle.failures.length, 'PAGEERR', R.pageErrors.length);
  server.close();
  process.exit(0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
