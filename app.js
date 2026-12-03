'use strict';
const Q = window.QUESTIONS, T = window.TOPICS;
const BYID = {}; Q.forEach(q => BYID[q.id] = q);
const N_CLOSED = 25, N_OPEN = 5, DURATION = 20 * 60;
const MIX = { S: 16, M: 6, O: 3 };
const TYPE_LABEL = { S: 'Zaokruži jedan odgovor', M: 'Zaokruži sve točne odgovore', O: 'Poredaj ispravnim redoslijedom', T: 'Otvoreno pitanje – napiši odgovor' };
const LS_ATT = 'finakviz_attempts_v1', LS_CUR = 'finakviz_current_v1', LS_NAME = 'finakviz_name';
const app = document.getElementById('app');
let quiz = null, tick = null, selTopic = 'all', boardFilter = 'all', bankTopic = 'opce';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmtTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const fmtDate = t => new Date(t).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const loadAtt = () => { try { return JSON.parse(localStorage.getItem(LS_ATT)) || []; } catch (e) { return []; } };
const saveAtt = a => localStorage.setItem(LS_ATT, JSON.stringify(a));
const topicName = c => c === 'all' ? 'Sve teme' : (T[c] || c);

// ---------- ocjenjivanje otvorenih ----------
function norm(s) {
  s = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  let p; do { p = s; s = s.replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2'); } while (p !== s);
  s = s.replace(/(\d),(\d)/g, '$1.$2').replace(/\s+/g, ' ');
  return s;
}
function kwHit(text, kw) {
  const k = norm(kw).trim();
  if (/^[\d.]+$/.test(k)) {
    const re = new RegExp('(^|[^\\d.])' + k.replace(/\./g, '\\.') + '(?![\\d])');
    if (re.test(text)) return true;
    if (k.includes('.')) { // 4000 == 4000.00, 0.8 == 0.80
      const v = parseFloat(k);
      return (text.match(/\d+(?:\.\d+)?/g) || []).some(x => Math.abs(parseFloat(x) - v) < 1e-9);
    }
    return false;
  }
  return text.includes(k);
}
function gradeOpen(q, answer) {
  const t = ' ' + norm(answer || '') + ' ';
  const hits = q.k.map(g => g.some(kw => kwHit(t, kw)));
  return { hits, ok: hits.filter(Boolean).length >= q.n };
}
// Bodovanje kao na Moodleu: svako pitanje 1 bod, djelomično točni odgovori daju dio boda.
// M: svaki točan odabir +1/(broj točnih), svaki netočan odabir -1/(broj netočnih), min 0.
// O: "u odnosu na sljedeću stavku" – udio ispravno poredanih susjednih parova.
// T: udio pronađenih ključnih pojmova (potrebno n), max 1; ručna ocjena = 1 ili 0.
const r2 = x => Math.round(x * 100) / 100;
function pointsOf(item) {
  const q = BYID[item.id], r = item.resp;
  if (q.t === 'S') return r != null && r === q.a[0] ? 1 : 0;
  if (q.t === 'M') {
    if (!Array.isArray(r) || !r.length) return 0;
    const nC = q.a.length, nW = q.o.length - nC;
    const good = r.filter(x => q.a.includes(x)).length, bad = r.length - good;
    return r2(Math.max(0, good / nC - (nW ? bad / nW : 0)));
  }
  if (q.t === 'O') {
    if (!Array.isArray(r) || !item.touched) return 0;
    let ok = 0; for (let i = 0; i < r.length - 1; i++) if (r[i + 1] === r[i] + 1) ok++;
    return r2(ok / (r.length - 1));
  }
  if (q.t === 'T') {
    if (item.manual != null) return item.manual ? 1 : 0;
    const g = gradeOpen(q, r); return r2(Math.min(1, g.hits.filter(Boolean).length / q.n));
  }
  return 0;
}
const isCorrect = item => pointsOf(item) >= 1;
const sumPts = items => r2(items.reduce((s, it) => s + pointsOf(it), 0));
const scoreOf = att => sumPts(att.items);
const fp = x => Number(x).toFixed(2).replace('.', ',');

// ---------- sastavljanje kviza ----------
function buildQuiz(topic) {
  const used = new Set();
  const pick = (arr, n) => { const out = []; for (const q of shuffle(arr)) { if (out.length >= n) break; if (!used.has(q.id)) { used.add(q.id); out.push(q); } } return out; };
  const inT = q => topic === 'all' || q.c === topic;
  let closed = [];
  for (const t of ['S', 'M', 'O']) closed.push(...pick(Q.filter(q => q.t === t && inT(q)), MIX[t]));
  if (closed.length < N_CLOSED) closed.push(...pick(Q.filter(q => q.t !== 'T' && inT(q)), N_CLOSED - closed.length));
  if (closed.length < N_CLOSED) closed.push(...pick(Q.filter(q => q.t !== 'T'), N_CLOSED - closed.length));
  let open = pick(Q.filter(q => q.t === 'T' && inT(q)), N_OPEN);
  if (open.length < N_OPEN) open.push(...pick(Q.filter(q => q.t === 'T'), N_OPEN - open.length));
  closed = shuffle(closed);
  const items = [...closed, ...open].map(q => {
    const it = { id: q.id, resp: null };
    if (q.t === 'S' || q.t === 'M') it.perm = shuffle(q.o.map((_, i) => i));
    if (q.t === 'O') { let p; do { p = shuffle(q.o.map((_, i) => i)); } while (p.every((x, i) => x === i)); it.resp = p; it.touched = false; }
    if (q.t === 'M') it.resp = [];
    if (q.t === 'T') it.resp = '';
    return it;
  });
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), topic, name: '', start: Date.now(), end: Date.now() + DURATION * 1000, cur: 0, items };
}
const answered = it => { const q = BYID[it.id]; return q.t === 'S' ? it.resp != null : q.t === 'M' ? it.resp.length > 0 : q.t === 'O' ? it.touched : (it.resp || '').trim().length > 0; };
const persist = () => quiz && localStorage.setItem(LS_CUR, JSON.stringify(quiz));

