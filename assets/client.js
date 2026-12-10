/* Hubzone Weightlifting e-Dziennik — panel klienta */
(function(){
"use strict";
const { el, S, toast } = HZ;
const app = document.getElementById("app");
/* trainer's preview of the first-start guide: index.html?podglad=instrukcja (nothing is saved) */
const PREVIEW = (() => { try { const u = new URL(location.href); if (u.searchParams.get("podglad") !== "instrukcja") return false;
  u.searchParams.delete("podglad"); history.replaceState(null, "", u.pathname + u.search + u.hash); return true; } catch(e){ return false; } })();
const C = { preview:PREVIEW, onb: PREVIEW ? 0 : undefined, appr:{}, plan:{}, session:null, profile:null, logs:[], loaded:false, tab:"today", authMode: HZ.inviteCode ? "guest" : "login", sel:null, drafts:{}, own:null, error:null };

function render(){ HZ.swap(app, view(), C.session && C.loaded && C.profile ? C.tab : "pre"); }
const draftsKey = () => "hz-drafts-" + (C.session ? C.session.user.id : "x");
const ownKey = () => "hz-own-" + (C.session ? C.session.user.id : "x");
/* remember the day when results were first typed into a training (only those typed on the training day can be completed later) */
const stampDrafts = () => { const today = HZ.todayISO();
  for (const d of Object.values(C.drafts || {})) if (d && !d.typedOn && d.st && Object.values(d.st).some(sets => (sets || []).some(x => x.reps != null))) d.typedOn = today; };
const saveDrafts = (() => { let t; return () => { stampDrafts(); clearTimeout(t); t = setTimeout(() => HZ.LS.set(draftsKey(), C.drafts), 400); pushDraft(); }; })();
/* unsent results go to the trainer as a draft (a few seconds after typing) */
const pushDraft = (() => { let t, last = ""; return () => { clearTimeout(t); t = setTimeout(async () => {
  if (!C.session || !C.profile) return; const w = S.workouts.find(x => x.id === currentId()); if (!w || isLocked(w)) return;
  const d = C.drafts[w.id]; if (!d) return; const entries = buildEntries(w, d); if (!entries.length) return;
  const row = { user_id:C.session.user.id, workout_id:w.id, date:w.date, title:w.title || "", fatigue:d.fatigue ?? null, note:(d.note || "").trim().slice(0,1000), entries, ...(painOf(d) ? { pain:painOf(d) } : {}) };
  const key = JSON.stringify(row); if (key === last) return;
  const saved = C.logs.find(l => l.workout_id === w.id);
  if (saved && JSON.stringify(saved.entries) === JSON.stringify(entries) && (saved.fatigue ?? null) === row.fatigue && (saved.note || "") === row.note) return;
  const { error } = await HZ.api.saveDraft({ ...row, saved_at:new Date().toISOString() }); if (!error) last = key; }, 4000); }; })();
const painOf = d => HZ.feat("pain", C.profile) && d && d.painOn && (d.pain || "").trim() ? d.pain.trim().slice(0, 200) : null;
const rirOn = () => HZ.feat("rir", C.profile);
const custom = () => !!(S.config.features && S.config.features.custom);
const tipFor = (w, st, exBase, mode) => HZ.secify(HZ.trainerTip(C.plan, C.logs, exBase.id, mode)
  || HZ.suggest(HZ.dropRejected(C.logs, C.appr), exBase.id, mode, custom() ? HZ.progEx(exBase, C.profile.progression) : exBase, w.id, rirOn() ? HZ.targetRir(w, st) : null, HZ.stRange(st)), HZ.isSec(st));
const isLocked = w => !!(S.config.features && S.config.features.requireStart) && w.open !== true;   // trainer's account too (results for clients go through the panel)

async function loadAll(){
  const uid = C.session.user.id;
  try {
    if (HZ.registering) await HZ.registering.catch(() => {});
    if (!C.session || C.session.user.id !== uid) return;
    const pr = await HZ.api.profile(uid); if (pr.error) throw pr.error;
    C.profile = pr.data;
    if (C.profile){
      const [lg] = await Promise.all([HZ.api.logsOf(uid), HZ.loadConfig(), HZ.loadWorkouts()]);
      if (lg.error) throw lg.error;
      C.logs = lg.data.sort((a,b) => (a.date||"").localeCompare(b.date||""));
      const pl = await HZ.api.planOf(uid); C.plan = pl.data || {};
      loadAbsent(uid);
      const ap = await HZ.api.approvalsOf(uid); C.appr = Object.fromEntries((ap.data || []).map(a => [a.id, a]));
      HZ.api.feedbackOf(uid).then(r => { C.feedback = Object.fromEntries((r.data || []).map(f => [f.id, f])); if (Object.keys(C.feedback).length) render(); });
      HZ.api.recordsOf(uid).then(r => { C.records = r.data || []; if (C.records.length && C.tab === "progress") render(); });
      if (HZ.feat("signups")) HZ.api.allSignups().then(r => { if (!r.error){ C.signups = r.data; render(); } });
      setTimeout(flushOutbox, 500);
      if (S.config.rankingEnabled) HZ.loadChampions().then(c => { if (c.length) render(); });
      HZ.applyHolo(); HZ.rirOn = rirOn();
      if (S.config.rankingEnabled && C.profile.consent && C.profile.consent.ranking) HZ.api.ranking().then(r => { if (!r.error){ C.rankRows = r.data; render(); } });
      const mr = await HZ.api.myRanking(uid);
      if (mr.data){ const { updatedAt, ...rest } = mr.data; C.rankKey = JSON.stringify(rest); } else C.rankKey = "none";
      setTimeout(syncRanking, 0);
    }
    C.error = null;
  } catch(e){ console.error(e); C.error = "Nie udało się wczytać danych. Sprawdź połączenie i odśwież stronę."; }
  C.drafts = HZ.LS.get(draftsKey()) || {}; C.own = HZ.LS.get(ownKey());
  for (const d of Object.values(C.drafts)) if (d && !d.typedOn && d.st && Object.values(d.st).some(sets => (sets || []).some(x => x.reps != null))) d.typedOn = "legacy";   // typed before this rule existed
  C.loaded = true; render();
}

function view(){
  if (!HZ.ready) return [header(), ...HZ.setupNeeded()];
  if (!C.session && !HZ.authKnown) return [header(), HZ.authWait(render)];
  if (!C.session && C.authMode === "guest") return [header(), el("div", { class:"auth" }, guestForm(), HZ.platform() !== "desktop" ? HZ.installCard(render, { compact:true }) : null), HZ.footer()];
  if (!C.session) return [header(), el("div", { class:"auth" },
    C.authMode === "login" ? el("div", { class:"card guest-cta" }, el("div", { class:"stack", style:"gap:2px" }, el("h3", { text:"Pierwszy raz na zajęciach?" }),
        el("span", { class:"small muted", text:"Wejdź jako gość: tylko imię, bez e-maila i hasła. Konto założysz później, wyniki zostaną." })),
      el("button", { class:"primary", onclick(){ C.authMode = "guest"; render(); }, text:"Wejdź jako gość" })) : null,
    HZ.authView({ mode:C.authMode, allowRegister:true, onMode: m => { C.authMode = m; render(); },
    sub: C.authMode === "register" ? (HZ.inviteCode ? "Kod klubu jest już wpisany z zaproszenia." : "Kod klubu dostaniesz od trenera na zajęciach.") : C.authMode === "login" ? "Masz już konto? Zaloguj się." : null }), HZ.platform() !== "desktop" ? HZ.installCard(render, { compact:true }) : null)];
  if (!C.loaded) return [header(), HZ.skeleton(3)];
  if (C.error) return [header(), el("div", { class:"empty" }, el("p", { text:C.error }), el("button", { onclick(){ C.loaded = false; render(); loadAll(); }, text:"Spróbuj ponownie" }))];
  if (!C.profile) return [header(), joinCard()];
  if ((C.onb != null && (C.preview || C.onbAccepted)) || (!C.profile.is_admin && (!HZ.consentOk(C.profile) || !onbDone() || C.onb != null))) return [onboarding()];
  return [header(), HZ.tabBar([["today","Dzisiejszy trening","Trening"],["progress","Postępy"], S.config.rankingEnabled ? ["ranking","Ranking miesięczny","Miesięczny"] : null, S.config.rankingEnabled ? ["fame","Tabela sezonu","Sezon"] : null, S.config.ownEnabled ? ["own","Trening własny","Własny"] : null, ["account","Konto"]].filter(Boolean), C.tab, k => { C.tab = k; render(); }), ...body(), HZ.footer()];
}
function header(){
  const wid = currentId(); const w = S.workouts.find(x => x.id === wid);
  const name = C.profile && C.profile.name; const n = C.logs.length;
  const out = el("header", { class:"top" }, HZ.brand());
  if (C.session && C.loaded && !C.error && C.profile && C.tab !== "today") return out;   // other sections: brand only, content starts higher
  if (C.session && C.loaded && !C.error) return el("div", { class:"stack", style:"gap:12px" }, out,
    el("div", { class:"hello" },
      el("span", { class:"eyebrow", text: w ? HZ.fmtDate(w.date, true) : "e-Dziennik" }),
      el("h1", { text: name ? `Cześć, ${name}` : "Cześć!" }),
      el("div", { class:"row" }, w ? el("span", { class:"badge", text:`Trening #${HZ.workoutNo(w.id)}` }) : null,
        C.profile && C.profile.guest ? el("span", { class:"chip", text:"Gość" }) : null,
        n ? el("span", { class:"small muted", text:`Masz już ${n} ${HZ.plural(n, "zapisany trening", "zapisane treningi", "zapisanych treningów")}` }) : null)),
    C.logs && C.logs.some(l => l.workout_id && !l.own) ? HZ.streakChip(C.logs) : null);
  return out;
}
function updateState(){
  const wid = currentId(); const w = S.workouts.find(x => x.id === wid); const d = w && C.drafts[w.id]; if (!d) return;
  for (const st of (w.stations || [])){ const n = document.querySelector(`[data-state="${st.id}"]`); if (!n) continue;
    const stt = stationState(w, st, d); n.textContent = stt.text; n.className = "state " + stt.kind;
    const b = n.nextElementSibling; if (b) b.className = stt.kind === "ok" ? "" : "primary"; }
  const old = document.getElementById("wprog"); if (old && C.progIds) old.replaceWith(progStrip(w, d, C.progIds));
}
/* after sending: what got better vs last time, attendance streak, place this month */
function summaryLines(w, entries){ const out = [], prevLogs = C.logs.filter(l => l.workout_id !== w.id);
  for (const e of entries){ const now = HZ.workEntry(e); if (!now) continue; const h = HZ.history(prevLogs, e.exId, w.id, e.type || "kg")[0]; if (!h) continue;
    const name = e.exName || (HZ.exById(e.exId) || {}).name || "";
    if ((e.type || "kg") === "kg"){ const a = Math.max(0, ...now.sets.map(s => typeof s.load === "number" ? s.load : 0)), b = Math.max(0, ...h.entry.sets.map(s => typeof s.load === "number" ? s.load : 0));
      if (a > b) out.push(`${name}: +${HZ.fmtKg(a - b)} kg (${HZ.fmtKg(a)} kg) 💪`); else if (a === b){ const r1 = now.sets.reduce((t, s) => t + (s.reps || 0), 0), r0 = h.entry.sets.reduce((t, s) => t + (s.reps || 0), 0); if (r1 > r0) out.push(`${name}: +${r1 - r0} powt. na tym samym ciężarze`); } }
    else if (e.type === "band"){ const rk = v => v === "none" ? 99 : HZ.bandIdx(v); const a = Math.max(...now.sets.map(s => rk(s.load))), b = Math.max(...h.entry.sets.map(s => rk(s.load)));
      if (a > b) out.push(`${name}: słabsza guma – ${a === 99 ? "bez gumy! 🦅" : HZ.bandName(now.sets.find(s => rk(s.load) === a).load)}`); } }
  const done = new Set(C.logs.map(l => l.workout_id).concat(w.id)); let run = 0; for (const x of HZ.sortedWorkouts().filter(x => x.date <= w.date).reverse()){ if (done.has(x.id)) run++; else break; }
  if (run >= 2) out.push(`${run} zajęcia z rzędu 🔥`);
  return out.slice(0, 5); }
/* progress through today's training: one segment per lift/station, tap → jump there */
function progStrip(w, d, ids){
  const sts = ids.map(id => (w.stations || []).find(s => s.id === id)).filter(Boolean), kinds = sts.map(st => stationState(w, st, d).kind);
  const ok = kinds.filter(k => k === "ok").length, typed = kinds.filter(k => k === "dirty").length, labels = HZ.stationLabels(HZ.orderStations(w.stations || []));
  return el("div", { class:"wprog" + (ok === sts.length ? " all" : ""), id:"wprog" },
    el("span", { class:"wprog-t", text: ok === sts.length ? "Wszystko zapisane ✓" : `Zapisane ${ok} z ${sts.length}` + (typed ? ` · ${typed} do zapisania` : "") }),
    el("div", { class:"wprog-bar" }, sts.map((st, i) => { const ex = HZ.exById(st.exId) || {};
      return el("button", { type:"button", class:"wseg " + kinds[i], title:ex.name || "", "aria-label":`${(labels[st.id] || "").split(" · ")[0]} ${ex.name || ""}: ${kinds[i] === "ok" ? "zapisane" : kinds[i] === "dirty" ? "do zapisania" : "puste"} – przejdź`,
        onclick(){ const n = document.getElementById("st-" + st.id); if (n) n.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block:"start" }); } }); })));
}
/* keep the screen on while the training of the day is open (phone lying next to the barbell) */
const wake = (() => { let lock = null, want = false;
  const get = async () => { if (!want || lock || !navigator.wakeLock || document.visibilityState !== "visible") return;
    try { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); } catch(e){ lock = null; } };
  document.addEventListener("visibilitychange", get);
  return on => { want = on; if (on) get(); else if (lock){ lock.release().catch(() => {}); lock = null; } }; })();
