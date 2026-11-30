'use strict';
/* Party Cauldron 회귀 스위트 — 2026-11-14 일일 로그에 기록된 39건 사양을 재구성한 것.
 * (원본 스크립트 파일이 보존돼 있지 않아, 기록된 케이스 목록 그대로 시나리오를 다시 짰다.)
 * 실행: 워크스테이션 로컬, node + jsdom. APP_DIR 환경변수로 대상 앱 폴더 지정.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');

const APP_DIR = process.env.APP_DIR || path.join(__dirname, 'app');
const PORT = 8933;

const dataSrc = fs.readFileSync(path.join(APP_DIR, 'data.js'), 'utf8');
const dctx = {}; vm.createContext(dctx);
const DATA = vm.runInContext(dataSrc + '\n;({ RECIPES, SHELF_LIFE, STEPS })', dctx);
const RECIPES = DATA.RECIPES, SHELF = DATA.SHELF_LIFE, STEPS = DATA.STEPS;
const EN_OF = n => SHELF[n].en || n;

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
      // 효과음·진동 스텁: 새 코드 경로가 실제로 실행되게 하고 호출 횟수를 센다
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
          else ls.setItem('pc_lang', JSON.stringify('ko')); // 기준선 고정 (2026-11-29 수리): 이 스위트의 케이스는 한국어 표면 기준으로 작성됐다. 앱 기본 언어가 영어로 바뀐 뒤에도 케이스가 현행 표면을 지키도록, 언어를 명시하지 않은 케이스는 한국어로 고정한다. 언어를 명시한 케이스(EN 모드 검사)는 그 값을 그대로 쓴다.
          if (state.sound !== undefined) ls.setItem('pc_sound', JSON.stringify(state.sound));
          if (state.seeded !== undefined) ls.setItem('pc_seeded', JSON.stringify(state.seeded));
          else if (state.inventory !== undefined) ls.setItem('pc_seeded', 'true');
        } catch (e) {}
      } else {
        try { w.localStorage.setItem('pc_lang', JSON.stringify('ko')); } catch (e) {}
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
function shopOf(dom) { try { return JSON.parse(dom.window.localStorage.getItem('pc_shopping') || '[]'); } catch (e) { return []; } }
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
function fullInv(recipe, mult) {
  return recipe.ingredients.map(g => ({ name: g.n, qty: Math.max(50, g.q * (mult || 20)), unit: g.u, added: dateStr(0) }));
}

/* ---------- 케이스 실행 ---------- */
const results = [];
async function CASE(id, title, fn) {
  let ok = false, ev = '';
  try { const r = await fn(); ok = !!r.ok; ev = r.ev || ''; }
  catch (e) { ok = false; ev = 'throw: ' + String(e && e.message || e).slice(0, 160); }
  results.push({ id, title, ok, ev });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${title}  — ${ev}`);
}
const TOFU_KIMCHI_BASE = [
  { name: '김치', qty: 1000, unit: 'g', added: dateStr(0) },
  { name: '돼지고기', qty: 1000, unit: 'g', added: dateStr(0) },
  { name: '대파', qty: 10, unit: '대', added: dateStr(0) },
  { name: '참기름', qty: 100, unit: '큰술', added: dateStr(0) },
];

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));

  /* A1 — 수량 매칭 */
  await CASE('A1-1', '두부 1g으로는 두부김치 불가', async () => {
    const dom = await newPage({ inventory: TOFU_KIMCHI_BASE.concat([{ name: '두부', qty: 1, unit: 'g', added: dateStr(0) }]), party: 2 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: !can.includes('두부김치'), ev: `canMake=${JSON.stringify(can)}` };
  });
  await CASE('A1-2', '두부 1g이면 almost에 부족 표시', async () => {
    const dom = await newPage({ inventory: TOFU_KIMCHI_BASE.concat([{ name: '두부', qty: 1, unit: 'g', added: dateStr(0) }]), party: 2 });
    const cards = $$(dom, '#almostList article');
    const card = cards.find(c => c.querySelector('h4').textContent.includes('두부김치'));
    const ok = !!card && /부족/.test(card.textContent); const ev = card ? card.textContent.replace(/\s+/g, ' ').slice(0, 80) : '카드 없음';
    dom.window.close(); return { ok, ev };
  });
  await CASE('A1-3', '두부 300g이면 두부김치 가능', async () => {
    const dom = await newPage({ inventory: TOFU_KIMCHI_BASE.concat([{ name: '두부', qty: 300, unit: 'g', added: dateStr(0) }]), party: 2 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: can.includes('두부김치'), ev: `canMake=${JSON.stringify(can)}` };
  });
  await CASE('A1-4', '두부 1모 환산으로 두부김치 가능', async () => {
    const dom = await newPage({ inventory: TOFU_KIMCHI_BASE.concat([{ name: '두부', qty: 1, unit: '모', added: dateStr(0) }]), party: 2 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: can.includes('두부김치'), ev: `canMake=${JSON.stringify(can)}` };
  });
  await CASE('A1-5', '인원 20 배율에서는 두부 300g 부족 판정', async () => {
    const inv = [
      { name: '김치', qty: 10000, unit: 'g', added: dateStr(0) },
      { name: '돼지고기', qty: 10000, unit: 'g', added: dateStr(0) },
      { name: '대파', qty: 100, unit: '대', added: dateStr(0) },
      { name: '참기름', qty: 1000, unit: '큰술', added: dateStr(0) },
      { name: '두부', qty: 300, unit: 'g', added: dateStr(0) },
    ];
    const dom = await newPage({ inventory: inv, party: 20 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: !can.includes('두부김치'), ev: `canMake에 두부김치=${can.includes('두부김치')}` };
  });

  /* A2 — 만료 제외 */
  const dak = RECIPES.find(r => r.name === '닭볶음탕');
  await CASE('A2-1', '만료된 닭고기는 보유로 계산하지 않음', async () => {
    const inv = dak.ingredients.map(g => ({ name: g.n, qty: Math.max(50, g.q * 20), unit: g.u, added: dateStr(g.n === '닭고기' ? 30 : 0) }));
    const dom = await newPage({ inventory: inv, party: 4 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: !can.includes('닭볶음탕'), ev: `canMake에 닭볶음탕=${can.includes('닭볶음탕')}` };
  });
  await CASE('A2-2', '만료+신선 혼합 시 신선분만으로 판정', async () => {
    const inv = dak.ingredients.map(g => ({ name: g.n, qty: Math.max(50, g.q * 20), unit: g.u, added: dateStr(0) }));
    inv.push({ name: '닭고기', qty: 5000, unit: 'g', added: dateStr(30) });
    const dom = await newPage({ inventory: inv, party: 4 });
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: can.includes('닭볶음탕'), ev: `canMake에 닭볶음탕=${can.includes('닭볶음탕')}` };
  });

  /* A3 — 영어 입력 */
  await CASE('A3-1', "영어 이름 'Tofu' 입력 → 정본 '두부'로 저장", async () => {
    const dom = await newPage({ inventory: [], lang: 'en' });
    submitIngredient(dom, { name: 'Tofu', qty: '300', unit: 'g', daysAgo: 0 });
    await tick(10);
    const inv = invOf(dom); dom.window.close();
    return { ok: inv.length === 1 && inv[0].name === '두부', ev: `저장=${inv.length ? inv[0].name : '(없음)'}` };
  });
  await CASE('A3-2', '영어 이름만으로 입력해도 매칭 동작', async () => {
    const dom = await newPage({ inventory: [], lang: 'en', party: 2 });
    const tk = RECIPES.find(r => r.name === '두부김치');
    for (const g of tk.ingredients) submitIngredient(dom, { name: EN_OF(g.n), qty: String(Math.max(50, g.q * 10)), unit: g.u, daysAgo: 0 });
    await tick(10);
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: can.includes(tk.en), ev: `canMake=${JSON.stringify(can)}` };
  });
  await CASE('A3-3', '구버전 영어 이름 저장분 마이그레이션', async () => {
    const dom = await newPage({ inventory: [{ name: 'Tofu', qty: 300, unit: 'g', added: dateStr(0) }] });
    const inv = invOf(dom); dom.window.close();
    return { ok: inv.length === 1 && inv[0].name === '두부', ev: `변환후=${inv.length ? inv[0].name : '(없음)'}` };
  });

  /* B1 — EN 모드 한글 0 (5개 지점) */
  async function enPage() { return newPage({ lang: 'en' }); }
  await CASE('B1-1', 'EN 제목 한글 0', async () => {
    const dom = await enPage(); const t = dom.window.document.title; dom.window.close();
    return { ok: !/[가-힣]/.test(t), ev: t };
  });
  await CASE('B1-2', 'EN placeholder 한글 0', async () => {
    const dom = await enPage(); const ph = $(dom, '#ingName').getAttribute('placeholder') || ''; dom.window.close();
    return { ok: !/[가-힣]/.test(ph), ev: ph };
  });
  await CASE('B1-3', 'EN 단위 선택지 한글 0', async () => {
    const dom = await enPage(); const bad = $$(dom, '#ingUnit option').filter(o => /[가-힣]/.test(o.textContent)); dom.window.close();
    return { ok: bad.length === 0, ev: `한글 단위=${bad.length}개` };
  });
  await CASE('B1-4', 'EN 자동완성 한글 0', async () => {
    const dom = await enPage(); const bad = $$(dom, '#ingList option').filter(o => /[가-힣]/.test(o.getAttribute('value') || '')); dom.window.close();
    return { ok: bad.length === 0, ev: `한글 항목=${bad.length}개` };
  });
  await CASE('B1-5', 'EN 라벨·버튼 한글 0 (언어 토글 제외)', async () => {
    const dom = await enPage();
    const bad = $$(dom, 'label, h1, h2, h3, button').filter(e => e.id !== 'langToggle' && /[가-힣]/.test(e.textContent));
    const ev = bad.map(e => e.textContent.trim().slice(0, 20)).join(' / '); dom.window.close();
    return { ok: bad.length === 0, ev: ev || '잔존 0곳' };
  });

  /* A4 — 수량 오류 */
  for (const [id, title, qty] of [['A4-1', '수량 0은 안내 후 미등록', '0'], ['A4-2', '수량 음수는 안내 후 미등록', '-3'], ['A4-3', '수량 빈값은 안내 후 미등록', '']]) {
    await CASE(id, title, async () => {
      const dom = await newPage({ inventory: [] });
      submitIngredient(dom, { name: '두부', qty, unit: '개', daysAgo: 0 });
      await tick(10);
      const n = invOf(dom).length;
      const err = $(dom, '#formError'); const shown = err && !err.hidden && err.textContent.trim().length > 0;
      dom.window.close();
      return { ok: n === 0 && shown, ev: `등록=${n}건 문구표시=${shown}` };
    });
  }

  /* A5 — 샘플 안내 */
  await CASE('A5-1', '첫 방문에는 샘플 안내가 보임', async () => {
    const dom = await newPage();
    const note = $(dom, '#seedNote'); const visible = note && !note.hidden; dom.window.close();
    return { ok: !!visible, ev: `hidden=${note ? note.hidden : '?'}` };
  });
  await CASE('A5-2', '샘플 전부 삭제하면 안내가 사라짐', async () => {
    const dom = await newPage();
    for (let i = 0; i < 12; i++) { const b = $$(dom, '[data-remove]'); if (!b.length) break; b[0].click(); await tick(5); }
    const note = $(dom, '#seedNote'); const hidden = note && note.hidden; dom.window.close();
    return { ok: !!hidden, ev: `hidden=${note ? note.hidden : '?'}` };
  });
  await CASE('A5-3', '빈 재고 재방문에도 안내 숨김 유지', async () => {
    const dom = await newPage({ inventory: [], seeded: true });
    const note = $(dom, '#seedNote'); const hidden = note && note.hidden; dom.window.close();
    return { ok: !!hidden, ev: `hidden=${note ? note.hidden : '?'}` };
  });

  /* B2 — 조리 순서 */
  await CASE('B2-1', '전 레시피 조리 순서(한·영) 보유', async () => {
    const withSteps = RECIPES.filter(r => STEPS[r.id] && STEPS[r.id].ko && STEPS[r.id].en).length;
    return { ok: withSteps === RECIPES.length, ev: `${withSteps}/${RECIPES.length}` };
  });
  await CASE('B2-2', '전 카드 조리 순서 렌더 + 단계 3~6개', async () => {
    const dom = await newPage({ inventory: Object.keys(SHELF).map(n => ({ name: n, qty: 5000, unit: 'g', added: dateStr(0) })) });
    const details = $$(dom, '#allList details.steps');
    const counts = details.map(d => d.querySelectorAll('ol li').length);
    const inRange = counts.every(c => c >= 3 && c <= 6);
    dom.window.close();
    return { ok: details.length === RECIPES.length && inRange, ev: `details=${details.length} 단계범위=${Math.min(...counts)}~${Math.max(...counts)}` };
  });

  /* B3 — 단위 환산 표기 (인원 20) */
  async function bigPage() {
    return newPage({ inventory: Object.keys(SHELF).map(n => ({ name: n, qty: 99999, unit: 'g', added: dateStr(0) })), party: 20 });
  }
  await CASE('B3-1', '큰술 대량은 컵·ml로 환산 표기', async () => {
    const dom = await bigPage();
    const texts = $$(dom, '#allList .ing-list li').map(li => li.textContent);
    const cup = texts.some(t => /컵 \(\d+ml\)/.test(t));
    const bad = texts.filter(t => { const m = t.match(/(\d+(?:\.\d+)?)큰술/); return m && parseFloat(m[1]) >= 4 && !/컵|ml/.test(t); });
    dom.window.close();
    return { ok: cup && bad.length === 0, ev: `컵병기=${cup} 미환산=${bad.length}건` };
  });
  await CASE('B3-2', '쌀 공기는 무게 병기', async () => {
    const dom = await bigPage();
    const texts = $$(dom, '#allList .ing-list li').map(li => li.textContent);
    const rice = texts.filter(t => /공기/.test(t));
    const withW = rice.filter(t => /kg|g\)/.test(t));
    dom.window.close();
    return { ok: rice.length > 0 && withW.length === rice.length, ev: `공기표기=${rice.length}건 무게병기=${withW.length}건` };
  });
  await CASE('B3-3', 'g 대량은 kg 병기', async () => {
    const dom = await bigPage();
    const texts = $$(dom, '#allList .ing-list li').map(li => li.textContent);
    const kg = texts.some(t => /kg \(\d+g\)/.test(t));
    dom.window.close();
    return { ok: kg, ev: `kg병기 존재=${kg}` };
  });

  /* B4 — 장보기 조작 */
  {
    const dom = await newPage({ inventory: [] });
    let shopBtn = $$(dom, '[data-shop]').find(b => !b.disabled);
    const recipeId = shopBtn ? shopBtn.dataset.shop : null;
    await CASE('B4-1', '부족 재료 장보기 담기', async () => {
      if (!shopBtn) return { ok: false, ev: '담기 버튼 없음' };
      shopBtn.click(); await tick(10);
      return { ok: shopOf(dom).length >= 1, ev: `담김=${shopOf(dom).length}건` };
    });
    await CASE('B4-6', '담긴 레시피 버튼 비활성+라벨 변경', async () => {
      const after = $$(dom, '[data-shop]').find(b => b.dataset.shop === recipeId);
      const ok = !!after && after.disabled && /장보기 목록에 있음/.test(after.textContent);
      return { ok, ev: `disabled=${after ? after.disabled : '?'} label=${after ? after.textContent.trim() : '?'}` };
    });
    await CASE('B4-2', '장보기 체크해도 항목 유지+취소선', async () => {
      const cb = $(dom, '#shoppingList input[type=checkbox]');
      if (!cb) return { ok: false, ev: '체크박스 없음' };
      const before = shopOf(dom).length;
      cb.click(); await tick(10);
      const items = shopOf(dom);
      const doneSpan = $(dom, '#shoppingList .done');
      return { ok: items.length === before && items[0].done === true && !!doneSpan, ev: `유지=${items.length === before} done=${items.length ? items[0].done : '?'}` };
    });
    await CASE('B4-3', '장보기 체크 해제 되돌리기', async () => {
      const cb = $(dom, '#shoppingList input[type=checkbox]');
      if (!cb) return { ok: false, ev: '체크박스 없음' };
      cb.click(); await tick(10);
      const items = shopOf(dom);
      return { ok: items.length > 0 && items[0].done === false, ev: `done=${items.length ? items[0].done : '?'}` };
    });
    await CASE('B4-4', '장보기 항목별 삭제', async () => {
      const before = shopOf(dom).length;
      const del = $(dom, '[data-shop-del]');
      if (!del) return { ok: false, ev: '삭제 버튼 없음' };
      del.click(); await tick(10);
      return { ok: shopOf(dom).length === before - 1, ev: `${before}→${shopOf(dom).length}건` };
    });
    await CASE('B4-5', '장보기 목록 비우기', async () => {
      const b2 = $$(dom, '[data-shop]').find(b => !b.disabled);
      if (b2) { b2.click(); await tick(10); }
      $(dom, '#clearShopping').click(); await tick(10);
      const n = shopOf(dom).length;
      const emptyShown = /비어 있습니다/.test($(dom, '#shoppingList').textContent);
      return { ok: n === 0 && emptyShown, ev: `남음=${n}건 빈문구=${emptyShown}` };
    });
    dom.window.close();
  }

  /* 전수 대조 */
  await CASE('ALL-1', '전재료 보유 시 전 레시피 만들 수 있음 (47개)', async () => {
    let okCount = 0; const fail = [];
    for (const r of RECIPES) {
      const dom = await newPage({ inventory: fullInv(r), party: r.servings });
      if (listNames(dom, 'canMakeList').includes(r.name)) okCount++; else fail.push(r.name);
      dom.window.close();
    }
    return { ok: fail.length === 0, ev: `통과 ${okCount}/${RECIPES.length} 실패=${fail.slice(0, 3).join(',')}` };
  });
  await CASE('ALL-2', '재료 1개 제외 시 해당 레시피 제외 (47개)', async () => {
    let okCount = 0, total = 0; const fail = [];
    for (const r of RECIPES) {
      if (r.ingredients.length < 2) continue;
      total++;
      const dom = await newPage({ inventory: fullInv(r).slice(1), party: r.servings });
      if (!listNames(dom, 'canMakeList').includes(r.name)) okCount++; else fail.push(r.name);
      dom.window.close();
    }
    return { ok: fail.length === 0, ev: `통과 ${okCount}/${total} 실패=${fail.slice(0, 3).join(',')}` };
  });

  /* 시드·기본 동작 */
  await CASE('SEED-1', '첫 방문 시드 재료 8종 자동 적재', async () => {
    const dom = await newPage();
    const n = invOf(dom).length; dom.window.close();
    return { ok: n === 8, ev: `시드=${n}건` };
  });
  await CASE('SEED-2', '시드 상태로 두부김치 만들 수 있음', async () => {
    const dom = await newPage();
    const can = listNames(dom, 'canMakeList'); dom.window.close();
    return { ok: can.includes('두부김치'), ev: `canMake=${JSON.stringify(can)}` };
  });
  await CASE('P-1', '인원 슬라이더 변경이 안내·저장에 반영', async () => {
    const dom = await newPage();
    const s = $(dom, '#partySlider');
    s.value = '4'; s.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick(10);
    const note = $(dom, '#partyNote').textContent;
    const stored = dom.window.localStorage.getItem('pc_party');
    const val = $(dom, '#partyValue').textContent;
    dom.window.close();
    return { ok: stored === '4' && val === '4' && /4인분/.test(note), ev: `저장=${stored} 표시=${val} 안내="${note.slice(0, 30)}"` };
  });
  await CASE('L-1', '언어 토글 왕복 (한→영→한)', async () => {
    const dom = await newPage();
    $(dom, '#langToggle').click(); await tick(10);
    const enTitle = dom.window.document.title;
    $(dom, '#langToggle').click(); await tick(10);
    const koTitle = dom.window.document.title;
    dom.window.close();
    return { ok: /Integrated Kitchen/.test(enTitle) && /통합 주방/.test(koTitle), ev: `EN="${enTitle.slice(0, 30)}" KO="${koTitle.slice(0, 20)}"` };
  });
  await CASE('D-1', '재고 삭제가 목록에 반영', async () => {
    const dom = await newPage();
    const before = invOf(dom).length;
    const b = $$(dom, '[data-remove]')[0];
    b.click(); await tick(10);
    const after = invOf(dom).length;
    const rows = $$(dom, '#inventoryList .inv-item').length;
    dom.window.close();
    return { ok: after === before - 1 && rows === after, ev: `${before}→${after}건 DOM행=${rows}` };
  });

  /* BP — 양조 계획 (Brew Plan) 신규 기제 */
  async function brewRun(state, days) {
    const dom = await newPage(state);
    const input = $(dom, '#brewDays');
    input.value = String(days);
    $(dom, '#brewPlanBtn').click();
    await tick(10);
    const steps = $$(dom, '#brewSteps [data-brew-step]').map(li => li.getAttribute('data-recipe'));
    const wasteEl = $(dom, '#brewWasteCount');
    const waste = wasteEl ? Number(wasteEl.textContent) : NaN;
    const txt = $(dom, '#brewPlanResult') ? $(dom, '#brewPlanResult').textContent : '';
    dom.window.close();
    return { steps, waste, txt };
  }
  await CASE('BP-1', '양조 계획: 임박 재료(두부 잔여 1일) 레시피가 첫 단계', async () => {
    const inv = [
      { name: '두부', qty: 300, unit: 'g', added: dateStr(4) },
      { name: '김치', qty: 500, unit: 'g', added: dateStr(0) },
      { name: '돼지고기', qty: 500, unit: 'g', added: dateStr(0) },
      { name: '대파', qty: 10, unit: '대', added: dateStr(0) },
      { name: '참기름', qty: 100, unit: '큰술', added: dateStr(0) },
      { name: '계란', qty: 10, unit: '개', added: dateStr(0) },
      { name: '소금', qty: 100, unit: '작은술', added: dateStr(0) },
    ];
    const r = await brewRun({ inventory: inv, party: 2 }, 0);
    return { ok: r.steps[0] === 'tofu-kimchi', ev: `steps=${JSON.stringify(r.steps)}` };
  });
  await CASE('BP-2', '양조 계획: 파티 전 만료 재료는 어떤 단계에도 쓰지 않음', async () => {
    const dak2 = RECIPES.find(r => r.name === '닭볶음탕');
    const inv = dak2.ingredients.map(g => ({ name: g.n, qty: Math.max(50, g.q * 20), unit: g.u, added: dateStr(g.n === '닭고기' ? 1 : 0) }));
    const r = await brewRun({ inventory: inv, party: 4 }, 3);
    const chickenRecipes = ['dakbokkeumtang', 'samgyetang', 'chicken-steak', 'dakgalbi', 'dakjuk'];
    const usedChicken = r.steps.some(s => chickenRecipes.includes(s));
    return { ok: !usedChicken && r.waste >= 1, ev: `steps=${JSON.stringify(r.steps)} waste=${r.waste} 닭사용=${usedChicken}` };
  });
  await CASE('BP-3', '양조 계획: 예상 폐기 수 정확 (2건)', async () => {
    const inv = [
      { name: '두부', qty: 300, unit: 'g', added: dateStr(3) },
      { name: '상추', qty: 100, unit: 'g', added: dateStr(1) },
      { name: '김치', qty: 500, unit: 'g', added: dateStr(0) },
    ];
    const r = await brewRun({ inventory: inv, party: 2 }, 5);
    return { ok: r.waste === 2, ev: `waste=${r.waste} steps=${JSON.stringify(r.steps)}` };
  });
  await CASE('BP-4', '양조 계획: 빈 재고면 계획 0단계·폐기 0건', async () => {
    const r = await brewRun({ inventory: [], party: 2 }, 3);
    return { ok: r.steps.length === 0 && r.waste === 0, ev: `steps=${r.steps.length} waste=${r.waste}` };
  });
  await CASE('BP-5', '양조 계획: 인원 배율이 계획 성립을 바꿈', async () => {
    const inv = [
      { name: '두부', qty: 300, unit: 'g', added: dateStr(0) },
      { name: '김치', qty: 200, unit: 'g', added: dateStr(0) },
      { name: '돼지고기', qty: 100, unit: 'g', added: dateStr(0) },
      { name: '대파', qty: 1, unit: '대', added: dateStr(0) },
      { name: '참기름', qty: 1, unit: '큰술', added: dateStr(0) },
    ];
    const small = await brewRun({ inventory: inv, party: 2 }, 0);
    const big = await brewRun({ inventory: inv, party: 20 }, 0);
    return { ok: small.steps.includes('tofu-kimchi') && !big.steps.includes('tofu-kimchi'), ev: `2인=${JSON.stringify(small.steps)} 20인=${JSON.stringify(big.steps)}` };
  });
  await CASE('BP-6', '양조 계획: EN 모드 결과 영역 한글 0', async () => {
    const dom = await newPage({ inventory: TOFU_KIMCHI_BASE.concat([{ name: '두부', qty: 300, unit: 'g', added: dateStr(0) }]), party: 2, lang: 'en' });
    $(dom, '#brewDays').value = '0';
    $(dom, '#brewPlanBtn').click();
    await tick(10);
    const txt = $(dom, '#brewPlanResult').textContent;
    const head = $(dom, '#brewTitle').textContent;
    dom.window.close();
    return { ok: !/[가-힣]/.test(txt) && !/[가-힣]/.test(head), ev: `head="${head.trim()}" result="${txt.replace(/\s+/g, ' ').slice(0, 60)}"` };
  });

  const passed = results.filter(r => r.ok).length;
  console.log(`\nREGRESS ${passed}/${results.length} PASS · 페이지 오류 ${pageErrors.length}건`);
  if (pageErrors.length) console.log('PAGE ERRORS:', JSON.stringify(pageErrors.slice(0, 5)));
  fs.writeFileSync(path.join(__dirname, 'regress_results.json'), JSON.stringify({ passed, total: results.length, pageErrors, results }, null, 1));
  server.close();
  process.exit(passed === results.length && pageErrors.length === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