// ---------- navigacija ----------
function go(v, arg) {
  clearInterval(tick);
  if (quiz && v !== 'quiz') { if (!confirmLeave()) { startTimer(); return; } }
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  window.scrollTo(0, 0);
  ({ home: viewHome, quiz: viewQuiz, result: viewResult, board: viewBoard, bank: viewBank })[v](arg);
}
function confirmLeave() {
  const ok = window.confirm('Kviz je u tijeku. Želiš li ga prekinuti? (Neće biti spremljen.)');
  if (ok) { quiz = null; localStorage.removeItem(LS_CUR); }
  return ok;
}

// ---------- početna ----------
function viewHome() {
  const name = localStorage.getItem(LS_NAME) || 'Maja';
  const atts = loadAtt();
  const best = atts.length ? Math.max(...atts.map(scoreOf)) : null;
  const topics = [['all', 'Sve teme', 'Nasumično iz cijele baze – kao na testu']].concat(Object.keys(T).map(c => [c, T[c], Q.filter(q => q.c === c).length + ' pitanja']));
  app.innerHTML = `
  <div class="card">
    <h1>Pripremi se za pismeni test 📝</h1>
    <p class="muted">Svaki kviz ima <b>30 pitanja</b> i traje <b>${DURATION / 60} minuta</b>: prvih 25 su zaokruživanje (jedan ili više točnih) i redoslijed, a zadnjih 5 su otvorenog tipa. Svako pitanje nosi <b>1 bod</b>; djelomično točni odgovori (npr. kod više točnih odgovora ili redoslijeda) donose dio boda, kao na Moodleu. Pitanja se biraju nasumično iz baze od <b>${Q.length}</b> pitanja.</p>
    <label class="small muted">Ime za ljestvicu</label>
    <input type="text" id="nm" value="${esc(name)}" maxlength="30">
  </div>
  <div class="card">
    <h2>Odaberi kviz</h2>
    <div class="grid">${topics.map(([c, n, s]) => `<button class="topic ${c === selTopic ? 'on' : ''}" onclick="selTopic='${c}';viewHome()">${esc(n)}<small>${esc(s)}</small></button>`).join('')}</div>
    <div class="row" style="margin-top:16px"><button class="btn" onclick="startQuiz()">Započni kviz – ${esc(topicName(selTopic))} ▶</button>
    ${best != null ? `<span class="muted small">Riješeno kvizova: ${atts.length} · najbolji rezultat: ${fp(best)}/30,00</span>` : ''}</div>
    <p class="small muted">Tematski kviz uzima što više pitanja iz odabrane teme, a ostatak nadopuni iz ostalih tema.</p>
  </div>
  ${atts.length ? `<div class="card"><h2>Zadnji pokušaji</h2>${attTable(atts.slice().sort((a, b) => b.date - a.date).slice(0, 5), false)}</div>` : ''}`;
}
function startQuiz() {
  const nm = (document.getElementById('nm').value || '').trim() || 'Anonimno';
  localStorage.setItem(LS_NAME, nm);
  quiz = buildQuiz(selTopic); quiz.name = nm; persist();
  go('quiz');
}