window.addEventListener("pagehide", () => { try { if (C.session) HZ.LS.set(draftsKey(), C.drafts); } catch(e){} });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && C.session) HZ.LS.set(draftsKey(), C.drafts); });

/* ---------- ranking ---------- */
async function syncRanking(){
  if (!S.config.rankingEnabled || !C.profile || !C.session) return;
  if (C.profile.is_admin){ if (C.rankKey !== "admin"){ C.rankKey = "admin"; await HZ.api.deleteRanking(C.session.user.id); } return; }   // trainers are not ranked
  const c = C.profile.consent || {};
  if (!c.ranking){ if (C.rankKey !== "none"){ C.rankKey = "none"; await HZ.api.deleteRanking(C.session.user.id); if (C.rankRows) loadRanking(); } return; }   // ranking only with consent
  const row = { name:C.profile.name || "", ...(C.profile.photo ? { photo:C.profile.photo } : {}), ...HZ.rankFull(C.logs, C.appr, c.health ? C.profile.bodyweight : null, C.profile.birthYear, C.profile.sex), hidden:false };
  const key = JSON.stringify(row); if (key === C.rankKey) return;
  const { error } = await HZ.api.saveRanking(C.session.user.id, { ...row, updatedAt:new Date().toISOString() });
  if (!error){ C.rankKey = key; if (C.rankRows) loadRanking(); }
}
async function loadRanking(){
  if (C.profile && C.profile.is_admin){   // trainer's account: recalculate everybody first (same as the trainer panel)
    const [u, l, ap] = await Promise.all([HZ.api.users(), HZ.api.allLogs(), HZ.api.allApprovals()]);
    if (!u.error && !l.error){ const res = await HZ.rebuildRanking({ users:u.data, logs:l.data, appr:Object.fromEntries(((ap && ap.data) || []).map(a => [a.id, a])) }); C.rankRows = res.rows; render(); return; }
  }
  const { data, error } = await HZ.api.ranking();
  C.rankRows = error ? [] : data; if (error) toast(HZ.dbError(error)); render();
}
/* this month's leaders on the start screen – visible on every class, tap opens the ranking */
function crown(){
  if (!S.config.rankingEnabled || !C.session) return null;
  if (!C.rankRows){ if (!C.rankLoading){ C.rankLoading = true; loadRanking().finally(() => { C.rankLoading = false; }); } return null; }
  return HZ.monthCrown(C.rankRows, C.session.user.id, key => { C.tab = "ranking"; HZ.rankMonth(key); render(); window.scrollTo(0, 0); });
}
function rankingTab(){
  if (!C.rankRows){ loadRanking(); return [HZ.skeleton(2)]; }
  const lack = [C.profile && C.profile.sex ? null : "płci", C.profile && C.profile.bodyweight ? null : "masy ciała"].filter(Boolean);
  const isAdmin = !!(C.profile && C.profile.is_admin);
  const prompt = lack.length && !isAdmin ? bwForm(`Brakuje: ${lack.join(" i ")}. Bez tego Twoje punkty siły są liczone „na oko” (średnia dla obu płci i 75 kg) i mogą być zaniżone – szczególnie u kobiet i lżejszych osób. Inni zobaczą tylko punkty, nie Twoją wagę.`) : null;
  const inRank = C.rankRows.some(r => r.id === C.session.user.id);
  const nudge = lack.length && inRank && !isAdmin ? el("div", { class:"notice warn small", role:"status" }, el("b", { text:"Twój wynik siły jest szacunkowy (*). " }), `Uzupełnij ${lack.map(x => x === "płci" ? "płeć" : "masę ciała").join(" i ")} – wtedy rywalizujesz na równych zasadach. `,
    el("button", { type:"button", class:"link", onclick(){ HZ.rankMonth("adj"); render(); setTimeout(() => { const n = document.getElementById("acc-bw"); if (n) n.scrollIntoView({ block:"center" }); }, 60); }, text:"Uzupełnij teraz" })) : null;
  const um = Object.fromEntries(C.rankRows.map(u => [u.id, u]));
  const seasonEnd = HZ.todayISO() <= "2026-12-31" ? HZ.seasonCard(C.rankRows) : null;
  return [seasonEnd, nudge, ...HZ.rankingView(C.rankRows, C.session.user.id, render, { relPrompt:prompt, message:HZ.myRankMessage(C.rankRows, C.session.user.id),
      afterPodium:HZ.allTimeBoard(C.rankRows, C.session.user.id, um, { limit:3, compact:true, onMore(){ C.tab = "fame"; render(); window.scrollTo(0, 0); } }) }),
    S.champs.length ? el("button", { class:"fame-link", onclick(){ C.tab = "fame"; render(); window.scrollTo(0, 0); } }, el("span", { text:"🏛️" }), el("span", { text:"Tabela – zwycięzcy miesięcy" }), el("span", { text:"›" })) : null];
}
function body(){
  if (C.tab !== "today") wake(false);
  if (C.tab === "ranking" && S.config.rankingEnabled) return rankingTab();
  if (C.tab === "progress") return [
    HZ.feat("goals") ? HZ.goalsCard(C.profile.goals, C.logs, saveGoals, { rerender:render, title:"Twoje cele" }) : null,
    HZ.recordsCard(C.records),
    S.config.rankingEnabled && C.profile.consent && C.profile.consent.ranking ? HZ.trophyCase(C.session.user.id) : null,
    commentsCard(),
    ...(C.logs.length ? [document.documentElement.classList.contains("ux-simple") ? null : HZ.progressLegend(), HZ.personalStats(C.logs, "Twoje statystyki", C.appr), ...HZ.progressView(C.logs, "Twoje postępy", "me", render, { bw: C.profile && C.profile.bodyweight })] : HZ.progressView(C.logs, "Twoje postępy", "me", render, { bw: C.profile && C.profile.bodyweight }))];
  if (C.tab === "own" && S.config.ownEnabled) return ownView();
  if (C.tab === "account") return accountView();
  if (C.tab === "fame" && S.config.rankingEnabled){ if (!C.rankRows && !C.rankLoading){ C.rankLoading = true; loadRanking().finally(() => { C.rankLoading = false; }); }
    return HZ.hallPage(Object.fromEntries((C.rankRows || []).map(u => [u.id, u])), C.session.user.id, C.rankRows, render); }
  return [HZ.announceBar(), S.config.rankingEnabled ? HZ.winnersCard({ users:Object.fromEntries((C.rankRows || []).map(u => [u.id, u])) }) : null, crown(), ...todayView(), ...signupCards()];
}
async function saveGoals(goals){ const { error } = await HZ.api.setGoals(C.session.user.id, goals);
  if (error){ toast(error.code === "permission-denied" ? "Nie udało się zapisać: trener musi zaktualizować reguły bazy." : HZ.dbError(error)); return; }
  C.profile.goals = goals; toast("Zapisano cele"); render(); }
/* comments from the trainer to my results */
function commentsCard(){ const fb = Object.values(C.feedback || {}).sort((a, b) => (b.at || "").localeCompare(a.at || "")).slice(0, 5); if (!fb.length) return null;
  return el("div", { class:"card" }, el("h3", { text:"Komentarze trenera" }), el("div", { class:"stack", style:"gap:10px" }, fb.map(f => { const w = S.workouts.find(x => x.id === f.workout_id);
    return el("div", { class:"coach-note" }, el("span", { class:"small muted", text: w ? `${HZ.fmtDate(w.date, true)}${w.title ? " · " + w.title : ""}` : HZ.fmtDate((f.at || "").slice(0, 10)) }), el("span", { text:f.text })); }))); }
/* ---------- offline: results wait on the phone and go out by themselves when the internet is back ---------- */
const outKey = () => "hz-outbox-" + C.session.user.id;
async function sendOrQueue(row){
  const queue = () => { const ob = HZ.LS.get(outKey()) || {}; ob[row.workout_id] = row; HZ.LS.set(outKey(), ob); return { data:{ id:row.user_id + "_" + row.workout_id, ...row }, queued:true }; };
  if (navigator.onLine === false) return queue();
  const r = await Promise.race([HZ.api.saveWorkoutLog(row), new Promise(res => setTimeout(() => res({ timeout:true }), 15000))]);
  if (r.timeout || (r.error && ["unavailable", "deadline-exceeded"].includes(r.error.code))) return queue();
  return r;
}
async function flushOutbox(){ if (!C.session || navigator.onLine === false) return; const ob = HZ.LS.get(outKey()) || {}, ids = Object.keys(ob); if (!ids.length) return;
  let sent = 0; for (const id of ids){ const { error } = await HZ.api.saveWorkoutLog(ob[id]); if (!error){ sent++; delete ob[id]; HZ.api.deleteDraft(C.session.user.id, id); } }
  HZ.LS.set(outKey(), ob); if (sent){ toast(sent === 1 ? "Wysłano zaległe wyniki do trenera ✓" : `Wysłano zaległe wyniki (${sent}) ✓`); syncRanking(); render(); } }
window.addEventListener("online", () => setTimeout(flushOutbox, 1200));
const queued = wid => !!(C.session && (HZ.LS.get(outKey()) || {})[wid]);
/* sign-ups for the next classes with a seat limit */
function signupCards(){ if (!HZ.feat("signups") || !C.signups) return [];
  const today = HZ.todayISO(), lim = new Date(); lim.setDate(lim.getDate() + 14); const max = lim.toISOString().slice(0, 10);
  return HZ.sortedWorkouts().filter(w => w.date >= today && w.date <= max && Number(w.limit) > 0 && inGroup(w)).slice(0, 3).map(w => { const su = C.signups[w.id] || { uids:[], names:{} }, me = su.uids.includes(C.session.user.id), full = su.uids.length >= Number(w.limit);
    return el("div", { class:"card signup" + (me ? " me" : "") }, el("div", { class:"row between", style:"flex-wrap:nowrap" },
        el("div", { class:"stack", style:"gap:2px" }, el("b", { text:`${HZ.fmtDate(w.date, true)}${w.title ? " · " + w.title : ""}` }), el("span", { class:"small muted", text:`Zapisanych: ${su.uids.length} / ${w.limit}${me ? " · jesteś na liście ✓" : full ? " · brak miejsc" : ""}` })),
        el("button", { class: me ? "ghost" : "primary", disabled: !me && full ? true : null, async onclick(e){ e.currentTarget.disabled = true;
          const r = await HZ.api.setSignup(w.id, C.session.user.id, C.profile.name, !me);
          if (r.error){ toast(r.error.code === "permission-denied" ? (me ? "Nie udało się wypisać." : "Brak wolnych miejsc albo trener musi zaktualizować reguły bazy.") : HZ.dbError(r.error)); const fr = await HZ.api.signups(w.id); if (!fr.error) C.signups[w.id] = fr.data; render(); return; }
          C.signups[w.id] = r.data; toast(me ? "Wypisano z zajęć" : "Zapisano na zajęcia ✓"); render(); }, text: me ? "Wypisz się" : full ? "Brak miejsc" : "Zapisuję się" }))); }); }