// ---------- kviz ----------
function startTimer() {
  clearInterval(tick);
  tick = setInterval(() => {
    const left = Math.max(0, Math.round((quiz.end - Date.now()) / 1000));
    const el = document.getElementById('tm');
    if (el) { el.textContent = '⏱ ' + fmtTime(left); el.classList.toggle('low', left <= 60); }
    if (left <= 0) { clearInterval(tick); alertTimeUp(); }
  }, 500);
}
function alertTimeUp() { finish(true); }
function viewQuiz() {
  if (!quiz) return go('home');
  const it = quiz.items[quiz.cur], q = BYID[it.id], i = quiz.cur;
  const left = Math.max(0, Math.round((quiz.end - Date.now()) / 1000));
  let body = '';
  if (q.t === 'S' || q.t === 'M') {
    body = it.perm.map(oi => {
      const sel = q.t === 'S' ? it.resp === oi : it.resp.includes(oi);
      return `<label class="opt ${sel ? 'sel' : ''}"><input type="${q.t === 'S' ? 'radio' : 'checkbox'}" name="o" ${sel ? 'checked' : ''} onchange="choose(${oi})"><span>${esc(q.o[oi])}</span></label>`;
    }).join('');
  } else if (q.t === 'O') {
    body = it.resp.map((oi, k) => `<div class="ord"><span class="n">${k + 1}.</span><span class="tx">${esc(q.o[oi])}</span>
      <button ${k === 0 ? 'disabled' : ''} onclick="mv(${k},-1)" aria-label="gore">▲</button><button ${k === it.resp.length - 1 ? 'disabled' : ''} onclick="mv(${k},1)" aria-label="dolje">▼</button></div>`).join('')
      + `<p class="small muted">Strelicama premjesti stavke. ${it.touched ? '✔ Odgovor zabilježen.' : '<button class="btn sec sm" onclick="it0()">Ovaj redoslijed je moj odgovor</button>'}</p>`;
  } else {
    body = `<textarea id="ta" placeholder="Upiši odgovor…" oninput="quiz.items[quiz.cur].resp=this.value;persist();dotsUpd()">${esc(it.resp)}</textarea>
    <p class="small muted">Odgovor se boduje prema ključnim pojmovima. Na kraju možeš usporediti s točnim odgovorom.</p>`;
  }
  app.innerHTML = `
  <div class="card">
    <div class="qbar"><b>${esc(topicName(quiz.topic))}</b><span id="tm" class="timer">⏱ ${fmtTime(left)}</span></div>
    <div class="dots" id="dots">${dotsHtml()}</div>
    <div><span class="tag ${q.t === 'T' ? 't' : ''}">${TYPE_LABEL[q.t]}</span><span class="small muted">${esc(T[q.c] || '')}</span></div>
    <div class="qtext">${i + 1}. ${esc(q.q)}</div>
    ${body}
    <div class="navq">
      <button class="btn sec" ${i === 0 ? 'disabled' : ''} onclick="jump(${i - 1})">◀ Prethodno</button>
      ${i < quiz.items.length - 1 ? `<button class="btn" onclick="jump(${i + 1})">Sljedeće ▶</button>` : `<button class="btn" onclick="trySubmit()">Predaj kviz ✔</button>`}
    </div>
  </div>
  <div class="row"><button class="btn sec sm" onclick="trySubmit()">Predaj kviz</button><span class="small muted">Odgovoreno: <span id="cnt">${quiz.items.filter(answered).length}</span>/30</span></div>`;
  startTimer();
}
function dotsHtml() { return quiz.items.map((it, k) => `<button class="dot ${answered(it) ? 'ans' : ''} ${k === quiz.cur ? 'cur' : ''} ${BYID[it.id].t === 'T' ? 'open' : ''}" onclick="jump(${k})">${k + 1}</button>`).join(''); }
function dotsUpd() { const d = document.getElementById('dots'); if (d) d.innerHTML = dotsHtml(); const c = document.getElementById('cnt'); if (c) c.textContent = quiz.items.filter(answered).length; }
function jump(k) { quiz.cur = k; persist(); viewQuiz(); window.scrollTo(0, 0); }
function choose(oi) {
  const it = quiz.items[quiz.cur], q = BYID[it.id];
  if (q.t === 'S') it.resp = oi; else { const s = new Set(it.resp); s.has(oi) ? s.delete(oi) : s.add(oi); it.resp = [...s]; }
  persist(); viewQuiz();
}
function mv(k, d) { const r = quiz.items[quiz.cur].resp; [r[k], r[k + d]] = [r[k + d], r[k]]; quiz.items[quiz.cur].touched = true; persist(); viewQuiz(); }
function it0() { quiz.items[quiz.cur].touched = true; persist(); viewQuiz(); }
function trySubmit() {
  const un = quiz.items.filter(x => !answered(x)).length;
  if (window.confirm(un ? `Bez odgovora je ${un} pitanja. Predati kviz?` : 'Predati kviz?')) finish(false);
}
function finish(timeUp) {
  clearInterval(tick);
  const used = Math.min(DURATION, Math.round((Date.now() - quiz.start) / 1000));
  const att = { id: quiz.id, name: quiz.name, topic: quiz.topic, date: Date.now(), dur: used, timeUp, items: quiz.items };
  att.score = scoreOf(att);
  const all = loadAtt(); all.push(att); saveAtt(all);
  quiz = null; localStorage.removeItem(LS_CUR);
  go('result', { id: att.id, fresh: true, timeUp });
}

// ---------- rezultat i pregled ----------
function viewResult(arg) {
  const all = loadAtt(); const att = all.find(a => a.id === arg.id);
  if (!att) return go('board');
  const sc = scoreOf(att), pct = Math.round(sc / 30 * 100);
  const closedOk = sumPts(att.items.slice(0, 25)), openOk = sumPts(att.items.slice(25));
  const rank = rankOf(att);
  const msg = pct >= 90 ? 'Odlično! 🌟' : pct >= 75 ? 'Vrlo dobro! 👏' : pct >= 60 ? 'Dobro – još malo ponavljanja.' : 'Ponovi gradivo i pokušaj opet 💪';
  app.innerHTML = `
  <div class="card">
    ${arg.timeUp ? '<p class="badge no">Vrijeme je isteklo – kviz je automatski predan.</p>' : ''}
    <div class="row" style="justify-content:space-between"><div><div class="muted small">${esc(att.name)} · ${esc(topicName(att.topic))} · ${fmtDate(att.date)}</div>
    <div class="score">${fp(sc)}/30,00 <span style="font-size:1.2rem">(${pct} %)</span></div><b>${msg}</b></div>
    <div class="muted small">Zatvorena: <b>${fp(closedOk)}/25,00</b><br>Otvorena: <b>${fp(openOk)}/5,00</b><br>Vrijeme: <b>${fmtTime(att.dur)}</b><br>Mjesto na ljestvici: <b>${rank}.</b></div></div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <div class="row"><button class="btn" onclick="selTopic='${att.topic}';go('home')">Novi kviz</button><button class="btn sec" onclick="go('board')">Ljestvica</button></div>
  </div>
  <div class="card"><h2>Pregled odgovora</h2>
  <div class="filters"><button class="btn sec sm" onclick="rvFilter('all')">Sva</button><button class="btn sec sm" onclick="rvFilter('no')">Netočna i djelomična</button><button class="btn sec sm" onclick="rvFilter('ok')">Samo točna</button></div>
  <div id="rvl">${att.items.map((it, k) => reviewItem(att, it, k)).join('')}</div></div>`;
}
function rvFilter(f) { document.querySelectorAll('#rvl .rv').forEach(e => e.style.display = f === 'all' || e.classList.contains(f) || (f === 'no' && e.classList.contains('part')) ? '' : 'none'); }
function reviewItem(att, it, k) {
  const q = BYID[it.id], pts = pointsOf(it), ok = pts >= 1, part = pts > 0 && !ok;
  let b = '';
  if (q.t === 'S' || q.t === 'M') {
    const r = q.t === 'S' ? (it.resp == null ? [] : [it.resp]) : it.resp;
    b = it.perm.map(oi => {
      const c = q.a.includes(oi), ch = r.includes(oi);
      const cls = c ? 'c' : ch ? 'w' : '';
      const mark = c && ch ? '✔ tvoj odgovor – točno' : c ? '✔ točan odgovor' : ch ? '✘ tvoj odgovor' : '';
      return `<div class="li ${cls}">${esc(q.o[oi])} ${mark ? `<span class="small">(${mark})</span>` : ''}</div>`;
    }).join('') + (r.length ? '' : '<div class="small muted">Bez odgovora.</div>');
  } else if (q.t === 'O') {
    b = `<div class="row" style="align-items:flex-start"><div style="flex:1;min-width:220px"><div class="small muted">Tvoj redoslijed${it.touched ? '' : ' (nije potvrđen)'}:</div>${it.resp.map((oi, n) => `<div class="li ${oi === n ? 'c' : 'x'}">${n + 1}. ${esc(q.o[oi])}</div>`).join('')}</div>
    <div style="flex:1;min-width:220px"><div class="small muted">Točan redoslijed:</div>${q.o.map((o, n) => `<div class="li c">${n + 1}. ${esc(o)}</div>`).join('')}</div></div>`;
  } else {
    const g = gradeOpen(q, it.resp);
    b = `<div class="small muted">Tvoj odgovor:</div><div class="ans">${esc(it.resp || '—')}</div>
    <div class="small muted">Točan odgovor:</div><div class="ans" style="background:var(--okbg)">${esc(q.m)}</div>
    <div class="small muted">Ključni pojmovi (potrebno ${q.n} od ${q.k.length}): ${q.k.map((gr, n) => `<span class="kw ${g.hits[n] ? 'y' : ''}">${esc(gr[0])}</span>`).join('')}</div>
    <div class="row" style="margin-top:8px"><span class="small muted">Automatska ocjena: ${fp(Math.min(1, g.hits.filter(Boolean).length / q.n))} boda${it.manual != null ? ' · ručno promijenjeno' : ''}</span>
    <button class="btn sec sm" onclick="override('${att.id}',${k})">${ok ? 'Označi kao netočno' : 'Priznaj kao točno'}</button></div>`;
  }
  return `<div class="rv ${ok ? 'ok' : part ? 'part' : 'no'}"><div class="h"><span>${k + 1}. ${esc(q.q)}</span><span class="badge ${ok ? 'ok' : part ? 'part' : 'no'}">${ok ? '✔ točno' : part ? '◐ djelomično točno' : '✘ netočno'} · ${fp(pts)}/1,00</span></div>
  <div class="small muted" style="margin:2px 0 6px">${TYPE_LABEL[q.t]} · ${esc(T[q.c] || '')}</div>${b}</div>`;
}
function override(id, k) {
  const all = loadAtt(); const att = all.find(a => a.id === id); const it = att.items[k];
  const now = isCorrect(it);
  it.manual = !now;
  att.score = scoreOf(att); saveAtt(all);
  const y = window.scrollY; viewResult({ id }); window.scrollTo(0, y);
}