/* only today's training (in the chosen group); older ones open from "Do uzupełnienia" */
const myGroup = () => HZ.groupsOn() ? (C.group !== undefined ? C.group : (C.group = HZ.LS.get("hz-group") || null)) : null;
const inGroup = w => !HZ.groupsOn() || !myGroup() || (w.group || "") === myGroup();
const todays = () => HZ.sortedWorkouts().filter(w => w.date === HZ.todayISO() && inGroup(w));
function currentId(){ const ws = HZ.sortedWorkouts(); if (C.sel && ws.some(w => w.id === C.sel)) return C.sel; const t = todays(); return t.length === 1 ? t[0].id : null; }
/* earlier trainings with something typed in but not sent (or only partly saved) */
/* earlier trainings to complete: only if you were there – something sent, or results typed on the training day – and the trainer didn't mark you absent */
function toFinish(){
  const today = HZ.todayISO();
  return HZ.sortedWorkouts().filter(w => w.date < today && !(C.absentW && C.absentW.has(w.id))).filter(w => {
    const d = C.drafts[w.id], log = C.logs.find(l => l.workout_id === w.id);
    const typed = d && d.st && (d.typedOn === w.date || d.typedOn === "legacy") && Object.values(d.st).some(sets => (sets || []).some(x => x.reps != null));
    const visible = (w.stations || []).filter(st => HZ.exById(st.exId) && (HZ.secOf(st) === "main" || HZ.feat("acc", C.profile))).length;
    if (log) return (log.entries || []).length < visible || (typed && JSON.stringify(buildEntries(w, d)) !== JSON.stringify(log.entries));
    return typed; }).reverse();
}
async function loadAbsent(uid){
  const today = HZ.todayISO(), cand = HZ.sortedWorkouts().filter(w => w.date < today && (C.drafts[w.id] || C.logs.some(l => l.workout_id === w.id))).slice(-8);
  const res = await Promise.all(cand.map(w => HZ.api.getAbsent(w.id).then(r => !r.error && (r.data || []).includes(uid) ? w.id : null)));
  C.absentW = new Set(res.filter(Boolean)); if (C.absentW.size) render();
}
function finishCard(){
  const list = toFinish(); if (!list.length) return null;
  return el("div", { class:"card" }, el("h3", { text:"Do uzupełnienia" }),
    el("p", { class:"small muted", text:"Wcześniejsze treningi, w których masz coś wpisane, ale niewysłane albo nie wszystko." }),
    el("div", { class:"list" }, list.map(w => { const log = C.logs.find(l => l.workout_id === w.id);
      return el("div", { class:"row between", style:"flex-wrap:nowrap" },
        el("span", { style:"min-width:0" }, el("b", { text:HZ.fmtDate(w.date, true) }), el("span", { class:"small muted", text:" · " + (w.title || (HZ.groupsOn() && HZ.groupName(w.group)) || "Trening") + (log ? " · zapisane częściowo" : " · wersja robocza") })),
        el("button", { class:"primary", onclick(){ C.sel = w.id; render(); window.scrollTo(0, 0); }, text:"Uzupełnij" })); })));
}
function groupPicker(){
  const t = HZ.todayISO();
  return el("div", { class:"card" }, el("h2", { text:"Wybierz swój trening" }),
    el("div", { class:"stack", style:"gap:8px" }, S.config.groups.map(g => { const today = S.workouts.some(w => w.date === t && (w.group || "") === g.id);
      return el("button", { class: today ? "primary" : "", onclick(){ C.group = g.id; HZ.LS.set("hz-group", g.id); C.sel = null; render(); }, text: g.name + (today ? " · dziś" : "") }); })));
}
function noTraining(){
  const next = HZ.sortedWorkouts().find(w => w.date > HZ.todayISO() && inGroup(w));
  return el("div", { class:"card locked" }, el("h3", { text:"Obecnie nie ma treningu" }),
    el("p", { class:"small muted", text: next ? `Najbliższy: ${HZ.fmtDate(next.date, true)}${next.title ? " · " + next.title : ""}.` : "Trener doda plan przed zajęciami." }),
    S.config.ownEnabled ? el("button", { onclick(){ C.tab = "own"; render(); }, text:"Zapisz trening własny" }) : null,
    S.config.schedule ? el("button", { class:"ghost", style:"align-self:flex-start", onclick(){ HZ.icsDownload(S.config.schedule); }, text:"📅 Dodaj zajęcia do kalendarza" }) : null);
}

/* ---------- app ideas: what to improve / which features to add (separate from workout feedback) ---------- */
function ideaCard(){
  if (!C.ideaOpen) return el("button", { class:"ghost idea-btn", onclick(){ C.ideaOpen = true; render(); setTimeout(() => { const t = document.getElementById("idea-text"); if (t) t.focus(); }, 50); },
    text:"💡 Co poprawić w aplikacji albo jaką funkcję dodać?" });
  const ta = el("textarea", { id:"idea-text", maxlength:"1000", rows:"3", placeholder:"Np. coś nie działa, coś jest niewygodne, przydałaby się opcja…", value:C.ideaText || "", oninput(e){ C.ideaText = e.target.value; } });
  return el("div", { class:"card idea" },
    el("div", { class:"stack", style:"gap:2px" }, el("h3", { text:"💡 Pomysł na aplikację" }), el("span", { class:"small muted", text:"Trafia prosto do trenera. Możesz wysłać ile chcesz." })),
    ta,
    el("div", { class:"row" },
      el("button", { class:"primary", async onclick(e){ const txt = (C.ideaText || "").trim(); if (!txt) return HZ.toast("Wpisz, co poprawić albo dodać");
        const b = e.currentTarget; b.disabled = true; const r = await HZ.api.sendIdea(C.session.user.id, C.profile && C.profile.name, txt); b.disabled = false;
        if (r && r.error) return HZ.toast("Nie udało się wysłać – spróbuj ponownie");
        C.ideaText = ""; C.ideaOpen = false; HZ.toast("Dzięki! Pomysł wysłany do trenera 🙌"); render(); }, text:"Wyślij pomysł" }),
      el("button", { class:"ghost", onclick(){ C.ideaOpen = false; render(); }, text:"Anuluj" })));
}

/* ---------- today ---------- */
const DRAFT_V = 3;   // bump when warm-up rules change: untouched warm-ups in old drafts get recalculated
function draftFor(w){
  const old = C.drafts[w.id];
  if (old && old.v === DRAFT_V) return old;
  if (old){
    for (const st of (w.stations || [])){
      const ex = HZ.exById(st.exId); const sets = old.st && old.st[st.id]; if (!ex || !sets) continue;
      const mode = (old.mode && old.mode[st.id] && old.mode[st.id] !== "bw") ? old.mode[st.id] : ex.type;
      const warm = sets.filter(x => x.warmup), work = sets.find(x => !x.warmup);
      if (warm.length && warm.every(x => x.reps == null)) HZ.warmupLoads({ ...ex, type:mode }, warm.length, work ? (work.load === "" ? null : work.load) : null).forEach((l, k) => { warm[k].load = l; });
    }
    old.v = DRAFT_V; saveDrafts(); return old;
  }
  const existing = C.logs.find(l => l.workout_id === w.id);
  const d = { v:DRAFT_V, fatigue: existing ? existing.fatigue ?? null : null, note: existing ? existing.note || "" : "", painOn: !!(existing && existing.pain), pain:(existing && existing.pain) || "", st:{}, mode:{} };
  for (const st of (w.stations || [])){
    const ex = HZ.exById(st.exId); if (!ex) continue;
    const prev = existing && (existing.entries || []).find(e => e.stationId === st.id);
    const pt = C.plan && C.plan[ex.id] && C.plan[ex.id].type; const planMode = pt && HZ.modesOf(ex).includes(pt) && HZ.trainerTip(C.plan, C.logs, ex.id, pt) ? pt : null;
    d.mode[st.id] = prev && prev.type !== "bw" ? (prev.type || ex.type) : (planMode || ex.type);
    if (prev) d.st[st.id] = prev.sets.map(s => ({ load:s.load ?? null, reps:s.reps ?? null, rir:s.rir ?? null, ...(s.warmup ? { warmup:true } : {}) }));
    else d.st[st.id] = freshSets(w, st, ex, d.mode[st.id]);
  }
  C.drafts[w.id] = d; return d;
}
function todayView(){
  livePoll();
  const ws = HZ.sortedWorkouts();
  if (HZ.groupsOn() && !myGroup() && !C.sel) return [groupPicker(), finishCard()];
  const groupBar = HZ.groupsOn() && myGroup() ? el("div", { class:"row between small" }, el("span", { class:"muted", text:"Grupa: " + (HZ.groupName(myGroup()) || "–") }),
    el("button", { class:"link", onclick(){ C.group = null; HZ.LS.set("hz-group", null); C.sel = null; render(); }, text:"Zmień" })) : null;
  if (!C.sel && todays().length > 1) return [groupBar, groupChooser(todays()), finishCard()];
  const wid = currentId(); const w = ws.find(x => x.id === wid);
  if (!w) return [groupBar, noTraining(), finishCard()];
  const saved = C.logs.find(l => l.workout_id === w.id);
  if (w.date < HZ.todayISO() && C.absentW && C.absentW.has(w.id) && !saved) return [el("button", { class:"ghost", style:"align-self:flex-start", onclick(){ C.sel = null; render(); }, text:"← Dzisiejszy trening" }),
    el("div", { class:"card locked" }, el("h3", { text:"Nie było Cię na tym treningu" }), el("p", { class:"small muted", text:"Trener oznaczył Cię jako nieobecnego/-ą, więc tego treningu nie uzupełnisz. Jeśli to pomyłka, napisz do trenera." }))];
  const back = C.sel && w.date !== HZ.todayISO() ? el("button", { class:"ghost", style:"align-self:flex-start", onclick(){ C.sel = null; render(); }, text:"← Dzisiejszy trening" }) : null;
  if (isLocked(w)) return [back, ...lockedView(ws, w, saved)];
  const d = draftFor(w);
  const pick = el("span", { class:"chip", text:HZ.fmtDate(w.date, true) + (C.sel && w.date !== HZ.todayISO() ? " · uzupełniasz" : "") });
  const out = [groupBar, back, el("div", { class:"row between" },
    el("div", { class:"stack", style:"gap:2px" }, el("h2", { text: w.title || `Trening #${HZ.workoutNo(w.id)}` }),
      el("span", { class:"small muted", text:`${(() => { const st = w.stations || [], m = st.filter(x => HZ.secOf(x) === "main").length, a = st.length - m;
        return [m ? `${m} ${HZ.plural(m, "bój", "boje", "bojów")}` : null, a ? `${a} ${HZ.plural(a, "stacja", "stacje", "stacji")}` : null].filter(Boolean).join(" · "); })()}${saved ? " · wysłano " + new Date(saved.saved_at).toLocaleTimeString("pl-PL", { hour:"2-digit", minute:"2-digit" }) : ""}` })),
    pick)];
  if (w.note) out.push(el("p", { class:"muted", text:w.note }));
  if (queued(w.id)) out.push(el("div", { class:"notice warn small", role:"status", text:"⏳ Wyniki czekają w telefonie – wyślą się same, gdy wróci internet." }));
  const fbk = C.feedback && C.feedback[C.session.user.id + "_" + w.id];
  if (fbk) out.push(el("div", { class:"coach-note big" }, el("b", { text:"💬 Komentarz trenera" }), el("span", { text:fbk.text })));
  if (custom() && C.profile.task) out.push(el("div", { class:"notice" }, el("b", { text:"Zadanie od trenera: " }), C.profile.task));
  if (HZ.platform() !== "desktop" && !HZ.LS.get("hz-install-hide")) { const ic = HZ.installCard(render, { compact:true, title:"Dodaj Hubzone do pulpitu", onClose(){ HZ.LS.set("hz-install-hide", true); render(); } }); if (ic) out.push(ic); }
  if (C.profile.guest) out.unshift(guestBanner());
  else { const msg = C.rankRows && HZ.myRankMessage(C.rankRows, C.session.user.id) || HZ.personalMessage(C.logs); if (msg) out.unshift(HZ.motivationBox(msg)); }
  if (C.sent && C.sent.id === w.id) out.unshift(el("div", { class:"sent-card", role:"status" }, el("span", { class:"sent-ic", "aria-hidden":"true", text: C.sent.queued ? "⏳" : "✓" }),
    el("div", { class:"stack", style:"gap:4px;flex:1;min-width:0" }, el("b", { text: C.sent.queued ? "Zapisane w telefonie – wyślę po powrocie internetu" : "Wysłane do trenera – dobra robota!" }),
      el("span", { class:"small", text:`${C.sent.sets} ${HZ.plural(C.sent.sets, "seria", "serie", "serii")} w ${C.sent.ex} ${HZ.plural(C.sent.ex, "ćwiczeniu", "ćwiczeniach", "ćwiczeniach")}.` }),
      C.sent.lines && C.sent.lines.length ? el("ul", { class:"sum-list" }, C.sent.lines.map(t => el("li", { text:t }))) : null),
    el("button", { type:"button", class:"ghost", "aria-label":"Zamknij", onclick(){ C.sent = null; render(); }, text:"✕" })));
  const labels = HZ.stationLabels(HZ.orderStations(w.stations || []));
  const ss = HZ.supersetInfo(HZ.orderStations(w.stations || []));
  C.progIds = (w.stations || []).filter(st => HZ.exById(st.exId) && (HZ.secOf(st) === "main" || HZ.feat("acc", C.profile))).map(st => st.id);
  if (C.progIds.length > 1) out.push(progStrip(w, d, C.progIds));
  wake(w.date === HZ.todayISO());
  for (const sec of HZ.SECTIONS){
    if (sec.key !== "main" && !HZ.feat("acc", C.profile)) continue;   // trainer can hide accessories for clients
    const items = (w.stations || []).filter(st => HZ.secOf(st) === sec.key && HZ.exById(st.exId));
    if (!items.length) continue;
    out.push(el("div", { class:"sechead" }, el("h2", { text:sec.title }), el("span", { class:"eyebrow", text:sec.sub })));
    items.forEach(st => out.push(stationCard(w, st, HZ.exById(st.exId), labels[st.id] + (ss[st.id] ? ` · superseria z ${ss[st.id].join(", ")}` : ""), d, !!ss[st.id])));
  }
  out.push(el("div", { class:"card" },
    el("div", { class:"stack", style:"gap:2px" }, el("h3", { text:"Zmęczenie po treningu" }), el("span", { class:"small muted", text:"1 = lekko, 10 = nie dam rady nic więcej" })),
    HZ.fatiguePicker(d.fatigue, v => { d.fatigue = v; saveDrafts(); render(); }),
    HZ.feat("pain", C.profile) ? painBox(d) : null,
    el("label", { class:"f" }, "Notatka do trenera / feedback (opcjonalnie)", el("textarea", { id:"note-" + w.id, maxlength:"1000", value:d.note, oninput(e){ d.note = e.target.value; saveDrafts(); } })),
    el("button", { class:"primary", onclick(e){ saveWorkout(w, d, e.currentTarget); }, text: saved ? "Zapisz zmiany" : "Wyślij wyniki do trenera" })));
  out.push(ideaCard());
  if (!C.sel || w.date === HZ.todayISO()) out.push(finishCard());
  return out;
}
/* trainer's warm-ups for this client (plan) – only while the plan is active */
const planWarm = (exBase, mode) => { const it = C.plan && C.plan[exBase.id]; return it && Array.isArray(it.warm) && mode === "kg" && HZ.trainerTip(C.plan, C.logs, exBase.id, mode) ? it.warm : null; };
function freshSets(w, st, ex, mode){
  const mx = { ...ex, type:mode, planWarm:planWarm(ex, mode) };
  const sg = tipFor(w, st, ex, mode);
  return HZ.buildSets(mx, HZ.secOf(st) === "main" ? (st.warmup || 0) : 0, st.sets || 3, sg.next ?? null);
}
function stationCard(w, st, exBase, label, d, isSuper){
  d.mode = d.mode || {};
  let mode = HZ.modeFor(exBase, d.mode[st.id]);
  if (d.mode[st.id] && d.mode[st.id] !== mode){ d.mode[st.id] = mode; d.st[st.id] = null; }   // trainer turned that mode off
  // trainer's plan uses the other mode (e.g. band -> weight): switch once, while nothing is typed in yet
  const pl = C.plan && C.plan[exBase.id]; d.planSeen = d.planSeen || {};
  if (pl && pl.type && pl.type !== mode && !d.planSeen[st.id] && HZ.modesOf(exBase).includes(pl.type) && HZ.trainerTip(C.plan, C.logs, exBase.id, pl.type)
      && !(d.st[st.id] || []).some(x => x.reps != null)){ mode = pl.type; d.mode[st.id] = mode; d.st[st.id] = null; d.planSeen[st.id] = true; saveDrafts(); }
  const ex = { ...exBase, type:mode, planWarm:planWarm(exBase, mode) };
  const sets = d.st[st.id] || (d.st[st.id] = freshSets(w, st, exBase, mode));
  const tRir = rirOn() ? HZ.targetRir(w, st) : null;
  const sg = tipFor(w, st, exBase, mode);
  reshape(d, st, sets, ex);
  const auto = autoFill(d, st, sets, ex, sg);
  HZ.refreshWarmups(ex, sets);
  const curLoad = (sets.find(s => !s.warmup) || {}).load;
  const isMain = HZ.secOf(st) === "main";
  if (!isMain && sets.some(x => x.warmup)){ const keep = sets.filter(x => !x.warmup); sets.length = 0; sets.push(...keep); }
  const extra = [isMain && st.warmup ? `+ ${st.warmup} ${HZ.plural(st.warmup, "seria wstępna", "serie wstępne", "serii wstępnych")}` : null, st.work ? `praca ${st.work}` : null, st.rest ? `przerwa ${st.rest}` : null, st.note].filter(Boolean);
  const restSec = HZ.parseRest(st.rest) || (isMain ? 120 : 60);
  return el("section", { id:"st-" + st.id, class:"card station" + (HZ.secOf(st) === "main" ? " main" : "") + (isSuper ? " super" : "") + (HZ.kindOf(exBase) ? " k-" + HZ.kindOf(exBase) : "") },
    el("div", { class:"row between", style:"align-items:flex-start" },
      el("div", { class:"stack", style:"gap:2px" }, el("span", { class:"eyebrow", text:label }), el("h3", {}, HZ.kindDot(exBase), HZ.kindOf(exBase) ? " " : null, ex.name)),
      el("div", { class:"stack st-side" }, el("div", { class:"row", style:"gap:4px;justify-content:flex-end" }, el("span", { class:"badge", text:`${st.sets || "?"} × ${HZ.repsTxt(st)}` }),
        tRir != null ? el("span", { class:"badge rir", title:"Docelowy zapas powtórzeń", text:`RIR ${tRir}` }) : null),
        HZ.feat("timer") ? el("button", { type:"button", class:"rest-btn", title:"Odlicz przerwę między seriami", onclick(){ HZ.rest.start(restSec, ex.name); }, text:`⏱ Przerwa ${HZ.fmtClock(restSec)}` }) : null)),
    extra.length ? el("div", { class:"small muted", text: extra.join(" · ") }) : null,
    lastLine(w, exBase, mode),
    HZ.modeToggle(mode, m => { d.mode[st.id] = m; d.st[st.id] = freshSets(w, st, exBase, m); saveDrafts(); render(); }, exBase),
    HZ.tipBox(sg, load => { HZ.applyLoad(ex, sets, load); saveDrafts(); render(); }, curLoad),
    isMain && (mode === "kg" || mode === "band") && sets.some(s => s.warmup) ? HZ.targetBox(ex, sets, () => { saveDrafts(); render(); }, `w${w.id}-${st.id}`, auto) : null,
    HZ.setsEditor(ex, sets, `w${w.id}-${st.id}`, structural => { saveDrafts(); if (structural) render(); else updateState(); }, { repsHint:sg.reps, noWarmup:!isMain, noRir:!rirOn(), unit:st.unit }),
    (() => { const stt = stationState(w, st, d); const name = label.split(" · ")[0];
      return el("div", { class:"stsave" }, el("span", { class:"state " + stt.kind, "data-state":st.id, text:stt.text }),
        el("button", { class: stt.kind === "ok" ? "" : "primary", onclick(ev){ saveProgress(w, d, ev.currentTarget, name); }, text: `Zapisz ${isMain ? "bój" : "stację"}` })); })());
}
/* "last time" right above the sets, so nobody has to look it up */
function lastLine(w, ex, mode){ const h = HZ.history(C.logs, ex.id, w.id, mode)[0]; if (!h) return null;
  const u = HZ.isSec(h.entry) ? " s" : "";
  const t = h.entry.sets.map(s => (mode === "band" ? `${s.load === "none" ? "bez gumy" : HZ.bandName(s.load)}×${s.reps ?? "–"}` : mode === "kg" ? `${typeof s.load === "number" ? HZ.fmtKg(s.load) : s.load === 0 ? "0" : "–"}×${s.reps ?? "–"}` : `${s.reps ?? "–"}`) + (s.reps != null ? u : "")).join(" · ");
  return el("div", { class:"lastline small" }, el("span", { class:"muted", text:`Ostatnio (${HZ.fmtDate(h.log.date)}): ` }), el("b", { text:t })); }
function cleanSets(sets){ return sets.filter(s => s.reps != null).map(s => ({ load: s.load === "" ? null : s.load ?? null, reps:s.reps, rir: s.warmup ? null : (s.rir ?? null), ...(s.warmup ? { warmup:true } : {}) })); }
/* entries of the whole workout from the draft (stations with at least one set filled in) */
function buildEntries(w, d){
  const entries = [];
  for (const st of (w.stations || [])){ const ex = HZ.exById(st.exId); if (!ex) continue;
    const sets = cleanSets(d.st[st.id] || []);
    if (sets.length) entries.push({ stationId:st.id, exId:ex.id, exName:ex.name, type:(d.mode && d.mode[st.id]) || ex.type, ...(HZ.targetRir(w, st) != null ? { targetRir:HZ.targetRir(w, st) } : {}), targetSets:st.sets || sets.filter(x => !x.warmup).length, targetReps:st.repsMax || st.reps || 0, ...(HZ.stRange(st) ? { repsMin:st.reps } : {}), ...(HZ.isSec(st) ? { unit:"s" } : {}), sets }); }
  return entries;
}
function stationState(w, st, d){
  const saved = C.logs.find(l => l.workout_id === w.id);
  const se = saved && (saved.entries || []).find(e => e.stationId === st.id);
  const now = cleanSets(d.st[st.id] || []);
  if (!now.length && !se) return { kind:"none", text:"Nic jeszcze nie wpisano" };
  if (se && JSON.stringify(se.sets) === JSON.stringify(now)) return { kind:"ok", text:"✓ Zapisane" + (saved.saved_at ? ` (${new Date(saved.saved_at).toLocaleTimeString("pl-PL", { hour:"2-digit", minute:"2-digit" })})` : "") };
  return { kind:"dirty", text:"Niezapisane zmiany" };
}
/* save progress after each lift/station: keeps the draft, trainer already sees it */
/* trainer can require an account after N trainings saved as a guest */
function guestBlocked(w){
  const lim = S.config.guestLimit; if (!C.profile.guest || !lim) return false;
  if (C.logs.some(l => l.workout_id === w.id) || C.logs.length < lim) return false;
  toast(`Jako gość możesz zapisać ${lim} ${HZ.plural(lim, "trening", "treningi", "treningów")}. Załóż konto w zakładce Konto – wszystkie wyniki zostaną.`);
  C.tab = "account"; render(); return true;
}
async function saveProgress(w, d, btn, label){
  if (guestBlocked(w)) return;
  const entries = buildEntries(w, d);
  if (!entries.length){ toast("Wpisz powtórzenia przynajmniej w jednej serii."); return; }
  btn.disabled = true;
  const prev = C.logs.find(l => l.workout_id === w.id);
  const row = { user_id:C.session.user.id, workout_id:w.id, date:w.date, title:w.title || "", own:false, fatigue: d.fatigue ?? (prev ? prev.fatigue ?? null : null), note:(d.note || "").trim().slice(0,1000), entries, saved_at:new Date().toISOString(), ...(painOf(d) ? { pain:painOf(d) } : {}) };
  const { data, error, queued:q } = await sendOrQueue(row);
  btn.disabled = false;
  if (q){ C.logs = C.logs.filter(l => l.id !== data.id).concat(data); toast("Brak internetu – zapisano w telefonie, wyślę automatycznie"); render(); return; }
  if (error){ toast(error.code === "permission-denied" && isLocked(w) === false && S.config.features.requireStart ? "Trener zakończył już ten trening." : HZ.dbError(error)); return; }
  HZ.api.deleteDraft(C.session.user.id, w.id);
  C.logs = C.logs.filter(l => l.id !== data.id).concat(data); syncRanking(); HZ.LS.set(draftsKey(), C.drafts);
  toast(`Zapisano: ${label}`); render();
}
async function saveWorkout(w, d, btn){
  if (guestBlocked(w)) return;
  const entries = buildEntries(w, d);
  if (!entries.length){ toast("Wpisz powtórzenia przynajmniej w jednej serii."); return; }
  btn.disabled = true;
  const row = { user_id:C.session.user.id, workout_id:w.id, date:w.date, title:w.title || "", own:false, fatigue:d.fatigue ?? null, note:(d.note || "").trim().slice(0,1000), entries, saved_at:new Date().toISOString(), ...(painOf(d) ? { pain:painOf(d) } : {}) };
  const { data, error, queued:q } = await sendOrQueue(row);
  btn.disabled = false;
  if (error){ toast(HZ.dbError(error)); return; }
  if (!q) HZ.api.deleteDraft(C.session.user.id, w.id);
  C.logs = C.logs.filter(l => l.id !== data.id).concat(data); syncRanking();
  delete C.drafts[w.id]; HZ.LS.set(draftsKey(), C.drafts);
  C.sent = { id:w.id, ex:entries.length, sets:entries.reduce((n, e) => n + (e.sets || []).filter(s => !s.warmup).length, 0), queued:!!q, lines:summaryLines(w, entries) };
  HZ.buzz([30, 60, 30]); toast(q ? "Brak internetu – wyślę automatycznie" : "Wysłano do trenera"); render(); window.scrollTo({ top:0, behavior:"smooth" });
}