// ---------- ljestvica ----------
function sortAtts(a) { return a.slice().sort((x, y) => scoreOf(y) - scoreOf(x) || x.dur - y.dur || x.date - y.date); }
function rankOf(att) { return sortAtts(loadAtt()).findIndex(a => a.id === att.id) + 1; }
function attTable(list, ranked) {
  const medal = ['🥇', '🥈', '🥉'];
  return `<div style="overflow-x:auto"><table><tr>${ranked ? '<th>#</th>' : ''}<th>Ime</th><th>Kviz</th><th>Bodovi</th><th>Vrijeme</th><th>Datum</th></tr>
  ${list.map((a, i) => { const s = scoreOf(a); return `<tr class="cl" onclick="go('result',{id:'${a.id}'})">${ranked ? `<td class="medal">${medal[i] || i + 1}</td>` : ''}<td><b>${esc(a.name)}</b></td><td>${esc(topicName(a.topic))}</td><td><b>${fp(s)}/30,00</b> <span class="muted small">${Math.round(s / 30 * 100)} %</span></td><td>${fmtTime(a.dur)}</td><td class="small">${fmtDate(a.date)}</td></tr>`; }).join('')}</table></div>
  <p class="small muted">Klikni na redak za pregled kviza (što je točno, što netočno).</p>`;
}
function viewBoard() {
  const atts = loadAtt();
  const used = ['all', ...Object.keys(T)].filter(c => c === 'all' || atts.some(a => a.topic === c));
  const list = sortAtts(boardFilter === 'all' ? atts : atts.filter(a => a.topic === boardFilter)).slice(0, 50);
  const avg = atts.length ? fp(atts.reduce((s, a) => s + scoreOf(a), 0) / atts.length) : '–';
  app.innerHTML = `<div class="card"><h1>🏆 Ljestvica</h1>
  <div class="row" style="margin-bottom:12px"><select onchange="boardFilter=this.value;viewBoard()">${used.map(c => `<option value="${c}" ${c === boardFilter ? 'selected' : ''}>${esc(c === 'all' ? 'Svi kvizovi' : topicName(c))}</option>`).join('')}</select>
  <span class="small muted">Pokušaja: ${atts.length} · prosjek: ${avg}/30,00</span></div>
  ${list.length ? attTable(list, true) : '<p class="muted">Još nema riješenih kvizova. Riješi prvi!</p>'}
  <p class="small muted">Poredak: više bodova, pa kraće vrijeme. Rezultati se spremaju u ovom pregledniku na ovom uređaju.</p>
  ${atts.length ? '<button class="btn sec sm" onclick="clearAll()">Obriši sve rezultate</button>' : ''}</div>`;
}
function clearAll() { if (window.confirm('Obrisati sve rezultate s ovog uređaja?')) { saveAtt([]); viewBoard(); } }