/* ---------- own session ---------- */
function ownView(){
  if (!S.config.exercises.length) return [el("div", { class:"empty", text:"Trener nie dodał jeszcze ćwiczeń. Gdy je doda, zapiszesz tu trening na własną rękę." })];
  if (!C.own) C.own = { date:HZ.todayISO(), fatigue:null, items:[] };
  const o = C.own; const persist = re => { HZ.LS.set(ownKey(), o); if (re) render(); };
  const addSel = el("select", { id:"own-add", "aria-label":"Dodaj ćwiczenie" }, el("option", { value:"", text:"Wybierz ćwiczenie…" }), S.config.exercises.map(e => el("option", { value:e.id, text:e.name })));
  const out = [el("div", { class:"card" },
    el("h2", { text:"Trening własny" }), el("p", { class:"small muted", text:"Na siłowni poza zajęciami. Te wyniki też liczą się do postępów i podpowiedzi." }),
    el("div", { class:"grid2" },
      el("label", { class:"f" }, "Data", el("input", { id:"own-date", type:"date", value:o.date, onchange(e){ o.date = e.target.value; persist(); } })),
      el("label", { class:"f" }, "Ćwiczenie", addSel)),
    el("button", { onclick(){ const id = addSel.value; if (!id) return; const ex = HZ.exById(id); const sg = HZ.suggest(HZ.dropRejected(C.logs, C.appr), id, ex.type, ex);
      const last = HZ.history(C.logs, id, null, ex.type)[0]; const tr = last ? last.entry.targetReps : 8; const ts = last ? last.entry.targetSets : 3;
      o.items.push({ key:HZ.uuid().slice(0,8), exId:id, mode:HZ.modeFor(ex, ex.type), targetReps:tr, targetSets:ts, sets:HZ.buildSets(ex, 0, ts, sg.next ?? null) });
      persist(true); }, text:"+ Dodaj do treningu" }))];
  o.items.forEach((it, idx) => { const exBase = HZ.exById(it.exId); if (!exBase) return; const mode = HZ.modeFor(exBase, it.mode && it.mode !== "bw" ? it.mode : null); const ex = { ...exBase, type:mode };
    const sg = HZ.suggest(HZ.dropRejected(C.logs, C.appr), ex.id, mode, exBase); HZ.refreshWarmups(ex, it.sets); const curLoad = (it.sets.find(s => !s.warmup) || {}).load;
    out.push(el("section", { class:"card station" },
      el("div", { class:"row between" }, el("div", { class:"stack", style:"gap:2px" }, el("span", { class:"eyebrow", text:"Ćwiczenie" }), el("h3", { text:ex.name })),
        el("button", { class:"ghost", onclick(){ o.items.splice(idx, 1); persist(true); }, text:"Usuń" })),
      el("div", { class:"grid2" },
        el("label", { class:"f" }, "Plan: serie", el("input", { id:`own-ts-${it.key}`, inputmode:"numeric", value:String(it.targetSets), onchange(e){ it.targetSets = Math.max(1, Math.round(HZ.parseNum(e.target.value) || 1)); persist(); } })),
        el("label", { class:"f" }, "Plan: powtórzenia", el("input", { id:`own-tr-${it.key}`, inputmode:"numeric", value:String(it.targetReps), onchange(e){ it.targetReps = Math.max(1, Math.round(HZ.parseNum(e.target.value) || 1)); persist(); } }))),
      HZ.modeToggle(mode, m => { it.mode = m; const nsg = HZ.suggest(HZ.dropRejected(C.logs, C.appr), ex.id, m, exBase); it.sets = HZ.buildSets({ ...exBase, type:m }, it.sets.filter(s => s.warmup).length, Math.max(1, it.sets.filter(s => !s.warmup).length), nsg.next ?? null); persist(true); }, exBase),
      HZ.tipBox(sg, load => { HZ.applyLoad(ex, it.sets, load); persist(true); }, curLoad),
      HZ.setsEditor(ex, it.sets, `own-${it.key}`, re => persist(re), { repsHint:sg.reps, noRir:!rirOn() }))); });
  if (o.items.length) out.push(el("div", { class:"card" }, el("h3", { text:"Zmęczenie po treningu" }), HZ.fatiguePicker(o.fatigue, v => { o.fatigue = v; persist(true); }),
    el("button", { class:"primary", async onclick(ev){
      const entries = o.items.map(it => { const ex = HZ.exById(it.exId); const sets = cleanSets(it.sets);
        return ex && sets.length ? { stationId:null, exId:ex.id, exName:ex.name, type:it.mode || ex.type, targetSets:it.targetSets, targetReps:it.targetReps, sets } : null; }).filter(Boolean);
      if (!entries.length){ toast("Wpisz powtórzenia przynajmniej w jednej serii."); return; }
      const btn = ev.currentTarget; btn.disabled = true;
      const { data, error } = await HZ.api.addOwnLog({ user_id:C.session.user.id, workout_id:null, date:o.date || HZ.todayISO(), own:true, title:"Trening własny", fatigue:o.fatigue ?? null, note:"", entries });
      btn.disabled = false;
      if (error){ toast(HZ.dbError(error)); return; }
      C.logs.push(data); syncRanking(); C.own = null; HZ.LS.set(ownKey(), null); toast("Zapisano trening"); render(); }, text:"Zapisz trening własny" })));
  return out;
}