// ---------- baza pitanja (učenje) ----------
function viewBank() {
  const list = Q.filter(q => q.c === bankTopic);
  app.innerHTML = `<div class="card"><h1>📚 Baza pitanja</h1><p class="muted small">Sva pitanja s točnim odgovorima, po temama – za učenje.</p>
  <select onchange="bankTopic=this.value;viewBank()">${Object.keys(T).map(c => `<option value="${c}" ${c === bankTopic ? 'selected' : ''}>${esc(T[c])} (${Q.filter(q => q.c === c).length})</option>`).join('')}</select></div>
  <div class="card">${list.map((q, i) => {
    let a = q.t === 'S' || q.t === 'M' ? q.o.map((o, k) => q.a.includes(k) ? `<div class="li c">✔ ${esc(o)}</div>` : `<div class="li small muted">${esc(o)}</div>`).join('')
      : q.t === 'O' ? q.o.map((o, k) => `<div class="li c">${k + 1}. ${esc(o)}</div>`).join('')
      : `<div class="ans" style="background:var(--okbg)">${esc(q.m)}</div>`;
    return `<div class="rv"><div class="h"><span>${i + 1}. ${esc(q.q)}</span><span class="tag ${q.t === 'T' ? 't' : ''}">${q.t === 'S' ? '1 točan' : q.t === 'M' ? 'više točnih' : q.t === 'O' ? 'redoslijed' : 'otvoreno'}</span></div>${a}</div>`;
  }).join('')}</div>`;
}

// ---------- pokretanje ----------
window.addEventListener('beforeunload', e => { if (quiz) { e.preventDefault(); e.returnValue = ''; } });
(function init() {
  try { const c = JSON.parse(localStorage.getItem(LS_CUR)); if (c && c.items) { quiz = c; if (Date.now() >= quiz.end) { finish(true); return; } go('quiz'); return; } } catch (e) { }
  go('home');
})();