/* ---------- RODO: consent ---------- */
async function saveConsent(patch, okMsg){
  const consent = HZ.makeConsent(C.profile.consent, patch);
  const update = { consent }; if (patch.health === false) update.bodyweight = null;
  const { error } = await HZ.api.updateProfile(C.session.user.id, update);
  if (error){ toast(error.code === "permission-denied" ? "Nie udało się zapisać: trener musi zaktualizować reguły bazy." : HZ.dbError(error)); return false; }
  C.profile.consent = consent; if (patch.health === false) C.profile.bodyweight = null;
  await syncRanking(); if (okMsg) toast(okMsg); render(); return true;
}
/* ---------- first start: 1) data & ranking (can't be missed), 2) how to log a training, 3) progress & ranking ---------- */
const ONB_KEY = () => "hz-onb-v1-" + (C.session ? C.session.user.id : "x");
const onbDone = () => !!HZ.LS.get(ONB_KEY());
function onboarding(){
  if (C.onb == null) C.onb = 0;
  const L = HZ.legal || {}, c = C.profile.consent || {};
  const consentDone = C.preview || !!C.onbAccepted;   // slide 1 (data + ranking) must be confirmed before the tutorial
  const finish = () => { if (C.preview){ location.href = "admin.html"; return; } HZ.LS.set(ONB_KEY(), true); C.onb = null; C.onbAccepted = undefined; C.tab = "today"; render(); window.scrollTo(0, 0); };
  /* slides */
  if (C.onbRank === undefined) C.onbRank = HZ.consentOk(C.profile) ? !!c.ranking : null;   // new users must choose
  if (C.onbAge === undefined) C.onbAge = HZ.consentOk(C.profile);
  const age = el("input", { id:"onb-age", type:"checkbox", style:"width:auto;margin-top:3px", checked: C.onbAge || null, onchange(e){ C.onbAge = e.target.checked; } });
  const pick = (v, t, sub) => el("button", { type:"button", class:"onb-choice" + (C.onbRank === v ? " on" : ""), "aria-pressed":String(C.onbRank === v), onclick(){ C.onbRank = v; render(); } },
    el("b", { text:t }), el("span", { class:"small", text:sub }));
  const slide0 = el("section", { class:"onb-slide" },
    el("div", { class:"onb-hero brand" }, el("img", { class:"onb-logo", src:"assets/icons/icon-192.png", alt:"" }), el("div", { class:"onb-emoji", text:"👋" })),
    el("h2", { text:"Witaj w e-Dzienniku Hubzone!" }),
    el("p", { class:"small", text:"Zanim zaczniesz – dwie ważne rzeczy. 20 sekund." }),
    el("div", { class:"onb-box" }, el("h3", { text:"1. Twoje dane (RODO)" }),
      el("ul", { class:"small" },
        el("li", {}, "Administrator: ", el("b", { text: L.controller || "Hubzone Weightlifting" }), "."),
        el("li", { text:"Zapisujemy: imię, e-mail i Twoje wyniki – żeby trener prowadził Twój trening, a Ty widział/-a postępy." }),
        el("li", { text:"Wyniki widzi tylko trener. Masę ciała podajesz dobrowolnie, za osobną zgodą." }),
        el("li", { text:"W każdej chwili pobierzesz lub usuniesz swoje dane (Konto → Twoje dane)." })),
      el("p", { class:"small", style:"margin:0" }, HZ.policyLink("Pełna polityka prywatności")),
      el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, age,
        el("span", { text:"Mam ukończone 16 lat i zapoznałem/-am się z polityką prywatności. (wymagane)" }))),
    el("div", { class:"onb-box" + (C.onbRank == null ? " need" : "") }, el("h3", { text:"2. Czy chcesz być widoczny/-a w rankingu grupy?" }),
      el("p", { class:"small muted", style:"margin:0", text:"Inni uczestnicy zobaczą Twoje imię, liczbę treningów i postępy. Zmienisz to w każdej chwili w Konto." }),
      el("div", { class:"onb-choices" }, pick(true, "✅ Tak, pokazuj mnie", "imię i wyniki widzą inni z grupy"), pick(false, "🙈 Nie, nie pokazuj", "widzisz je tylko Ty i trener"))));
  /* richer slides: coloured hero with a small mock-up of the real screen */
  const sv = HZ.sv;
  const shareIco = () => sv("svg", { viewBox:"0 0 24 24", width:"22", height:"22", fill:"none", stroke:"currentColor", "stroke-width":"2", "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true" },
    sv("path", { d:"M12 3v12" }), sv("path", { d:"M8 7l4-4 4 4" }), sv("path", { d:"M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" }));
  const addIco = () => sv("svg", { viewBox:"0 0 24 24", width:"22", height:"22", fill:"none", stroke:"currentColor", "stroke-width":"2", "stroke-linecap":"round", "aria-hidden":"true" },
    sv("rect", { x:"3", y:"3", width:"18", height:"18", rx:"4" }), sv("path", { d:"M12 8v8M8 12h8" }));
  const mockRow = (n, load, reps, warm) => el("div", { class:"mk-row" + (warm ? " warm" : "") }, el("span", { class:"mk-n", text:n }), el("span", { class:"mk-f", text:load }), el("span", { class:"mk-f", text:reps }));
  const slide = (tone, emoji, title, lines, visual) => el("section", { class:"onb-slide" },
    el("div", { class:"onb-hero " + tone }, el("div", { class:"onb-emoji", text:emoji }), visual ? el("div", { class:"mock", "aria-hidden":"true" }, visual) : null),
    el("h2", { text:title }),
    el("ul", { class:"onb-steps" }, lines.map(x => el("li", {}, ...x))));
  const pf = HZ.platform(), installed = HZ.isStandalone();
  if (!HZ.install.hooked){ HZ.install.hooked = true; HZ.install.listeners.push(render); }
  const homeSlide = el("section", { class:"onb-slide" },
    el("div", { class:"onb-hero install" },
      el("div", { class:"mock phone", "aria-hidden":"true" },
        el("div", { class:"ph-screen" }, ...["🏋️", "📷", "📅", "⚙️", "🎵", "📞", "✉️"].map(x => el("span", { class:"ph-app", text:x })),
          el("span", { class:"ph-app hz" }, el("img", { src:"assets/icons/icon-192.png", alt:"" }))),
        pf === "ios" ? el("div", { class:"ph-bar" }, el("span", { text:"‹" }), el("span", { text:"›" }), el("span", { class:"pulse" }, shareIco()), el("span", { text:"⧉" })) : null)),
    el("h2", { text: installed ? "Masz już aplikację ✅" : "Dodaj Hubzone do ekranu głównego" }),
    installed ? el("p", { text:"Aplikacja jest na Twoim ekranie głównym. Otwieraj ją stamtąd przed każdym treningiem." })
    : el("p", { class:"onb-lead", text:"Jedno stuknięcie przed treningiem zamiast szukania linku. Zajmie 10 sekund – zrób to teraz!" }),
    installed ? null : pf === "ios" ? el("div", { class:"onb-howto" },
        el("div", { class:"ht-step" }, el("span", { class:"ht-n", text:"1" }), el("span", { class:"ht-ico" }, shareIco()), el("span", {}, "Stuknij ", el("b", { text:"Udostępnij" }), " na dole Safari")),
        el("div", { class:"ht-step" }, el("span", { class:"ht-n", text:"2" }), el("span", { class:"ht-ico" }, addIco()), el("span", {}, "Wybierz ", el("b", { text:"„Do ekranu początkowego”" }), " (przewiń listę w dół)")),
        el("div", { class:"ht-step" }, el("span", { class:"ht-n", text:"3" }), el("span", { class:"ht-ico", text:"✓" }), el("span", {}, "Stuknij ", el("b", { text:"„Dodaj”" }), " w prawym górnym rogu")),
        el("p", { class:"small muted", style:"margin:0", text:"Działa w Safari (oraz w Chrome od iOS 16.4)." }))
      : pf === "android" ? el("div", { class:"onb-howto" },
        HZ.install.prompt ? el("button", { class:"primary big", async onclick(){ const pr = HZ.install.prompt; pr.prompt(); try { await pr.userChoice; } catch(e){} HZ.install.prompt = null; }, text:"📲 Zainstaluj aplikację" }) : null,
        el("a", { class:"btn" + (HZ.install.prompt ? "" : " primary big"), href:HZ.APK_URL, rel:"noopener", text:"⬇️ Pobierz aplikację (APK)" }),
        el("div", { class:"ht-step" }, el("span", { class:"ht-n", text:"lub" }), el("span", { class:"ht-ico", text:"⋮" }), el("span", {}, "Menu przeglądarki → ", el("b", { text:"„Zainstaluj aplikację”" }), " albo ", el("b", { text:"„Dodaj do ekranu głównego”" }))))
      : el("div", { class:"onb-howto" }, el("p", { class:"small", style:"margin:0", text:"Otwórz e-Dziennik na telefonie – tam pokażemy, jak dodać go do ekranu głównego. Później znajdziesz to też w Konto." })));
  const slides = [slide0,
    slide("blue", "📅", "Dzisiejszy trening", [[el("b", { text:"Po wejściu" }), " widzisz plan na dziś: boje i stacje."],
      [el("b", { text:"Rozgrzewka W1, W2…" }), " nie liczy się do wyników."],
      ["Wpisz ", el("b", { text:"ciężar serii roboczych" }), " – rozgrzewkę wyliczymy sami."]],
      el("div", { class:"mk-card" }, el("div", { class:"mk-head" }, el("span", { text:"BÓJ 1 · Przysiad" }), el("span", { class:"mk-badge", text:"3 × 5" })),
        el("div", { class:"mk-sec warm", text:"ROZGRZEWKA – SERIE WSTĘPNE" }), mockRow("W1", "20", "5–6", true), mockRow("W2", "35", "3–4", true),
        el("div", { class:"mk-sec", text:"SERIE ROBOCZE – TE SIĘ LICZĄ" }), mockRow("1", "60", "5"))),
    slide("orange", "🏋️", "Wpisuj serie", [["Po każdej serii: ", el("b", { text:"ciężar (albo guma) i powtórzenia" }), "."],
      [el("b", { text:"„bez”" }), " = bez ciężaru, np. dipy z masą ciała."],
      ["Po ćwiczeniu kliknij ", el("b", { text:"„Zapisz bój”" }), " – trener od razu widzi wynik."]],
      el("div", { class:"mk-card" }, mockRow("1", "60 kg", "5"), mockRow("2", "60 kg", "5"), el("div", { class:"mk-row" }, el("span", { class:"mk-n", text:"3" }), el("span", { class:"mk-f nokg", text:"bez ciężaru" }), el("span", { class:"mk-f", text:"8" })),
        el("div", { class:"mk-save" }, el("span", { class:"mk-ok", text:"✓ Zapisane" }), el("span", { class:"mk-btn", text:"Zapisz bój" })))),
    slide("green", "📈", "Ile dołożyć?", [[el("b", { text:"Zielona ramka" }), " podpowiada ciężar na dziś."],
      ["Cel we wszystkich seriach (np. 10)? ", el("b", { text:"Dołóż i zejdź o 2 powt." }), ", potem co trening +1."],
      [el("b", { text:"★ Trener zaleca" }), " – wtedy obowiązuje plan trenera."]],
      el("div", { class:"stack", style:"gap:8px" },
        el("div", { class:"mk-tip up" }, el("b", { text:"↑ Dołóż 2,5 kg → 62,5 kg" }), el("span", { text:"Cel 5 powt. zrobiony – dziś 3 powt." })),
        el("div", { class:"mk-tip plan" }, el("b", { text:"★ Trener zaleca: 62,5 kg × 5" })))),
    slide("purple", "✅", "Na koniec treningu", [["Zaznacz ", el("b", { text:"zmęczenie 1–10" }), " i dopisz feedback."],
      ["Kliknij ", el("b", { text:"„Wyślij wyniki do trenera”" }), "."],
      ["Zapomnisz? Trener i tak widzi Twoją ", el("b", { text:"wersję roboczą" }), "."]],
      el("div", { class:"mk-card" }, el("div", { class:"mk-fat" }, [1,2,3,4,5,6,7,8,9,10].map(n => el("span", { class: n === 7 ? "on" : "", text:String(n) }))),
        el("div", { class:"mk-btn wide", text:"Wyślij wyniki do trenera" }))),
    homeSlide,
    slide("gold", "🏆", "Postępy i ranking", [[el("b", { text:"Postępy" }), " – wykresy, rekordy i ile więcej podnosisz od startu."],
      [el("b", { text:"Ranking" }), " – miesięczny i ogólny. " + ((C.profile.consent && C.profile.consent.ranking) || C.onbRank ? "Jesteś w rankingu." : "Nie jesteś w rankingu – zmienisz to w Konto.")],
      [el("b", { text:"Konto" }), " – zgody, motyw, Twoje dane i ta instrukcja."]],
      el("div", { class:"mk-podium" }, el("div", { class:"p2" }, HZ.medal(2)), el("div", { class:"p1" }, HZ.medal(1)), el("div", { class:"p3" }, HZ.medal(3))))];
  const shown = consentDone ? slides : [slide0];
  let idx = Math.min(C.onb, shown.length - 1);
  const dots = el("div", { class:"onb-dots" }, slides.map((_, i) => el("span", { class: i === idx ? "on" : (i < idx ? "done" : "") })));
  const btn = el("button", { class:"primary onb-next" });
  const track = el("div", { class:"onb-track" }, shown);
  const go = i => { idx = Math.max(0, Math.min(shown.length - 1, i)); C.onb = idx; track.scrollTo({ left: idx * track.clientWidth, behavior:"smooth" }); paint(); };
  const paint = () => { [...dots.children].forEach((d, i) => d.className = i === idx ? "on" : (i < idx ? "done" : ""));
    btn.textContent = idx === 0 && !consentDone ? "Akceptuję i dalej" : idx === shown.length - 1 ? (C.preview ? "Zakończ podgląd" : "Zaczynamy 💪") : "Dalej →";
    skip.hidden = idx === 0 || idx === shown.length - 1; };
  const skip = el("button", { class:"ghost onb-skip", onclick: finish, text:"Pomiń" });
  btn.addEventListener("click", async () => {
    if (idx === 0 && !consentDone){
      if (!C.onbAge){ toast("Zaznacz, że masz ukończone 16 lat i znasz politykę prywatności."); return; }
      if (C.onbRank == null){ toast("Wybierz, czy chcesz być widoczny/-a w rankingu."); return; }
      btn.disabled = true; const ok = await saveConsent({ age16:true, ranking:C.onbRank }, null); btn.disabled = false;
      if (ok){ C.onbAccepted = true; C.onb = 1; render(); } return;
    }
    if (idx === shown.length - 1) finish(); else go(idx + 1);
  });
  let t; track.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(() => { const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); if (i !== idx){ idx = i; C.onb = i; paint(); } }, 80); }, { passive:true });
  requestAnimationFrame(() => { track.scrollLeft = idx * track.clientWidth; });
  paint();
  return el("div", { class:"onb-full", role:"dialog", "aria-modal":"true", "aria-label":"Instrukcja" },
    el("div", { class:"onb-top" }, el("img", { src:"assets/icons/icon-192.png", alt:"", width:"32", height:"32", style:"border-radius:8px" }), el("b", { text:"Hubzone e-Dziennik" }), skip),
    C.preview ? el("div", { class:"notice small", style:"margin:0 16px" }, el("b", { text:"Podgląd dla trenera" }), " – tak klient widzi instrukcję. Nic się nie zapisuje. ", el("a", { href:"admin.html", text:"Wróć do panelu" })) : null,
    track,
    el("div", { class:"onb-bottom" }, dots, btn));
}
function consentGate(){
  const c = C.profile.consent || {};
  const age = el("input", { id:"cg-age", type:"checkbox", style:"width:auto;margin-top:3px" });
  const rank = el("input", { id:"cg-rank", type:"checkbox", style:"width:auto;margin-top:3px", checked: c.ranking || null });
  return el("div", { class:"card auth" }, el("h2", { text:"Twoje dane i prywatność" }),
    el("p", { class:"small", text:"Zanim zaczniesz: aplikacja przechowuje Twoje imię, e-mail i wyniki treningowe, żeby trener mógł prowadzić Twoje treningi. Szczegóły, Twoje prawa i kontakt do administratora są w polityce prywatności." }),
    el("p", { class:"small" }, HZ.policyLink("Przeczytaj politykę prywatności")),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, age,
      el("span", { text:"Mam ukończone 16 lat i zapoznałem/-am się z polityką prywatności. (wymagane)" })),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, rank,
      el("span", { text:"Chcę być widoczny/-a w rankingu grupy (imię i wyniki). (dobrowolne, można zmienić w Konto)" })),
    el("button", { class:"primary", async onclick(ev){ if (!age.checked){ toast("Zaznacz pierwsze pole, żeby korzystać z aplikacji."); return; }
      ev.currentTarget.disabled = true; const ok = await saveConsent({ age16:true, ranking:rank.checked }, "Zapisano. Dziękujemy!"); if (!ok) ev.currentTarget.disabled = false; }, text:"Akceptuję i przechodzę dalej" }),
    logoutButton("ghost"));
}

/* ---------- account ---------- */
function bwForm(hint){
  const F = C.bwForm || (C.bwForm = {});   // what the person typed survives re-renders (ranking refresh, live updates…)
  const inp = el("input", { id:"acc-bw", inputmode:"decimal", placeholder:"np. 78,5", value: F.bw != null ? F.bw : C.profile && C.profile.bodyweight ? HZ.fmtKg(C.profile.bodyweight) : "", style:"text-align:center", oninput(e){ F.bw = e.target.value; } });
  const hasHealth = F.health != null ? F.health : !!(C.profile.consent && C.profile.consent.health);
  const yNow = new Date().getFullYear();
  const byIn = el("input", { id:"acc-by", inputmode:"numeric", maxlength:"4", placeholder:"np. 1990", value: F.by != null ? F.by : C.profile.birthYear ? String(C.profile.birthYear) : "", style:"text-align:center", oninput(e){ F.by = e.target.value; } });
  const sxIn = el("select", { id:"acc-sex", "aria-label":"Płeć", value: F.sex != null ? F.sex : C.profile.sex || "", onchange(e){ F.sex = e.target.value; } }, el("option", { value:"", text:"–" }), el("option", { value:"K", text:"Kobieta" }), el("option", { value:"M", text:"Mężczyzna" }));
  const hc = el("input", { id:"acc-health", type:"checkbox", checked: hasHealth || null, onchange(e){ F.health = e.target.checked; } });
  const bw = C.profile.bodyweight, st = bw ? HZ.computeStats(C.logs, C.appr) : null, rel = bw ? HZ.relStrength(st.bests, bw, st.assist) : {};
  const relTxt = Object.entries(rel).map(([id, v]) => ({ n:(HZ.exById(id) || {}).name, v })).filter(x => x.n).sort((a, b) => b.v - a.v).slice(0, 4).map(x => `${x.n} ${x.v}%`).join(" · ");
  return el("div", { class:"stack", style:"gap:6px" }, hint ? el("p", { class:"small", text:hint }) : null,
    bw ? el("div", { class:"notice small" }, el("b", { text:`✓ Zapisana masa ciała: ${HZ.fmtKg(bw)} kg` + (C.profile.sex ? ` · ${C.profile.sex === "K" ? "kobieta" : "mężczyzna"}` : "") + (C.profile.birthYear ? ` · wiek ${HZ.ageOf(C.profile.birthYear)} lat (mnożnik ×${String(HZ.ageFactor(HZ.ageOf(C.profile.birthYear))).replace(".", ",")})` : "") }),
      el("div", { text: relTxt ? "Twoja siła względna: " + relTxt : "Po pierwszym treningu z ciężarem lub podciąganiu zobaczysz tu % masy ciała." })) : null,
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, hc,
      el("span", { text:"Wyrażam wyraźną zgodę na przetwarzanie mojej masy ciała (dane dotyczące zdrowia, art. 9 RODO) wyłącznie w celu obliczenia siły względnej w rankingu. Zgodę mogę wycofać w każdej chwili." })),
    el("div", { class:"bwgrid" }, el("label", { class:"f" }, "Masa ciała (kg)", inp),
      el("label", { class:"f" }, "Rok urodzenia", byIn),
      el("label", { class:"f" }, "Płeć", sxIn),
      el("button", { style:"align-self:flex-end", async onclick(ev){ const v = HZ.parseNum(inp.value);
        const by = byIn.value.trim() ? parseInt(byIn.value, 10) : null;
        if (by != null && !(by >= 1920 && by <= yNow - 16)){ toast(`Wpisz rok urodzenia, np. 1990 (aplikacja jest dla osób 16+).`); return; }
        if (v != null && (v < 25 || v > 300)){ toast("Wpisz masę ciała w kg, np. 78,5."); return; }
        if (v != null && !hc.checked){ toast("Zaznacz zgodę na przetwarzanie masy ciała, żeby ją zapisać."); return; }
        ev.currentTarget.disabled = true;
        const consent = HZ.makeConsent(C.profile.consent, { health: v != null });
        const { error } = await HZ.api.updateProfile(C.session.user.id, { bodyweight: v == null ? null : Math.round(v * 10) / 10, consent, birthYear:by, sex:sxIn.value || null });
        if (!error) C.profile.consent = consent;
        ev.currentTarget.disabled = false;
        if (error){ toast(error.code === "permission-denied" ? "Nie udało się zapisać: trener musi zaktualizować reguły bazy." : HZ.dbError(error)); return; }
        C.profile.bodyweight = v == null ? null : Math.round(v * 10) / 10; C.profile.birthYear = by; C.profile.sex = sxIn.value || null; C.bwForm = {}; syncRanking(); toast(v == null ? "Usunięto masę ciała" : "Zapisano masę ciała"); render(); }, text:"Zapisz" })));
}
/* profile picture (shown on the podium and in the ranking) */
function photoCard(){
  const uid = C.session.user.id, me = { name:C.profile.name, photo:C.profile.photo };
  const save = async photo => { const { error } = await HZ.api.setPhoto(uid, photo); if (error){ toast(HZ.dbError(error)); return; }
    C.profile.photo = photo || null; if (C.rankRows){ const r = C.rankRows.find(x => x.id === uid); if (r) r.photo = photo || undefined; }
    syncRanking(); toast(photo ? "Zapisano zdjęcie profilowe" : "Usunięto zdjęcie"); render(); };
  const file = el("input", { type:"file", accept:"image/*", style:"display:none", async onchange(e){ const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    try { await save(await HZ.photoFromFile(f)); } catch(err){ toast(err.message || "Nie udało się wczytać zdjęcia"); } } });
  return el("div", { class:"card photo-card" },
    el("button", { type:"button", class:"photo-pick", "aria-label":"Zmień zdjęcie profilowe", onclick(){ file.click(); } }, HZ.avatar(me, "av av-xl"), el("span", { class:"photo-edit", "aria-hidden":"true", text:"📷" })),
    el("div", { class:"stack", style:"gap:6px;min-width:0" },
      el("h3", { text:"Zdjęcie profilowe" }),
      el("span", { class:"small muted", text: S.config.rankingEnabled ? "Widać je na podium i w rankingu (jeśli jesteś w rankingu). Bez zdjęcia pokazujemy inicjały." : "Bez zdjęcia pokazujemy inicjały." }),
      el("div", { class:"row" }, el("button", { type:"button", onclick(){ file.click(); }, text: C.profile.photo ? "Zmień zdjęcie" : "Dodaj zdjęcie" }),
        C.profile.photo ? el("button", { type:"button", class:"ghost", onclick(){ save(null); }, text:"Usuń" }) : null)),
    file);
}
/* collapsible account section; remembers what is open */
function section(key, title, sub, content){ const open = !!(C.openSec || (C.openSec = {}))[key];
  return el("div", { class:"card acc-sec" + (open ? " open" : "") }, el("button", { type:"button", class:"acc-head", "aria-expanded":String(open), onclick(){ C.openSec[key] = !open; render(); } },
      el("span", { class:"stack", style:"gap:1px;text-align:left" }, el("b", { text:title }), el("span", { class:"small muted", text:sub })), el("span", { class:"acc-chev", "aria-hidden":"true", text:"⌄" })),
    open ? el("div", { class:"stack acc-body" }, content()) : null); }
function accountView(){
  const nameIn = el("input", { id:"acc-name", maxlength:"60", value:(C.profile && C.profile.name) || "" });
  return [C.profile.guest ? convertCard() : null, photoCard(), el("div", { class:"card" }, el("h2", { text:"Twoje konto" }),
      el("p", { class:"small muted", text: C.profile.guest ? "Konto gościa (bez e-maila)" : C.session.user.email }),
      S.config.rankingEnabled ? el("label", { class:"row", style:"flex-wrap:nowrap;cursor:pointer" },
        el("input", { id:"rank-show", type:"checkbox", style:"width:auto", checked: (C.profile.consent && C.profile.consent.ranking) || null,
          onchange(ev){ const on = ev.target.checked; saveConsent({ ranking:on }, on ? "Pokazujesz się w rankingu" : "Usunięto Cię z rankingu"); } }),
        el("span", { text:"Pokazuj mnie w rankingu grupy (imię i wyniki)" })) : null,
      el("label", { class:"f" }, "Imię widoczne dla trenera", nameIn),
      el("button", { async onclick(){ const n = nameIn.value.trim(); if (!n){ toast("Wpisz imię."); return; }
        const { error } = await HZ.api.updateName(C.session.user.id, n);
        if (error){ toast(HZ.dbError(error)); return; } C.profile.name = n; syncRanking(); toast("Zapisano imię"); render(); }, text:"Zapisz imię" })),
    el("div", { class:"card" }, el("h3", { text:"Masa ciała (opcjonalnie)" }),
      bwForm("Służy tylko do rankingu siły względnej (% masy ciała). Widzisz ją Ty i trener, inni tylko procenty."),
      C.profile.consent && C.profile.consent.health ? el("button", { class:"ghost", style:"align-self:flex-start", onclick(){ saveConsent({ health:false }, "Usunięto masę ciała i wycofano zgodę"); }, text:"Wycofaj zgodę i usuń masę ciała" }) : null),
    HZ.reminderCard(),
    section("comfort", "Wygląd i wygoda", "większy tekst, tryb prosty, motyw", () => [HZ.uxCard(render), HZ.themeCard(render)]),
    section("help", "Pomoc i aplikacja", "instrukcja, dodanie do ekranu głównego", () => [
      el("div", { class:"stack", style:"gap:6px" }, el("p", { class:"small muted", text:"Krótka instrukcja: wpisywanie serii, podpowiedzi ciężaru, postępy i ranking." }),
        el("button", { style:"align-self:flex-start", onclick(){ C.onb = 1; C.onbAccepted = true; render(); }, text:"Pokaż instrukcję" })),
      HZ.installCard(render)]),
    section("privacy", "Twoje dane (RODO)", "pobierz dane, usuń konto", () => [privacyCard()]),
    C.profile.guest ? null : el("div", { class:"card" }, el("h3", { text:"Zmień hasło" }), el("p", { class:"small muted", text:"Wyślemy na Twój e-mail link do ustawienia nowego hasła." }),
      el("button", { async onclick(ev){ ev.currentTarget.disabled = true; try { await HZ.resetPassword(C.session.user.email); toast("Wysłano link. Sprawdź skrzynkę."); } catch(e){ toast(HZ.authMsg(e)); } }, text:"Wyślij link do zmiany hasła" })),
    el("div", { class:"row" },
      logoutButton(),
      C.profile && C.profile.is_admin ? el("a", { href:"admin.html", class:"small", text:"Panel trenera →" }) : null)];
}

/* RODO: download my data (art. 15, 20) and delete my account (art. 17) */
function privacyCard(){
  const guest = C.profile.guest;
  const passIn = guest ? null : el("input", { id:"del-pass", type:"password", autocomplete:"current-password", placeholder:"Twoje hasło" });
  return el("div", { class:"card" }, el("h3", { text:"Twoje dane (RODO)" }),
    el("p", { class:"small muted" }, "Zgody udzielone: ", (C.profile.consent && C.profile.consent.at) ? new Date(C.profile.consent.at).toLocaleString("pl-PL") : "–", ". ", HZ.policyLink()),
    el("button", { async onclick(ev){ ev.currentTarget.disabled = true; const { data, error } = await HZ.api.exportMyData(C.session.user.id); ev.currentTarget.disabled = false;
      if (error){ toast(HZ.dbError(error)); return; }
      const a = el("a", { href:URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type:"application/json" })), download:`moje-dane-hubzone-${HZ.todayISO()}.json` });
      document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); toast("Pobrano Twoje dane"); }, text:"Pobierz moje dane (JSON)" }),
    C.confirmDelete ? el("div", { class:"stack", style:"gap:8px;border:1px solid var(--bad);border-radius:8px;padding:10px" },
        el("p", { class:"small", text:"Usuniemy na stałe Twoje konto, profil, wszystkie wyniki treningowe i wpis w rankingu. Tego nie da się cofnąć." + (guest ? "" : " Wpisz hasło, żeby potwierdzić.") }),
        passIn,
        el("div", { class:"row" },
          el("button", { class:"danger", async onclick(ev){ if (passIn && !passIn.value){ toast("Wpisz hasło."); return; } ev.currentTarget.disabled = true;
            const { error } = await HZ.api.deleteMyAccount(C.session.user.id, passIn ? passIn.value : "");
            if (error){ ev.currentTarget.disabled = false; toast(HZ.authMsg(error) || HZ.dbError(error)); return; }
            try { localStorage.removeItem(draftsKey()); localStorage.removeItem(ownKey()); localStorage.removeItem("hz-email"); } catch(e){}
            C.confirmDelete = false; toast("Konto i dane zostały usunięte."); }, text:"Usuń konto na stałe" }),
          el("button", { onclick(){ C.confirmDelete = false; render(); }, text:"Anuluj" })))
      : el("button", { class:"ghost danger", style:"align-self:flex-start", onclick(){ C.confirmDelete = true; render(); }, text:"Usuń konto i wszystkie dane" }));
}

/* ---------- account without profile (e.g. registration interrupted) ---------- */
function joinCard(){
  const nameIn = el("input", { id:"jn-name", maxlength:"60", placeholder:"np. Kasia", value:HZ.api.googleName() });
  const codeIn = el("input", { id:"jn-code", autocomplete:"off", placeholder:"kod od trenera", style:"text-transform:uppercase", value:HZ.inviteCode });
  return el("div", { class:"card auth" }, el("h2", { text:"Dokończ zakładanie konta" }),
    el("p", { class:"small muted", text:`Zalogowano jako ${C.session.user.email}. Podaj imię i kod klubu od trenera.` }),
    el("label", { class:"f" }, "Imię", nameIn), el("label", { class:"f" }, "Kod klubu", codeIn),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, el("input", { id:"jn-age", type:"checkbox", style:"width:auto;margin-top:3px" }),
      el("span", {}, "Mam ukończone 16 lat i zapoznałem/-am się z ", HZ.policyLink("polityką prywatności"), ". (wymagane)")),
    el("button", { class:"primary", async onclick(ev){ const name = nameIn.value.trim().slice(0,60), code = codeIn.value.trim().toUpperCase();
      if (!name || !code){ toast("Wpisz imię i kod klubu."); return; }
      if (!document.getElementById("jn-age").checked){ toast("Zaznacz zgodę (16+ i polityka prywatności)."); return; }
      ev.currentTarget.disabled = true;
      const { error } = await HZ.api.createProfile(C.session.user.id, { name, email:C.session.user.email, joinCode:code, consent:HZ.makeConsent(null, { age16:true }) });
      if (error){ toast(error.code === "permission-denied" ? "Nieprawidłowy kod klubu." : HZ.dbError(error)); render(); return; }
      C.loaded = false; render(); loadAll(); }, text:"Gotowe" }),
    logoutButton("ghost"));
}

/* suggested / trainer-approved weight → working sets and warm-ups filled in automatically (until the client types something) */
function autoFill(d, st, sets, ex, sg){
  d.autoLoad = d.autoLoad || {};
  const work = sets.filter(x => !x.warmup), warm = sets.filter(x => x.warmup), key = sg && sg.next != null ? JSON.stringify(sg.next) : null;
  const typed = work.some(x => x.reps != null) || warm.some(x => x.reps != null);
  const prev = d.autoLoad[st.id];
  // old drafts (opened before the tip / trainer's plan existed): update once while no reps are typed and all working sets have the same weight
  const same = work.every(x => JSON.stringify(x.load) === JSON.stringify(work[0] && work[0].load));
  const untouched = !typed && (prev === undefined ? same : work.every(x => x.load == null || x.load === "" || JSON.stringify(x.load) === prev));
  let changed = false;
  if (key && untouched && work.some(x => JSON.stringify(x.load) !== key)){ work.forEach(x => { x.load = sg.next; }); warm.forEach(x => { if (x.reps == null) x.manual = false; }); changed = true; }
  if (key && untouched) d.autoLoad[st.id] = key;
  // a working weight is known (suggested or typed in by hand) but the warm-up is still empty → calculate it
  const w0 = work[0] && work[0].load;
  if (warm.length && w0 != null && w0 !== "" && (changed || warm.some(x => !x.manual && x.reps == null && (x.load == null || x.load === "")))){
    const before = JSON.stringify(sets); HZ.refreshWarmups(ex, sets); if (JSON.stringify(sets) !== before) changed = true; }
  if (changed) saveDrafts();
  return key && untouched && JSON.stringify(w0) === key ? (sg.kind === "plan" ? "plan" : "tip") : null;
}
/* trainer edits the plan live: number of sets follows the new plan (empty sets only, typed ones stay) */
function reshape(d, st, sets, ex){
  d.shape = d.shape || {}; const key = `${HZ.secOf(st) === "main" ? (st.warmup || 0) : 0}|${st.sets || 3}`;
  if (!d.shape[st.id]){ d.shape[st.id] = key; return; } if (d.shape[st.id] === key) return;
  const [wn, sn] = key.split("|").map(Number);
  let work = sets.filter(x => !x.warmup);
  while (work.length > Math.max(1, sn) && work[work.length - 1].reps == null){ sets.splice(sets.lastIndexOf(work[work.length - 1]), 1); work = sets.filter(x => !x.warmup); }
  while (work.length < sn){ const last = work[work.length - 1]; sets.push({ load: last ? last.load : null, reps:null, rir:null }); work = sets.filter(x => !x.warmup); }
  let warm = sets.filter(x => x.warmup);
  while (warm.length > wn && warm[warm.length - 1].reps == null){ sets.splice(sets.indexOf(warm[warm.length - 1]), 1); warm = sets.filter(x => x.warmup); }
  if (warm.length < wn){ const add = wn - warm.length; for (let i = 0; i < add; i++) sets.splice(warm.length, 0, { load:null, reps:null, rir:null, warmup:true }); HZ.refreshWarmups(ex, sets); }
  d.shape[st.id] = key; saveDrafts();
}
let liveTimer = null, liveKey = "";
function livePoll(){
  if (liveTimer) return;
  liveTimer = setInterval(async () => { if (document.visibilityState !== "visible" || C.tab !== "today" || !C.session) return;
    const before = JSON.stringify(S.workouts); await HZ.loadWorkouts().catch(() => {}); const after = JSON.stringify(S.workouts);
    if (before !== after){ const w = S.workouts.find(x => x.id === currentId()); if (w && !isLocked(w)) toast("Trener zaktualizował trening"); render(); } }, 30000);
}
function groupChooser(same){
  return [el("div", { class:"card" }, el("h2", { text:"Na który trening przyszedłeś/-aś?" }),
    el("p", { class:"small muted", text:`${HZ.fmtDate(same[0].date, true)} – wybierz swoje zajęcia.` }),
    el("div", { class:"stack", style:"gap:8px" }, same.map(x => el("button", { class:"primary", onclick(){ C.sel = x.id; render(); }, text: (HZ.groupName(x.group) || "Trening") + (x.title ? " · " + x.title : "") }))))];
}

/* ---------- training not started by the trainer yet (or already finished) ---------- */
let lockPoll = null;
function lockedView(ws, w, saved){
  clearInterval(lockPoll);
  if (!w.closedAt) lockPoll = setInterval(async () => { if (document.visibilityState !== "visible" || C.tab !== "today") return;
    await HZ.loadWorkouts().catch(() => {}); const nw = S.workouts.find(x => x.id === w.id); if (nw && nw.open){ clearInterval(lockPoll); toast("Trening się zaczął – wpisuj serie!"); render(); } }, 15000);
  const pick = el("span", { class:"chip", text:HZ.fmtDate(w.date, true) });
  const names = HZ.orderStations(w.stations || []).filter(st => HZ.secOf(st) === "main" || HZ.feat("acc", C.profile)).map(st => (HZ.exById(st.exId) || {}).name).filter(Boolean);
  return [el("div", { class:"row between" }, el("h2", { text: w.title || `Trening #${HZ.workoutNo(w.id)}` }), pick),
    el("div", { class:"card locked" }, el("h3", { text: w.closedAt ? "Trening zakończony" : "Trening jeszcze się nie zaczął" }),
      el("p", { class:"small muted", text: w.closedAt ? "Trener zamknął wpisywanie wyników z tego treningu." : "Trener otworzy wpisywanie na zajęciach. Strona sama to wykryje, możesz też odświeżyć." }),
      names.length ? el("p", { class:"small", text:"W planie: " + names.join(", ") }) : null,
      w.closedAt ? null : el("button", { async onclick(ev){ ev.currentTarget.disabled = true; await HZ.loadWorkouts().catch(() => {}); render(); }, text:"Odśwież" })),
    saved ? el("div", { class:"card" }, el("h3", { text:"Twoje wyniki" }), el("div", { class:"list" }, (saved.entries || []).map(e => el("div", { class:"stack", style:"gap:2px" },
      el("b", { text:e.exName }), el("span", { class:"num", text:HZ.setsText(e, rirOn()) }))))) : null];
}
/* "did something hurt?" (beta, trainer switches it on) */
function painBox(d){
  return el("div", { class:"stack", style:"gap:8px" },
    el("div", { class:"row between" }, el("span", { style:"font-weight:600", text:"Czy coś bolało?" }), el("span", { class:"chip", text:"beta" })),
    el("div", { class:"modes", role:"group", "aria-label":"Czy coś bolało" },
      el("button", { type:"button", "aria-pressed":String(!d.painOn), onclick(){ d.painOn = false; saveDrafts(); render(); }, text:"Nie" }),
      el("button", { type:"button", "aria-pressed":String(!!d.painOn), onclick(){ d.painOn = true; saveDrafts(); render(); }, text:"Tak" })),
    d.painOn ? el("div", { class:"pain stack", style:"gap:8px" },
      el("label", { class:"f" }, "Co i kiedy bolało? (np. kolano przy przysiadzie)", el("textarea", { id:"pain-txt", maxlength:"200", value:d.pain || "", oninput(e){ d.pain = e.target.value; saveDrafts(); } })),
      el("p", { class:"small", style:"margin:0" }, el("b", { text:"Rekomendacja: " }), "zmniejsz ciężar w tym ćwiczeniu albo zapytaj trenera o zalecenie. Jeśli ból jest ostry lub nie mija – przerwij ćwiczenie i powiedz trenerowi."),
      el("p", { class:"small muted", style:"margin:0", text:"Tę informację widzi tylko trener. To dane o zdrowiu – zapisujemy je tylko wtedy, gdy sam/-a je wpiszesz." })) : null);
}

/* ---------- guest ---------- */
function guestForm(){
  const nameIn = el("input", { id:"gs-name", autocomplete:"given-name", maxlength:"60", placeholder:"np. Kasia" });
  const codeIn = el("input", { id:"gs-code", autocomplete:"off", placeholder:"kod od trenera", style:"text-transform:uppercase", value:HZ.inviteCode });
  const age = el("input", { id:"gs-age", type:"checkbox", style:"width:auto;margin-top:3px" });
  const rank = el("input", { id:"gs-rank", type:"checkbox", style:"width:auto;margin-top:3px" });
  const msg = el("p", { class:"small", role:"alert", style:"color:var(--bad)" });
  const btn = el("button", { type:"submit", class:"primary", text:"Wchodzę" });
  const form = el("form", { class:"card", novalidate:true },
    el("div", { class:"stack", style:"gap:4px" }, el("h2", { text:"Witaj na treningu!" }),
      el("p", { class:"small muted", text:"Wpisz imię i zapisuj swoje serie. Bez e-maila i hasła. Po kilku treningach możesz założyć konto, a wszystkie wyniki zostaną." })),
    el("label", { class:"f" }, "Imię", nameIn),
    HZ.inviteCode ? el("p", { class:"small muted", text:"✓ Kod klubu z zaproszenia" }) : el("label", { class:"f" }, "Kod klubu", codeIn),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, age,
      el("span", {}, "Mam ukończone 16 lat i zapoznałem/-am się z ", HZ.policyLink("polityką prywatności"), ". (wymagane)")),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, rank,
      el("span", { text:"Chcę być widoczny/-a w rankingu grupy. (dobrowolne)" })),
    el("p", { class:"small muted", text:"Wyniki gościa są przypisane do tego telefonu i przeglądarki. Nie czyść danych przeglądarki, zanim założysz konto." }),
    msg, btn,
    el("div", { class:"row between small" },
      el("button", { type:"button", class:"link", onclick(){ C.authMode = "login"; render(); }, text:"Mam konto – zaloguj" }),
      el("button", { type:"button", class:"link", onclick(){ C.authMode = "register"; render(); }, text:"Załóż pełne konto" })));
  form.addEventListener("submit", async ev => { ev.preventDefault(); msg.textContent = "";
    const name = nameIn.value.trim().slice(0, 60), code = (codeIn.value || HZ.inviteCode).trim().toUpperCase();
    if (!name){ msg.textContent = "Wpisz imię."; return; }
    if (!code){ msg.textContent = "Wpisz kod klubu od trenera."; return; }
    if (!age.checked){ msg.textContent = "Zaznacz, że masz ukończone 16 lat i znasz politykę prywatności."; return; }
    btn.disabled = true;
    try { await HZ.api.startGuest({ name, joinCode:code, ranking:rank.checked }); }
    catch(e){ msg.textContent = HZ.authMsg(e); btn.disabled = false; } });
  return form;
}
function guestBanner(){
  const n = C.logs.length, lim = S.config.guestLimit;
  const text = n === 0 ? "Jesteś tu jako gość. Wpisuj serie normalnie, trener je widzi."
    : `Masz ${n} ${HZ.plural(n, "trening", "treningi", "treningów")} zapisane jako gość. Załóż konto, żeby ich nie stracić i logować się na każdym telefonie.`;
  return el("div", { class: n >= 2 ? "notice" : "card guest-cta" }, el("span", { class:"small", text: text + (lim ? ` Limit dla gości: ${lim}.` : "") }),
    n ? el("button", { class: n >= 2 ? "primary" : "", onclick(){ C.tab = "account"; render(); window.scrollTo(0, 0); }, text:"Załóż konto" }) : null);
}
function convertCard(){
  const emailIn = el("input", { id:"cv-email", type:"email", autocomplete:"email" });
  const passIn = el("input", { id:"cv-pass", type:"password", autocomplete:"new-password", minlength:String(HZ.MIN_PASSWORD) });
  const msg = el("p", { class:"small", role:"alert", style:"color:var(--bad)" });
  const btn = el("button", { class:"primary", text:"Załóż konto i zachowaj wyniki" });
  btn.addEventListener("click", async () => { msg.textContent = "";
    const email = emailIn.value.trim().toLowerCase(), pass = passIn.value;
    if (!/^\S+@\S+\.\S+$/.test(email)){ msg.textContent = "Wpisz poprawny adres e-mail."; return; }
    const pp = HZ.passwordProblem(pass, email); if (pp){ msg.textContent = pp; return; }
    btn.disabled = true;
    const { error } = await HZ.api.convertGuest(C.session.user.id, email, pass);
    btn.disabled = false;
    if (error){ msg.textContent = error.code === "auth/email-already-in-use" ? "Ten e-mail ma już konto. Użyj innego adresu albo poproś trenera o pomoc." : (HZ.authMsg(error) || HZ.dbError(error)); return; }
    C.session.user.email = email; C.session.user.guest = false; C.profile.email = email; C.profile.guest = false;
    HZ.LS.set("hz-email", email); toast("Gotowe! Masz konto, wszystkie wyniki zostały."); render(); });
  return el("div", { class:"card", style:"border-color:var(--accent)" }, el("h2", { text:"Załóż konto" }),
    el("p", { class:"small", text:`Twoje ${C.logs.length} ${HZ.plural(C.logs.length, "trening", "treningi", "treningów")} i rekordy zostaną. Potem zalogujesz się e-mailem na dowolnym telefonie.` }),
    HZ.googleOk() ? el("button", { type:"button", class:"google-btn", async onclick(e){ msg.textContent = ""; const b = e.currentTarget; b.disabled = true;
      const { data:email, error } = await HZ.api.linkGoogle(C.session.user.id); b.disabled = false;
      if (error){ msg.textContent = HZ.authMsg(error) || (error.code ? HZ.dbError(error) : ""); return; }
      C.session.user.email = email; C.session.user.guest = false; C.profile.email = email; C.profile.guest = false;
      toast("Gotowe! Konto połączone z Google, wszystkie wyniki zostały."); render(); } }, HZ.googleIcon(), el("span", { text:"Połącz z Google" })) : null,
    HZ.googleOk() ? el("div", { class:"or-line" }, el("span", { text:"albo e-mail i hasło" })) : null,
    el("label", { class:"f" }, "E-mail", emailIn), el("label", { class:"f" }, `Hasło (min. ${HZ.MIN_PASSWORD} znaków, litera i cyfra)`, passIn), msg, btn);
}
/* guests lose access after signing out, so ask first */
function logoutButton(cls){
  if (C.profile && C.profile.guest && C.confirmOut) return el("div", { class:"stack", style:"gap:6px" },
    el("p", { class:"small", style:"color:var(--bad)", text:"Jako gość po wylogowaniu nie wrócisz do swoich wyników. Najpierw załóż konto." }),
    el("div", { class:"row" }, el("button", { class:"danger", onclick(){ HZ.api.signOut(); }, text:"Wyloguj mimo to" }), el("button", { onclick(){ C.confirmOut = false; render(); }, text:"Anuluj" })));
  return el("button", { class:cls || null, onclick(){ if (C.profile && C.profile.guest){ C.confirmOut = true; render(); return; } HZ.api.signOut(); }, text:"Wyloguj się" });
}

/* ---------- boot ---------- */
if (!HZ.ready){ render(); return; }
render();
HZ.api.onAuth(session => {
  const was = C.session && C.session.user.id;
  C.session = session;
  if (!session){ C.loaded = false; C.profile = null; C.logs = []; C.confirmOut = false; C.authMode = ["register", "guest"].includes(C.authMode) ? C.authMode : "login"; render(); return; }
  if (was !== session.user.id){ C.loaded = false; render(); setTimeout(loadAll, 0); }
});
})();
