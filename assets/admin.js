/* Hubzone Weightlifting e-Dziennik — panel trenera */
(function(){
"use strict";
const { el, S, toast } = HZ;
const app = document.getElementById("app");
const A = { session:null, profile:null, checked:false, authMode:"login", tab:(t => t === "fame" ? "ranking" : t)(HZ.LS.get("hz-admin-tab")) || "workouts",
  clients:[], stats:{}, editW:null, editC:null, confirmDel:null, res:{ wid:null, rows:null, loading:false }, clientId:null, clientLogs:null, joinCode:undefined, error:null };

function render(){ HZ.swap(app, view(), A.session ? A.tab + (A.showQr ? "-qr" : LV ? "-live" : "") : "pre"); }

/* the trainer stays signed in (no idle sign-out) – he signs out himself with "Wyloguj" */

async function loadAll(){
  try {
    const pr = await HZ.api.profile(A.session.user.id);
    if (pr.error && pr.error.code !== "permission-denied") throw pr.error;
    A.profile = pr.data; A.checked = true;
    if (!A.profile || !A.profile.is_admin){ render(); return; }
    await Promise.all([HZ.loadConfig(), HZ.loadWorkouts(), loadClients(), loadSettings()]);
    HZ.api.allFeedback().then(r => { A.feedback = Object.fromEntries((r.data || []).map(f => [f.id, f])); });
    HZ.api.templates().then(r => { A.templates = r.data || []; });
    if (HZ.feat("signups")) HZ.api.allSignups().then(r => { A.signups = r.error ? {} : r.data; render(); });
    Promise.all((A.admins || []).map(x => HZ.api.deleteRanking(x.id))).catch(() => {});   // trainers never appear in the ranking
    if (S.config.rankingEnabled !== false) HZ.loadChampions().then(() => refreshRanking()).then(async () => {
      const saved = await HZ.freezeChampions({ users:[...(A.admins || []), ...A.clients], logs:A.allLogs || [], appr:A.appr || {}, hidden:new Set((A.rankRows || []).filter(r => r.hidden).map(r => r.id)) }).catch(() => 0);
      if (saved) toast("🏆 Zapisano zwycięzców poprzedniego miesiąca – talerze są już widoczne"); else if (HZ.champErr) toast("Nie udało się zapisać zwycięzców miesiąca – zaktualizuj reguły bazy (Opcje → Kopia zapasowa i baza)"); render(); }).catch(() => {});   // keep everybody's ranking row fresh as soon as the trainer logs in
    A.error = null;
  } catch(e){ console.error(e); A.error = "Nie udało się wczytać danych. Sprawdź połączenie i odśwież stronę."; A.checked = true; }
  render();
}
/* recalculate everyone's ranking from all trainings and save it, so clients see the same, current numbers */
async function refreshRanking(){
  const res = await HZ.rebuildRanking({ users:[...(A.admins || []), ...A.clients], logs:A.allLogs || [], appr:A.appr || {} });
  if (res.denied && !A.deniedShown){ A.deniedShown = true; toast("Części wierszy rankingu nie zapisano: wgraj nowe reguły bazy (skrypt u.py)."); }
  if (res.error) toast(HZ.dbError(res.error));
  A.rankRows = res.rows;
}
async function loadClients(){
  const [pr, lg, ap] = await Promise.all([HZ.api.users(), HZ.api.allLogs(), HZ.api.allApprovals()]);
  if (pr.error) throw pr.error; if (lg.error) throw lg.error;
  A.appr = Object.fromEntries(((ap && ap.data) || []).map(a => [a.id, a])); HZ.applyHolo();
  A.admins = pr.data.filter(p => p.is_admin);
  A.clients = pr.data.filter(p => !p.is_admin).sort((a,b) => (a.name || "").localeCompare(b.name || "", "pl"));
  A.stats = {}; A.allLogs = lg.data;
  for (const l of lg.data){ const s = A.stats[l.user_id] || (A.stats[l.user_id] = { n:0, last:null, fsum:0, fn:0 });
    s.n++; if (!s.last || l.date > s.last) s.last = l.date; if (l.fatigue != null){ s.fsum += l.fatigue; s.fn++; } }
}
async function loadSettings(){ const r = await HZ.api.getClub(); if (r.error) throw r.error; A.joinCode = r.data; }

function view(){
  if (!HZ.ready) return [header(), ...HZ.setupNeeded()];
  if (!A.session && !HZ.authKnown) return [header(), HZ.authWait(render)];
  if (!A.session) return [header(), el("div", { class:"auth" }, HZ.authView({ mode:A.authMode, allowRegister:false, onMode: m => { A.authMode = m; render(); },
    title: A.authMode === "login" ? "Panel trenera" : null, sub: A.authMode === "login" ? "Dostęp tylko dla kont z rolą trenera." : null }))];
  if (!A.checked) return [header(), el("div", { class:"empty", text:"Sprawdzam uprawnienia…" })];
  if (A.error) return [header(), el("div", { class:"empty" }, el("p", { text:A.error }), el("button", { onclick(){ A.checked = false; render(); loadAll(); }, text:"Spróbuj ponownie" }))];
  if (!A.profile || !A.profile.is_admin) return [header(), el("div", { class:"card auth" }, el("h2", { text:"Brak uprawnień trenera" }),
    el("p", { class:"muted", text:`Konto ${A.session.user.email} nie ma roli trenera. Zaloguj się kontem trenera albo nadaj tę rolę w Firebase (instrukcja w README).` }),
    el("div", { class:"row" }, el("button", { onclick(){ HZ.api.signOut(); }, text:"Wyloguj się" }), el("a", { href:"./", class:"small", text:"Przejdź do panelu klienta" })))];
  const warn = !A.joinCode ? el("div", { class:"notice" }, "Kod klubu nie jest ustawiony, więc konto może założyć każdy, kto zna link. ",
    el("button", { class:"link", onclick(){ A.tab = "settings"; A.setPage = "club"; HZ.LS.set("hz-admin-tab", "settings"); render(); }, text:"Ustaw kod" })) : null;
  if (A.showQr) return [qrScreen()];
  if (LV && A.clients.length && S.workouts.some(w => w.id === LV.wid)) return [liveScreen()];
  return [header(), warn, HZ.tabBar([["workouts","Treningi"],["results","Wyniki","Wyniki", pendingAll().length || null],["clients","Klienci"],["ranking","Ranking"],["settings","Opcje"]], A.tab, k => { if (k === A.tab || k === "settings"){ A.setPage = null; A.exPage = null; } if (k === "clients") A.clientId = null; A.tab = k; A.entry = null; HZ.LS.set("hz-admin-tab", k); render(); }), el("div", { class:"view v-" + A.tab }, ...[body()].flat(Infinity).filter(Boolean)), HZ.footer()];
}
function header(){
  return el("header", { class:"top" }, HZ.brand("Panel trenera"),
    A.session && A.profile && A.profile.is_admin ? el("div", { class:"row" }, el("button", { class:"primary", onclick(){ A.showQr = true; render(); }, text:"Kod QR" })) : null);
}
function body(){
  if (A.entry) return entryView();
  if (!S.config.exercises.length && A.tab !== "settings") return [setupEmpty()];
  if (A.tab === "settings") return settingsView();
  if (A.tab === "results") return resultsView();
  if (A.tab === "clients") return clientsView();
  if (A.tab === "ranking"){
    if (!A.rankRows){ refreshRanking().then(() => render());
      return [HZ.skeleton(2)]; }
    const inRank = new Set(A.rankRows.map(x => x.id));
    const missing = A.clients.filter(c => !inRank.has(c.id)).map(c => {
      const cs = c.consent || {}, n = (A.stats[c.id] || { n:0 }).n;
      const why = !cs.ranking ? (c.manual ? "brak zgody – zaznacz ją w karcie klienta (Klienci → imię)" : "nie włączył/-a rankingu – w aplikacji: Konto → „Pokazuj mnie w rankingu”")
        : !n ? "zgoda jest, ale nie ma jeszcze żadnego treningu" : "zgoda jest – kliknij Odśwież";
      return { c, why }; });
    // people whose strength points are only an estimate (no sex / body weight) – this is where women and lighter people lose the most
    const gaps = A.clients.filter(c => inRank.has(c.id)).map(c => { const cs = c.consent || {};
      const why = [c.sex ? null : "płeć", c.bodyweight ? null : (cs.health || c.manual ? "masa ciała" : "masa ciała (klient musi zaznaczyć zgodę na dane o zdrowiu w Konto albo podać Ci ją ustnie)")].filter(Boolean);
      return why.length ? { c, why } : null; }).filter(Boolean);
    const um = Object.fromEntries([...A.clients, ...(A.rankRows || [])].map(u => [u.id, u]));
    const wc = HZ.winnersCard({ force:true, users:um });
    const trainer = () => [
      gaps.length ? HZ.fold("rk-gaps", `Brakuje płci lub masy ciała (${gaps.length})`, "ich punkty siły są tylko szacunkowe", () => [
        el("p", { class:"small muted", text:"Liczymy im średni przelicznik (oznaczone *). Najwięcej tracą na tym kobiety i lżejsze osoby. Uzupełnij dane w karcie klienta albo poproś, żeby wpisali je sami (Konto)." }),
        el("div", { class:"list" }, gaps.map(({ c, why }) => el("div", { class:"row between", style:"flex-wrap:nowrap;gap:8px" },
          el("span", {}, el("b", { text:c.name || "Klient" }), el("span", { class:"small muted", text:" – brak: " + why.join(", ") })),
          el("button", { class:"ghost small", style:"flex:none", onclick(){ A.tab = "clients"; HZ.LS.set("hz-admin-tab", "clients"); openClient(c.id); }, text:"Uzupełnij →" }))))], render) : null,
      missing.length ? HZ.fold("rk-miss", `Nie ma w rankingu (${missing.length})`, "brak zgody albo treningu", () => [
        el("p", { class:"small muted", text:"Ranking pokazuje tylko osoby, które się na to zgodziły (RODO). Klient z kontem włącza to sam; za klienta bez konta zaznaczasz zgodę Ty." }),
        el("div", { class:"list" }, missing.map(({ c, why }) => el("div", { class:"row between", style:"flex-wrap:nowrap" },
          el("button", { class:"link", onclick(){ openClient(c.id); }, text:c.name || c.email || "Klient" }), el("span", { class:"small muted", style:"text-align:right", text:why }))))], render) : null,
      wc ? HZ.fold("rk-win", "Podgląd karty zwycięzców", "klienci zobaczą ją na pierwszym treningu miesiąca", () => [wc], render) : null,
      overallSim(A.rankRows),
      el("div", { class:"row" }, el("button", { onclick(){ A.rankRows = null; render(); }, text:"Odśwież" }),
        el("span", { class:"small muted", text: S.config.rankingEnabled ? "Klienci widzą ranking. Osoby ukryte widzisz tylko Ty." : "Ranking jest wyłączony dla klientów (Opcje → Funkcje)." }))];
    return HZ.rankPage({ rows:A.rankRows, users:um, meId:null, rerender:render, trainer, view:{ showHidden:true } });
  }
  return workoutsView();
}

/* ---------- first run ---------- */
function setupEmpty(){
  return el("div", { class:"empty" }, el("h3", { text:"Zacznij od listy ćwiczeń i gum" }),
    el("p", { class:"small", text:"Dodaj ćwiczenia ze stacji i kolory gum w kolejności od najmocniejszej. Możesz też wczytać przykładowy zestaw i go poprawić." }),
    el("div", { class:"row", style:"justify-content:center" },
      el("button", { class:"primary", onclick(){ A.tab = "settings"; A.exPage = "list"; render(); }, text:"Dodaj ćwiczenia" }),
      el("button", { async onclick(ev){ ev.currentTarget.disabled = true;
        const bands = [["Czarna","#222222"],["Fioletowa","#7048E8"],["Zielona","#2F9E44"],["Czerwona","#E03131"],["Żółta","#FAB005"]].map(([name,color]) => ({ id:HZ.uuid(), name, color }));
        const exercises = [["Przysiad ze sztangą","kg",1.25,2.5,20],["Wyciskanie hantli","kg",1,2,null],["Martwy ciąg rumuński","kg",1.25,2.5,20],["Podciąganie","band",1.25,2.5,null],["Pompki","kg",1.25,2.5,null]].map(([name,type,incMin,incMax,warmStart]) => ({ id:HZ.uuid(), name, type, incMin, incMax, warmStart }));
        const { error } = await HZ.api.saveLibrary({ exercises, bands });
        if (error){ toast(HZ.dbError(error)); render(); return; }
        await HZ.loadConfig(); toast("Wczytano przykład. Popraw go w zakładce Opcje."); render(); }, text:"Wczytaj przykład" })));
}

/* ---------- settings: exercises, bands, join code ---------- */
/* client ideas for the app */
function ideasCard(){
  if (A.ideas === undefined){ A.ideas = null; HZ.api.ideas().then(r => { A.ideas = r.error ? [] : r.data; render(); }); }
  const list = A.ideas || [];
  return el("div", { class:"card" }, el("h2", { text: `💡 Pomysły od klientów${list.length ? ` (${list.length})` : ""}` }),
    el("p", { class:"small muted", text:"Co poprawić w aplikacji i jakie funkcje dodać – wysłane spod feedbacku po treningu." }),
    A.ideas === null ? el("p", { class:"small muted", text:"Wczytuję…" }) : !list.length ? el("p", { class:"small muted", text:"Na razie brak pomysłów." }) :
    el("div", { class:"list" }, list.map(i => el("div", { class:"stack idea-item" },
      el("div", { class:"row", style:"justify-content:space-between;flex-wrap:nowrap" },
        el("b", { text:(i.name || "Klient") + " · " + HZ.fmtDate((i.at || "").slice(0, 10)) }),
        el("button", { class:"ghost small", async onclick(e){ e.currentTarget.disabled = true; const r = await HZ.api.deleteIdea(i.id); if (r && r.error) return HZ.toast("Nie udało się usunąć"); A.ideas = A.ideas.filter(x => x.id !== i.id); render(); }, text:"Usuń" })),
      el("span", { style:"white-space:pre-wrap", text:i.text })))),
    el("button", { class:"ghost", onclick(){ A.ideas = undefined; render(); }, text:"Odśwież" }));
}
const confirmDel = e => window.confirm(`Usunąć ćwiczenie „${(e && e.name) || "bez nazwy"}”? Zmiana zapisze się po kliknięciu „Zapisz”.`);
/* trainer-only preview: three ways of one overall (all-category) ranking, computed live from this month's data */
function overallSim(rows){
  const k = HZ.monthKey(), list = (rows || []).filter(r => !r.hidden && r.m && r.m.k === k && (r.m.workouts || 0) > 0)
    .map(r => ({ r, reg:r.m.points || 0, sil:(r.sc && r.sc.main) || 0, post:r.m.prs || 0, pct:r.m.progress || 0, freq:r.m.pos ? r.m.att / r.m.pos : null }));
  if (list.length < 2) return null;
  const N = list.length, place = (key, tie) => { const sorted = [...list].sort((a, b) => b[key] - a[key] || (tie ? b[tie] - a[tie] : 0));
    const pl = new Map(); sorted.forEach((x, i) => pl.set(x, i && sorted[i - 1][key] === x[key] && (!tie || sorted[i - 1][tie] === x[tie]) ? pl.get(sorted[i - 1]) : i + 1)); return pl; };
  const pR = place("reg"), pS = place("sil"), pP = place("post", "pct");
  const max = key => Math.max(1, ...list.map(x => x[key]));
  const mR = max("reg"), mS = max("sil"), mP = max("post");
  const tb = (a, b) => b.reg - a.reg || b.post - a.post || b.sil - a.sil;
  const methods = [
    ["1. Suma miejsc", "1. miejsce = " + N + " pkt, ostatnie = 1 pkt; wszystkie kategorie po równo", x => (N + 1 - pR.get(x)) + (N + 1 - pS.get(x)) + (N + 1 - pP.get(x)), v => `${v} pkt`],
    ["2. Procent lidera", "lider kategorii = 100, reszta proporcjonalnie; suma 3 kategorii", x => Math.round(x.reg / mR * 100 + x.sil / mS * 100 + x.post / mP * 100), v => `${v} / 300`],
    ["3. Suma miejsc, regularność ×2", "jak 1, ale miejsce w regularności liczy się podwójnie", x => 2 * (N + 1 - pR.get(x)) + (N + 1 - pS.get(x)) + (N + 1 - pP.get(x)), v => `${v} pkt`]];
  const ok = x => x.freq == null || x.freq >= 0.75;
  const top = (fn, onlyOk) => list.filter(x => !onlyOk || ok(x)).map(x => ({ x, v:fn(x) })).sort((a, b) => b.v - a.v || tb(a.x, b.x)).slice(0, 3);
  const line = (t, fmt) => el("ol", { class:"sim-top" }, t.map(({ x, v }) => el("li", {},
    el("b", { text:x.r.name || "Uczestnik" }), el("span", { class:"small muted", text:` ${fmt(v)} · reg. ${x.reg} (${pR.get(x)}.) · siła ${x.sil}${x.r.sc && x.r.sc.est ? "*" : ""} (${pS.get(x)}.) · postęp ${x.post} (${pP.get(x)}.)${ok(x) ? "" : " · frekw. < 75%"}` }))));
  const hasFreq = list.some(x => !ok(x));
  return HZ.fold("rk-sim", "Symulacja rankingu ogólnego", "3 sposoby liczenia jednej wspólnej tabeli", () => [
    el("p", { class:"small muted", text:`${HZ.monthName(k)} · ${N} ${HZ.plural(N, "osoba", "osoby", "osób")} z treningiem w tym miesiącu. Siła = punkty siły z bojów głównych (najlepszy wynik), regularność i postęp – z tego miesiąca. W nawiasach miejsce w danej kategorii.` }),
    methods.map(([t, d, fn, fmt]) => el("div", { class:"stack", style:"gap:4px;margin-top:10px" },
      el("h3", { text:t }), el("span", { class:"small muted", text:d }), line(top(fn), fmt),
      hasFreq ? el("details", {}, el("summary", { class:"small", text:"Z progiem frekwencji ≥ 75%" }), line(top(fn, true), fmt)) : null))], render);
}
function settingsView(){
  if (!A.editC) A.editC = HZ.clone(S.config);
  const c = A.editC;
  /* exercises: settings → button → list (search, categories) → one exercise's details */
  const exIdx = A.exPage && A.exPage !== "list" ? c.exercises.findIndex(e => e.id === A.exPage) : -1;
  const exEditor = (e, i) => el("div", { class:"stack" },
      el("label", { class:"f" }, "Nazwa ćwiczenia", el("input", { id:`ex-n-${e.id || i}`, maxlength:"80", value:e.name, placeholder:"Nazwa ćwiczenia", oninput(ev){ e.name = ev.target.value; } })),
      el("div", { class:"grid2" },
        el("label", { class:"f", style:"grid-column:1/-1" }, "Kategoria (np. Weightlifting, Handstand)", el("input", { id:`ex-c-${e.id || i}`, list:"ex-cats", maxlength:"40", value:e.cat || "", placeholder:"bez kategorii", oninput(ev){ e.cat = ev.target.value; } })),
        el("label", { class:"f", style:"grid-column:1/-1" }, "Sposób wykonania", el("select", { id:`ex-t-${e.id || i}`, value:`${e.modes === "kg" || e.modes === "band" ? e.modes : "both"}:${e.type}`,
          onchange(ev){ const [m, t] = ev.target.value.split(":"); e.modes = m; e.type = t; render(); } },
          el("option", { value:"both:kg", text:"Ciężar lub guma (domyślnie ciężar)" }), el("option", { value:"both:band", text:"Ciężar lub guma (domyślnie guma)" }),
          el("option", { value:"kg:kg", text:"Tylko ciężar (bez gumy, np. przysiad)" }), el("option", { value:"band:band", text:"Tylko guma" }))),
        el("label", { class:"f", style:"grid-column:1/-1" }, "Kolor i skoki ciężaru", el("select", { id:`ex-k-${e.id || i}`, value:HZ.kindOf(e),
          onchange(ev){ e.kind = ev.target.value; if (e.kind === "heavy"){ e.incMin = 1.25; e.incMax = 2.5; } if (e.kind === "light"){ e.incMin = 2.5; e.incMax = 5; } render(); } },
          el("option", { value:"", text:"Bez koloru" }), el("option", { value:"heavy", text:"🟢 Ciężkie ćwiczenie – małe skoki (1,25–2,5 kg)" }), el("option", { value:"light", text:"🔴 Większe skoki (2,5–5 kg)" }))),
        el("details", { class:"w1", style:"grid-column:1/-1", open: (e.warmStart || (e.warmBand && e.warmBand !== HZ.SCAP) || e.warmLabel || e.warmReps || e.warmLabelBand || e.warmRepsBand || e.warmKgScap) ? true : null },
          el("summary", { text:"Seria wstępna W1 i ranking (ustalasz sam)" }),
          el("div", { class:"grid2", style:"margin-top:8px" },
            el("label", { class:"f" }, "Ciężar W1 (kg)", el("input", { id:`ex-ws-${e.id || i}`, inputmode:"decimal", value: e.warmStart ? HZ.fmtKg(e.warmStart) : "", placeholder:"np. 20 (gryf)", oninput(ev){ e.warmStart = HZ.parseNum(ev.target.value); } })),
            el("label", { class:"f" }, "Gryf (kg)", el("input", { id:`ex-bar-${e.id || i}`, inputmode:"decimal", value: e.bar != null && e.bar !== "" ? HZ.fmtKg(e.bar) : "", placeholder: HZ.barOf({ ...e, type:"kg", bar:null }) ? "20 (auto)" : "brak", title:"Gdy serie główne są ≥ gryf, rozgrzewka nigdy nie schodzi poniżej gryfu. 0 = bez gryfu.", oninput(ev){ const v = ev.target.value.trim(); e.bar = v === "" ? null : HZ.parseNum(v); } })),
            el("label", { class:"f" }, "Guma W1", el("select", { id:`ex-wb-${e.id || i}`, value: e.warmBand || HZ.SCAP, onchange(ev){ e.warmBand = ev.target.value; } },
              el("option", { value:HZ.SCAP, text:"bez gumy (np. aktywacja)" }), el("option", { value:"auto", text:"najmocniejsza guma" }),
              c.bands.filter(b => b.name.trim()).map(b => el("option", { value:b.id, text:b.name })))),
            el("label", { class:"row small", style:"grid-column:1/-1;flex-wrap:nowrap;cursor:pointer;gap:6px" },
              el("input", { id:`ex-bw-${e.id || i}`, type:"checkbox", style:"width:auto", checked: (e.bwBased ?? e.type === "band") || null, onchange(ev){ e.bwBased = ev.target.checked; } }),
              el("span", { text:"Ćwiczenie z masą ciała (podciąganie, dipy): % masy ciała = masa ciała + dociążenie" })),
            el("label", { class:"row small", style:"grid-column:1/-1;flex-wrap:nowrap;cursor:pointer;gap:6px" },
              el("input", { id:`ex-wbk-${e.id || i}`, type:"checkbox", style:"width:auto", checked: (e.warmBandKg ?? false) || null, onchange(ev){ e.warmBandKg = ev.target.checked; } }),
              el("span", { text:"Rozgrzewka na gumie przy ciężarze (np. podciąganie z obciążeniem: guma → bez ciężaru → ~50%)" })),
            el("label", { class:"row small", style:"grid-column:1/-1;flex-wrap:nowrap;cursor:pointer;gap:6px" },
              el("input", { id:`ex-wk-${e.id || i}`, type:"checkbox", style:"width:auto", checked: e.warmKgScap || null, onchange(ev){ e.warmKgScap = ev.target.checked; } }),
              el("span", { text:"Przy ciężarze W1 też bez obciążenia (np. dipy: aktywacja łopatek)" })),
            el("p", { class:"small muted", style:"grid-column:1/-1;margin:4px 0 0", text:"W1 opisujesz osobno dla osób bez gumy (ciężar / sama masa ciała) i dla osób na gumie – np. bez gumy: „podciąganie bez ciężaru”, na gumie: „aktywacja łopatek”." }),
            el("label", { class:"f" }, "W1 bez gumy / z ciężarem: tekst", el("input", { id:`ex-wl-${e.id || i}`, maxlength:"40", value:e.warmLabel || "", placeholder:"np. podciąganie bez ciężaru", oninput(ev){ e.warmLabel = ev.target.value; } })),
            el("label", { class:"f" }, "W1 bez gumy: powtórzenia", el("input", { id:`ex-wr-${e.id || i}`, maxlength:"10", value:e.warmReps || "", placeholder:"np. 3–5", oninput(ev){ e.warmReps = ev.target.value; } })),
            el("label", { class:"f" }, "W1 na gumie: tekst", el("input", { id:`ex-wlb-${e.id || i}`, maxlength:"40", value:e.warmLabelBand || "", placeholder:"np. aktywacja łopatek", oninput(ev){ e.warmLabelBand = ev.target.value; } })),
            el("label", { class:"f" }, "W1 na gumie: powtórzenia", el("input", { id:`ex-wrb-${e.id || i}`, maxlength:"10", value:e.warmRepsBand || "", placeholder:"np. 6–8", oninput(ev){ e.warmRepsBand = ev.target.value; } })))),
        el("label", { class:"f" }, "Skok ciężaru (kg)", el("div", { class:"row", style:"flex-wrap:nowrap;gap:4px" },
          el("select", { id:`ex-lo-${e.id || i}`, "aria-label":"Skok od", value:String(HZ.incRange(e)[0]), onchange(ev){ e.incMin = Number(ev.target.value); } }, [0.25,0.5,1,1.25,2,2.5,5,10].map(v => el("option", { value:String(v), text:HZ.fmtKg(v) }))),
          el("span", { text:"–" }),
          el("select", { id:`ex-hi-${e.id || i}`, "aria-label":"Skok do", value:String(HZ.incRange(e)[1]), onchange(ev){ e.incMax = Number(ev.target.value); } }, [0.25,0.5,1,1.25,2,2.5,5,10].map(v => el("option", { value:String(v), text:HZ.fmtKg(v) })))))));
  const modeTxt = e => e.modes === "kg" ? "ciężar" : e.modes === "band" ? "guma" : e.type === "band" ? "guma / ciężar" : "ciężar / guma";
  const exRow = (e, i) => el("button", { type:"button", class:"ex-item", onclick(){ if (!e.id) e.id = HZ.uuid(); A.exPage = e.id; render(); window.scrollTo(0, 0); } },
    el("span", { class:"ex-item-main" }, el("b", { text: e.name || "(bez nazwy)" }), el("span", { class:"small muted", text:[modeTxt(e), HZ.barOf(e) ? "gryf" : "", e.unit === "s" ? "sekundy" : ""].filter(Boolean).join(" · ") })),
    el("span", { class:"ex-jump " + (HZ.kindOf(e) || ""), title:"Skok ciężaru", text:(([a, b]) => `+${HZ.fmtKg(a)}${a === b ? "" : "–" + HZ.fmtKg(b)} kg`)(HZ.incRange(e)) }), el("span", { class:"ex-item-go", "aria-hidden":"true", text:"›" }));
  const q = (A.exQ || "").trim().toLowerCase();
  const shown = c.exercises.map((e, i) => [e, i]).filter(([e]) => (A.exCat == null || (e.cat || "").trim() === A.exCat) && (!q || (e.name || "").toLowerCase().includes(q)));
  const groups = [...new Set(shown.map(([e]) => (e.cat || "").trim()))].sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b, "pl"));
  const exCard = A.exPage == null ? null
    : exIdx >= 0 ? el("div", { class:"card" },
      el("div", { class:"row between", style:"flex-wrap:nowrap" },
        el("button", { class:"ghost", onclick(){ A.exPage = "list"; render(); window.scrollTo(0, 0); }, text:"‹ Lista ćwiczeń" }),
        el("div", { class:"row", style:"gap:4px;flex-wrap:nowrap" },
          el("button", { class:"ghost", "aria-label":"Wyżej na liście", disabled:exIdx === 0, onclick(){ const i = exIdx; [c.exercises[i-1], c.exercises[i]] = [c.exercises[i], c.exercises[i-1]]; render(); }, text:"↑" }),
          el("button", { class:"ghost", "aria-label":"Niżej na liście", disabled:exIdx === c.exercises.length - 1, onclick(){ const i = exIdx; [c.exercises[i+1], c.exercises[i]] = [c.exercises[i], c.exercises[i+1]]; render(); }, text:"↓" }),
          el("button", { class:"ghost danger", onclick(){ if (!confirmDel(c.exercises[exIdx])) return; c.exercises.splice(exIdx, 1); A.exPage = "list"; render(); }, text:"Usuń" }))),
      el("h2", { text: c.exercises[exIdx].name || "Nowe ćwiczenie" }),
      el("datalist", { id:"ex-cats" }, exCats(c.exercises).map(k => el("option", { value:k }))),
      exEditor(c.exercises[exIdx], exIdx))
    : el("div", { class:"card" },
      el("div", { class:"row between", style:"flex-wrap:nowrap" },
        el("button", { class:"ghost", onclick(){ A.exPage = null; A.exQ = ""; render(); window.scrollTo(0, 0); }, text:"‹ Opcje" }),
        el("button", { class:"primary", onclick(){ const e = { id:HZ.uuid(), name:"", type:"kg", incMin:1.25, incMax:2.5, cat:A.exCat || "" }; c.exercises.push(e); A.exPage = e.id; render(); window.scrollTo(0, 0); }, text:"+ Dodaj" })),
      el("h2", { text:`Ćwiczenia (${c.exercises.length})` }),
      el("p", { class:"small muted", text:"Kliknij ćwiczenie, żeby zmienić szczegóły. Po prawej widać, o ile kg aplikacja każe dokładać." }),
      el("input", { id:"ex-q", type:"search", placeholder:"🔍 Szukaj ćwiczenia…", value:A.exQ || "", oninput(ev){ A.exQ = ev.target.value; const pos = ev.target.selectionStart; render(); const n = document.getElementById("ex-q"); if (n){ n.focus(); try { n.setSelectionRange(pos, pos); } catch(_){} } } }),
      catBar(c),
      shown.length ? groups.map(g => el("div", { class:"ex-group" },
        groups.length > 1 || g ? el("span", { class:"eyebrow ex-group-h", text: g || "Bez kategorii" }) : null,
        el("div", { class:"ex-list tiles" }, shown.filter(([e]) => (e.cat || "").trim() === g).sort((a, b) => (a[0].name || "").localeCompare(b[0].name || "", "pl")).map(([e, i]) => exRow(e, i)))))
        : el("p", { class:"small muted", text:"Brak ćwiczeń dla tego filtra." }));
  const bandCard = el("div", { class:"card" }, el("h2", { text:"Gumy" }),
    el("p", { class:"small muted", text:"Ułóż od najmocniejszej (największa pomoc) do najsłabszej. W polu kg wpisz, ile mniej więcej odciąża guma: jedną liczbę (15) albo zakres (3-5). Klient zobaczy to przy wyborze gumy, a podpowiedź przesuwa go w dół listy." }),
    el("div", { class:"list" }, c.bands.map((b, i) => el("div", { class:"row", style:"flex-wrap:nowrap" },
      el("input", { id:`b-c-${b.id || i}`, type:"color", value:b.color || "#888888", "aria-label":"Kolor gumy", style:"width:46px;padding:2px;flex:none", oninput(ev){ b.color = ev.target.value; } }),
      el("input", { id:`b-n-${b.id || i}`, maxlength:"40", value:b.name, "aria-label":"Nazwa gumy", placeholder:"np. Zielona", oninput(ev){ b.name = ev.target.value; } }),
      el("input", { id:`b-kg-${b.id || i}`, inputmode:"text", value: HZ.bandKgText(b), "aria-label":"Pomoc gumy w kg, np. 15 albo 3-5", placeholder:"kg", style:"width:4.2rem;flex:none;text-align:center;padding-inline:4px",
        oninput(ev){ const r = HZ.parseKgRange(ev.target.value); b.kg = r ? r[0] : null; b.kgMax = r && r[1] !== r[0] ? r[1] : null; } }),
      el("button", { class:"ghost", "aria-label":"W górę", disabled:i === 0, onclick(){ [c.bands[i-1], c.bands[i]] = [c.bands[i], c.bands[i-1]]; render(); }, text:"↑" }),
      el("button", { class:"ghost", "aria-label":"W dół", disabled:i === c.bands.length - 1, onclick(){ [c.bands[i+1], c.bands[i]] = [c.bands[i], c.bands[i+1]]; render(); }, text:"↓" }),
      el("button", { class:"ghost", "aria-label":"Usuń gumę", onclick(){ c.bands.splice(i, 1); render(); }, text:"✕" })))),
    el("div", { class:"row" },
      el("button", { onclick(){ c.bands.push({ id:HZ.uuid(), name:"", color:"#888888", kg:null }); render(); }, text:"+ Dodaj gumę" }),
      c.bands.some(b => b.kg) ? el("button", { class:"ghost", onclick(){ c.bands.sort((a,b) => HZ.bandKgMid(b) - HZ.bandKgMid(a)); render(); }, text:"Ułóż według kg pomocy" }) : null));
  const save = el("div", { class:"row" },
    el("button", { class:"primary", async onclick(ev){ ev.currentTarget.disabled = true; const ok = await saveLibrary(c); if (ok){ A.editC = null; toast("Zapisano ćwiczenia i gumy"); } render(); }, text:"Zapisz zmiany" }),
    el("button", { onclick(){ A.editC = null; render(); }, text:"Cofnij zmiany" }));
  const codeIn = el("input", { id:"join-code", maxlength:"40", value:A.joinCode || "", placeholder:"np. HUBZONE2026", style:"text-transform:uppercase" });
  const codeCard = el("div", { class:"card" }, el("h2", { text:"Kod klubu" }),
    el("p", { class:"small muted", text:"Nowy klient wpisuje ten kod przy zakładaniu konta. Dzięki temu konta nie założy nikt spoza grupy. Zmień kod, jeśli wycieknie; istniejących kont to nie dotyczy." }),
    el("label", { class:"f" }, "Aktualny kod", codeIn),
    el("button", { async onclick(){ const v = codeIn.value.trim().toUpperCase();
      if (v.length < 6){ toast("Kod musi mieć co najmniej 6 znaków (np. litery i cyfry), żeby trudno go było zgadnąć."); return; }
      const { error } = await HZ.api.setClub(v);
      if (error){ toast(HZ.dbError(error)); return; } A.joinCode = v; toast("Zapisano kod klubu"); render(); }, text:"Zapisz kod" }));
  const ownCard = el("div", { class:"card" }, el("h2", { text:"Trening własny" }),
    el("p", { class:"small muted", text:"Zakładka, w której klienci zapisują treningi zrobione poza zajęciami. Te wyniki liczą się do ich postępów i podpowiedzi." }),
    el("label", { class:"row", style:"flex-wrap:nowrap;cursor:pointer" },
      el("input", { id:"own-enabled", type:"checkbox", style:"width:auto", checked: S.config.ownEnabled || null, async onchange(ev){
        const on = ev.target.checked; ev.target.disabled = true;
        const { error } = await HZ.api.setOwnEnabled(on);
        if (error){ toast(HZ.dbError(error)); ev.target.checked = !on; ev.target.disabled = false; return; }
        S.config.ownEnabled = on; if (A.editC) A.editC.ownEnabled = on; toast(on ? "Trening własny włączony dla klientów" : "Trening własny wyłączony"); render(); } }),
      el("span", { text:"Pokaż klientom zakładkę „Trening własny”" })));
  const rankCard = el("div", { class:"card" }, el("h2", { text:"Ranking" }),
    el("p", { class:"small muted", text:"Tabela grupy: punkty za obecność i rekordy, seria piątków z rzędu, progres i tonaż. Każdy klient może się ukryć w ustawieniach konta." }),
    el("label", { class:"row", style:"flex-wrap:nowrap;cursor:pointer" },
      el("input", { id:"rank-enabled", type:"checkbox", style:"width:auto", checked: S.config.rankingEnabled || null, async onchange(ev){
        const on = ev.target.checked; ev.target.disabled = true;
        const { error } = await HZ.api.setRankingEnabled(on);
        if (error){ toast(HZ.dbError(error)); ev.target.checked = !on; ev.target.disabled = false; return; }
        S.config.rankingEnabled = on; toast(on ? "Ranking włączony" : "Ranking wyłączony"); render(); } }),
      el("span", { text:"Pokaż klientom ranking i tabelę ogólną" })));
  const limIn = el("input", { id:"guest-limit", inputmode:"numeric", value:String(S.config.guestLimit || 0), style:"max-width:5rem;text-align:center" });
  const guestCard = el("div", { class:"card" }, el("h2", { text:"Goście" }),
    el("p", { class:"small muted", text:"Nowa osoba może wejść jako gość: tylko imię, bez e-maila. Wyniki zapisują się jak u wszystkich, a po założeniu konta zostają. Możesz wymagać konta po kilku treningach (0 = bez limitu)." }),
    el("div", { class:"row" }, el("span", { class:"small", text:"Gość może zapisać maks.:" }), limIn, el("span", { class:"small", text:"treningów" }),
      el("button", { async onclick(){ const n = Math.max(0, Math.min(20, parseInt(limIn.value, 10) || 0));
        const { error } = await HZ.api.setGuestLimit(n); if (error){ toast(HZ.dbError(error)); return; }
        S.config.guestLimit = n; toast(n ? `Gość musi założyć konto po ${n} ${HZ.plural(n, "treningu", "treningach", "treningach")}` : "Bez limitu dla gości"); render(); }, text:"Zapisz" })));
  const guideCard = el("div", { class:"card" }, el("h2", { text:"Instrukcja dla klientów" }),
    el("p", { class:"small muted", text:"Każdy klient widzi ją raz przy pierwszym wejściu: 1) klauzula RODO i wybór widoczności w rankingu, 2) jak wpisywać trening, 3) postępy, ranking i konto. Klient może ją otworzyć ponownie w Konto." }),
    el("a", { class:"btn primary", style:"align-self:flex-start", href:"./?podglad=instrukcja", text:"👁 Podgląd instrukcji" }));
  if (A.exPage != null) return [exCard, save];
  /* options: a short menu, every item opens its own page */
  const ideasEl = ideasCard(), nIdeas = (A.ideas || []).length, go = (k, ex) => () => { A.setPage = k; A.exPage = ex || null; render(); window.scrollTo(0, 0); };
  const pages = {
    bands: () => [bandCard, save], announce: () => [announceCard()], feats: () => [featCard(), rankCard, ownCard], ideas: () => [ideasEl],
    club: () => [codeCard, guestCard, guideCard], app: () => [HZ.themeCard(render), HZ.installCard(render, { title:"Panel trenera jako aplikacja" }), HZ.progressLegend(true)], data: () => [backupCard(), rulesCard()] };
  if (A.setPage && pages[A.setPage]) return [el("button", { class:"ghost back-btn", onclick:go(null), text:"‹ Opcje" }), ...pages[A.setPage]()];
  const item = (ic, title, sub, on, badge) => el("button", { type:"button", class:"ex-item", onclick:on }, el("span", { class:"menu-ic", "aria-hidden":"true", text:ic }),
    el("span", { class:"ex-item-main" }, el("b", { text:title }), el("span", { class:"small muted", text:sub })), badge ? el("span", { class:"tab-badge", text:String(badge) }) : null, el("span", { class:"ex-item-go", "aria-hidden":"true", text:"›" }));
  const group = (t, ...items) => el("div", { class:"ex-group menu-group" }, el("span", { class:"eyebrow ex-group-h", text:t }), el("div", { class:"ex-list" }, items));
  const cn = c.exercises.length, bn = c.bands.length, sch = S.config.schedule;
  return [group("Trening", item("🏋️", "Ćwiczenia", `${cn} ${HZ.plural(cn, "ćwiczenie", "ćwiczenia", "ćwiczeń")} · skoki, gryf, rozgrzewka`, go(null, "list")),
      item("🎗️", "Gumy", `${bn} ${HZ.plural(bn, "guma", "gumy", "gum")} · kolejność i pomoc w kg`, go("bands"))),
    group("Klienci", item("📢", "Ogłoszenie i termin zajęć", (S.config.announce && S.config.announce.text ? "ogłoszenie jest widoczne" : "brak ogłoszenia") + (sch ? ` · ${HZ.DAY_NAMES[Number(sch.day)]} ${sch.time}` : ""), go("announce")),
      item("🎛️", "Funkcje", "co widzi klient: RIR, cele, ranking, zapisy…", go("feats")),
      item("🔑", "Kod klubu i goście", A.joinCode ? `kod: ${A.joinCode}` : "kod nie jest ustawiony", go("club")),
      item("💡", "Pomysły od klientów", nIdeas ? `${nIdeas} do przeczytania` : "na razie brak", go("ideas"), nIdeas)),
    group("Aplikacja", item("👁", "Widok klienta", "zobacz aplikację tak jak klient", () => { location.href = "./"; }), item("🌗", "Wygląd i instalacja", "jasny lub ciemny, ikona na ekranie głównym", go("app")),
      (() => { const all = HZ.sortedWorkouts().filter(w => (w.stations || []).length), w = all.find(x => x.date >= HZ.todayISO()) || all[all.length - 1];
        return w && A.clients.length ? item("🧪", "Tryb zajęć (beta)", "wypróbuj zegar i stacje przed zajęciami", () => liveOpen(w)) : null; })(),
      item("💾", "Kopia zapasowa i baza", "pobierz dane, zaktualizuj reguły", go("data"))),
    el("button", { class:"ghost", style:"align-self:flex-start", onclick(){ HZ.api.signOut(); }, text:"Wyloguj się" })];
}
/* exercise categories (e.g. Weightlifting, Handstand): sorted lists, every exercise still available everywhere */
const exCats = list => [...new Set(list.map(e => (e.cat || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pl"));
function catBar(c){
  const cats = exCats(c.exercises); if (!cats.length) return null;
  const opts = [[null, "Wszystkie"], ...cats.map(k => [k, k]), ...(c.exercises.some(e => !(e.cat || "").trim()) ? [["", "Bez kategorii"]] : [])];
  return el("div", { class:"chips" }, opts.map(([k, t]) => el("button", { type:"button", class:"pick", "aria-pressed":String(A.exCat === k || (k === null && A.exCat == null)),
    onclick(){ A.exCat = k; render(); }, text: t + (k === null ? "" : ` (${c.exercises.filter(e => (e.cat || "").trim() === k).length})`) })));
}
/* station picker grouped by category; the category matching the training's group goes first */
function exOptions(w){
  const cats = exCats(S.config.exercises), first = HZ.groupsOn() && w && w.group ? HZ.groupName(w.group).toLowerCase() : "";
  if (!cats.length) return S.config.exercises.map(e => el("option", { value:e.id, text:e.name }));
  const order = [...cats].sort((a, b) => (b.toLowerCase() === first) - (a.toLowerCase() === first));
  const other = S.config.exercises.filter(e => !(e.cat || "").trim());
  return [...order.map(k => el("optgroup", { label:k }, S.config.exercises.filter(e => (e.cat || "").trim() === k).map(e => el("option", { value:e.id, text:e.name })))),
    other.length ? el("optgroup", { label:"Inne" }, other.map(e => el("option", { value:e.id, text:e.name }))) : null];
}
async function saveLibrary(c){
  const exercises = c.exercises.filter(e => e.name.trim()).map(e => ({ id:e.id || HZ.uuid(), name:e.name.trim().slice(0,80), type: e.modes === "kg" ? "kg" : e.modes === "band" ? "band" : e.type, modes: e.modes === "kg" || e.modes === "band" ? e.modes : "both", incMin:HZ.incRange(e)[0], incMax:HZ.incRange(e)[1], warmStart: Number(e.warmStart) > 0 ? Number(e.warmStart) : null, bar: e.bar == null || e.bar === "" || isNaN(Number(e.bar)) ? null : Math.max(0, Math.min(50, Number(e.bar))),
    warmBand: e.warmBand || HZ.SCAP, cat:(e.cat || "").trim().slice(0, 40), warmKgScap: !!e.warmKgScap, warmBandKg: !!e.warmBandKg, kind: HZ.kindOf(e), bwBased: e.bwBased ?? e.type === "band", warmLabel:(e.warmLabel || "").trim().slice(0,40), warmReps:(e.warmReps || "").trim().replace(/-/g, "–").slice(0,10), warmLabelBand:(e.warmLabelBand || "").trim().slice(0,40), warmRepsBand:(e.warmRepsBand || "").trim().replace(/-/g, "–").slice(0,10) }));
  const bands = c.bands.filter(b => b.name.trim()).map(b => ({ id:b.id || HZ.uuid(), name:b.name.trim().slice(0,40), color:/^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#888888", kg: Number(b.kg) > 0 ? Math.round(Number(b.kg) * 10) / 10 : null, kgMax: Number(b.kgMax) > Number(b.kg) ? Math.round(Number(b.kgMax) * 10) / 10 : null }));
  const { error } = await HZ.api.saveLibrary({ exercises, bands });
  if (error){ toast(HZ.dbError(error)); return false; }
  await HZ.loadConfig(); return true;
}

/* ---------- workouts ---------- */
function workoutsView(){
  if (A.editW) return [workoutEditor()];
  const allWs = HZ.sortedWorkouts().reverse();
  const ws = HZ.groupsOn() && A.group ? allWs.filter(w => (w.group || "") === A.group) : allWs;
  const nextFri = (() => { const d = new Date(); d.setDate(d.getDate() + (5 - d.getDay() + 7) % 7); return d.toLocaleDateString("sv-SE"); })();
  const out = [
    el("div", { class:"row between" }, el("h2", { text:"Treningi" }), el("button", { class:"primary", onclick(){
    const last = HZ.sortedWorkouts().slice(-1)[0];
    A.editW = { id:null, date:nextFri, title:"", note:"", stations: last ? HZ.clone(last.stations || []).map(s => ({ ...s, id:HZ.uuid() })) : [newStation("main"), newStation("acc")] };
    if (HZ.groupsOn()) A.editW.group = A.group || (last && last.group) || S.config.groups[0].id;
    render(); }, text:"+ Nowy trening" })), HZ.winnersCard({ users:Object.fromEntries((A.rankRows || []).map(u => [u.id, u])) }), alertsCard(), templatesBar(nextFri)];
  if (HZ.groupsOn()) out.push(el("div", { class:"modes", role:"group", "aria-label":"Grupa" },
    [["", "Wszystkie"], ...S.config.groups.map(g => [g.id, g.name])].map(([id, name]) => el("button", { type:"button", "aria-pressed":String((A.group || "") === id), onclick(){ A.group = id; render(); }, text:name }))));
  if (!ws.length) out.push(el("div", { class:"empty", text:"Brak treningów. Dodaj pierwszy piątek, a klienci zobaczą stacje u siebie." }));
  const today = HZ.todayISO(), next = [...ws].reverse().find(w => w.date >= today), rest = ws.filter(w => w !== next);
  const names = w => HZ.orderStations(w.stations || []).filter(x => HZ.secOf(x) === "main").map(x => (HZ.exById(x.exId) || {}).name).filter(Boolean);
  const meta = w => [`#${HZ.workoutNo(w.id)}`, HZ.groupsOn() && HZ.groupName(w.group) || null, w.open ? "trwa" : null, HZ.feat("signups") && w.limit ? `zapisanych ${((A.signups || {})[w.id] || { uids:[] }).uids.length}/${w.limit}` : null].filter(Boolean).join(" · ");
  const toResults = w => { A.tab = "results"; A.res = { wid:w.id, rows:null, loading:false }; HZ.LS.set("hz-admin-tab", "results"); render(); window.scrollTo(0, 0); };
  const details = (w, main) => { const order = HZ.orderStations(w.stations || []), lbs = HZ.stationLabels(order);
    return [el("ul", { class:"plan-list" }, order.map(x => { const ex = HZ.exById(x.exId);
        return el("li", { class: HZ.secOf(x) === "main" ? "main" : null }, el("span", { class:"small muted", text:lbs[x.id] }), el("span", { class:"pl-n", text: ex ? ex.name : "?" }), el("b", { class:"num", text:`${x.sets}×${HZ.repsTxt(x)}` })); })),
      el("div", { class:"row" }, S.config.features.requireStart ? openBtn(w) : null,
        el("button", { class: main && !S.config.features.requireStart ? "primary" : "", onclick(){ toResults(w); }, text:"Wyniki" }),
        el("button", { onclick(){ A.editW = HZ.clone(w); render(); window.scrollTo(0, 0); }, text:"Edytuj" }),
        el("button", { class:"ghost", onclick(){ const c = HZ.clone(w); delete c.open; delete c.openedAt; delete c.closedAt;
          A.editW = { ...c, id:null, date:nextFri, stations:(c.stations || []).map(s2 => ({ ...s2, id:HZ.uuid() })) }; render(); window.scrollTo(0, 0); toast("Kopia treningu – ustaw datę i zapisz"); }, text:"Kopiuj" }),
        A.confirmDel === w.id ? null : el("button", { class:"ghost danger", onclick(){ A.confirmDel = w.id; render(); }, text:"Usuń" })),
      A.confirmDel === w.id ? el("div", { class:"row" }, el("span", { class:"small", text:"Usunąć trening? Wpisy klientów zostaną w ich historii." }),
          el("button", { class:"danger", async onclick(){ const { error } = await HZ.api.deleteWorkout(w.id); if (error){ toast(HZ.dbError(error)); return; }
            S.workouts = S.workouts.filter(x => x.id !== w.id); A.confirmDel = null; toast("Usunięto"); render(); }, text:"Usuń" }),
          el("button", { onclick(){ A.confirmDel = null; render(); }, text:"Anuluj" })) : null]; };
  const L = [], P = [];
  const liveBtn = w => el("button", { class:"live-btn", onclick(){ liveOpen(w); }, text:"⏱ Tryb zajęć" });
  if (next) L.push(el("div", { class:"card next-w" }, el("div", { class:"stack", style:"gap:2px" }, el("span", { class:"eyebrow", text:(next.date === today ? "Dziś · " : "Najbliższy · ") + meta(next) }),
    el("h2", { text:next.title || HZ.fmtDate(next.date, true) }), next.title ? el("span", { class:"small muted", text:HZ.fmtDate(next.date, true) }) : null, next.note ? el("p", { class:"small muted", text:next.note }) : null), next.stations && next.stations.length ? liveBtn(next) : null, ...details(next, true)));
  const lim = A.allW ? rest.length : 6;
  if (rest.length) P.push(el("h3", { class:"list-h", text: next ? "Pozostałe treningi" : "Wcześniejsze treningi" }), el("div", { class:"fold-list" }, rest.slice(0, lim).map(w =>
    HZ.fold("w-" + w.id, HZ.fmtDate(w.date, true) + (w.title ? " · " + w.title : ""), [meta(w), ...names(w)].join(" · "), () => details(w), render))));
  if (rest.length > lim) P.push(el("button", { class:"ghost", onclick(){ A.allW = true; render(); }, text:`Pokaż starsze (${rest.length - lim})` }));
  if (L.length || P.length) out.push(el("div", { class:"w-cols" + (L.length && P.length ? " two" : "") }, L.length ? el("div", { class:"stack" }, L) : null, P.length ? el("div", { class:"stack" }, P) : null));
  return out;
}
const newStation = (section = "acc") => ({ id:HZ.uuid(), section, exId:(S.config.exercises[0] || {}).id, warmup: section === "main" ? 2 : 0, sets:3, reps: section === "main" ? 5 : 10, work:"", rest:"", note:"" });
const stMore = new Set();   // stations with "Więcej" open in the editor
function workoutEditor(){
  const w = A.editW;
  return el("div", { class:"card w-edit" },
    el("h2", { text: w.id ? "Edytuj trening" : "Nowy trening" }),
    el("div", { class:"grid2" },
      el("label", { class:"f" }, "Data", el("input", { id:"we-date", type:"date", value:w.date, onchange(e){ w.date = e.target.value; } })),
      el("label", { class:"f" }, "Nazwa (opcjonalnie)", el("input", { id:"we-title", maxlength:"80", value:w.title || "", placeholder:"np. Siła – dół", oninput(e){ w.title = e.target.value; } }))),
    HZ.groupsOn() ? el("label", { class:"f" }, "Grupa / zajęcia", el("select", { id:"we-group", value:w.group || S.config.groups[0].id, onchange(e){ w.group = e.target.value; } },
      S.config.groups.map(g => el("option", { value:g.id, text:g.name })))) : null,
    w.id ? el("p", { class:"small muted", text:"Zmiany zobaczą klienci w ciągu ok. 30 s, także w trakcie treningu. Gdy zmniejszysz liczbę serii, puste serie znikną u nich same; wpisane zostają." }) : null,
    el("label", { class:"f" }, "Docelowy RIR na ten trening",
      el("select", { id:"we-rir", value: w.rir != null ? String(w.rir) : "", onchange(e){ w.rir = e.target.value === "" ? null : Number(e.target.value); render(); } },
        el("option", { value:"", text:"bez celu (podpowiedź wg ostatniego RIR)" }), [0,1,2,3,4].map(n => el("option", { value:String(n), text:`RIR ${n}` + (n === 0 ? " (do upadku)" : "") })))),
    HZ.feat("signups") ? el("label", { class:"f" }, "Limit miejsc (zapisy, puste = bez zapisów)", el("input", { id:"we-limit", inputmode:"numeric", value: w.limit ? String(w.limit) : "", placeholder:"np. 12", oninput(e){ w.limit = Math.round(HZ.parseNum(e.target.value) || 0) || null; } })) : null,
    el("label", { class:"f" }, "Wskazówki dla grupy", el("textarea", { id:"we-note", maxlength:"1000", value:w.note || "", placeholder:"np. Rotacja co 8 min, każdy zaczyna od innej stacji", oninput(e){ w.note = e.target.value; } })),
    HZ.SECTIONS.map(sec => { const items = w.stations.filter(s => HZ.secOf(s) === sec.key);
      return el("section", { class:"stack sec-edit" },
        el("div", { class:"sechead" }, el("h3", { text:sec.title }), el("span", { class:"eyebrow", text:sec.sub })),
        items.length ? null : el("p", { class:"small muted", text: sec.key === "main" ? "Brak bojów. Dodaj np. przysiad, wyciskanie i martwy ciąg." : "Brak stacji akcesoryjnych." }),
        el("div", { class:"st-eds" }, items.map((s, j) => { const gi = w.stations.indexOf(s);
          const swap = other => { const go = w.stations.indexOf(other); [w.stations[gi], w.stations[go]] = [w.stations[go], w.stations[gi]]; render(); };
          return el("div", { class:"stack st-ed" },
          el("div", { class:"row", style:"flex-wrap:nowrap" }, el("span", { class:"num", style:"font-size:1.3rem;font-weight:700;min-width:1.8rem;flex:none", text: sec.key === "main" ? j+1 : HZ.stationLabels(HZ.orderStations(w.stations))[s.id] }),
            el("select", { id:`st-ex-${s.id}`, "aria-label":"Ćwiczenie", value:s.exId || "", onchange(e){ s.exId = e.target.value; } }, exOptions(w)),
            el("button", { class:"ghost", "aria-label":"W górę", disabled:j === 0, onclick(){ swap(items[j-1]); }, text:"↑" }),
            el("button", { class:"ghost", "aria-label":"W dół", disabled:j === items.length - 1, onclick(){ swap(items[j+1]); }, text:"↓" }),
            el("button", { class:"ghost", "aria-label":"Usuń", onclick(){ w.stations.splice(gi, 1); render(); }, text:"✕" })),
          el("div", { class:"st-fields" },
            sec.key !== "main" ? null : el("label", { class:"f" }, "Serie wstępne", el("input", { id:`st-wu-${s.id}`, inputmode:"numeric", placeholder:"0", value: s.warmup ? String(s.warmup) : "", oninput(e){ s.warmup = Math.min(6, Math.max(0, Math.round(HZ.parseNum(e.target.value) || 0))); } })),
            el("label", { class:"f" }, "Serie robocze", el("input", { id:`st-s-${s.id}`, inputmode:"numeric", value:String(s.sets || ""), oninput(e){ s.sets = Math.round(HZ.parseNum(e.target.value) || 0); } })),
            el("div", { class:"f" }, el("span", { class: HZ.isSec(s) ? "sec-lbl" : null, text: HZ.isSec(s) ? "Sekundy" : "Powtórzenia" }),
              el("input", { id:`st-r-${s.id}`, inputmode:"text", class: HZ.isSec(s) ? "secs" : null, value: HZ.stRange(s) ? `${s.reps}-${s.repsMax}` : String(s.reps || ""), placeholder: HZ.isSec(s) ? "np. 30 albo 20-40 (s)" : "5 albo 6-8", oninput(e){ const r = HZ.parseReps(e.target.value); s.reps = r.reps; s.repsMax = r.repsMax; } })),
            el("label", { class:"f" }, "Przerwa", el("input", { id:`st-p-${s.id}`, maxlength:"30", value:s.rest || "", placeholder: sec.key === "main" ? "np. 3 min" : "np. 90 s", oninput(e){ s.rest = e.target.value; } }))),
          (() => { const set = [HZ.isSec(s) ? "sekundy" : null, s.rir != null ? `RIR ${s.rir}` : null, s.work ? s.work : null, s.superset && sec.key !== "main" ? "superseria" : null, s.note ? "uwaga" : null].filter(Boolean).join(" · ");
            return el("details", { class:"ctl-box st-more", open: stMore.has(s.id) || null, ontoggle(e){ e.target.open ? stMore.add(s.id) : stMore.delete(s.id); } },
              el("summary", { class:"small", text: set ? "Więcej: " + set : "Więcej (RIR, czas, uwaga, sekundy)" }), el("div", { class:"stack", style:"gap:8px" },
          el("div", { class:"row unit-row" }, el("span", { class:"small muted", text:"Klient wpisuje:" }),
            el("span", { class:"modes unit-sw", role:"group", "aria-label":"Klient wpisuje" }, [["r", "powtórzenia"], ["s", "sekundy"]].map(([u, t]) => el("button", { type:"button", "aria-pressed":String((HZ.isSec(s) ? "s" : "r") === u),
              title: u === "s" ? "Np. deska, zwis, stanie na rękach" : "Liczba powtórzeń w serii", onclick(){ if (u === "s") s.unit = "s"; else delete s.unit; render(); }, text:t })))),
          el("div", { class:"grid2" },
            el("label", { class:"f" }, "RIR", el("select", { id:`st-rir-${s.id}`, value: s.rir != null ? String(s.rir) : "", onchange(e){ s.rir = e.target.value === "" ? null : Number(e.target.value); } },
              el("option", { value:"", text: w.rir != null ? `jak trening (${w.rir})` : "–" }), [0,1,2,3,4].map(n => el("option", { value:String(n), text:String(n) })))),
            el("label", { class:"f" }, sec.key === "main" ? "Czas" : "Czas na stacji", el("input", { id:`st-w-${s.id}`, maxlength:"30", value:s.work || "", placeholder:"np. 8 min", oninput(e){ s.work = e.target.value; } }))),
          el("div", { class:"row", style:"flex-wrap:nowrap" },
            el("input", { id:`st-n-${s.id}`, maxlength:"200", value:s.note || "", placeholder:"Uwaga techniczna (opcjonalnie)", "aria-label":"Uwaga", oninput(e){ s.note = e.target.value; } }),
            el("button", { class:"ghost small", style:"white-space:nowrap", onclick(){ s.section = sec.key === "main" ? "acc" : "main"; render(); }, text: sec.key === "main" ? "→ akcesoria" : "→ trening główny" })),
          sec.key !== "main" && j > 0 ? el("label", { class:"row small", style:"flex-wrap:nowrap;cursor:pointer;gap:6px" },
            el("input", { id:`st-ss-${s.id}`, type:"checkbox", style:"width:auto", checked: s.superset || null, onchange(e){ s.superset = e.target.checked; render(); } }),
            el("span", { text:"Superseria z poprzednim ćwiczeniem (A1, A2…)" })) : null)); })()); })),
        el("button", { onclick(){ w.stations.push(newStation(sec.key)); render(); }, text:sec.add })); }),
    el("div", { class:"row save-bar" },
      el("button", { class:"primary", async onclick(ev){
        if (!w.date){ toast("Wybierz datę."); return; } if (!w.stations.length){ toast("Dodaj przynajmniej jeden bój albo stację."); return; }
        const row = { ...(w.group ? { group:w.group } : {}), ...(w.open != null ? { open:w.open } : {}), ...(w.openedAt ? { openedAt:w.openedAt } : {}), ...(w.closedAt ? { closedAt:w.closedAt } : {}), id:w.id || HZ.uuid(), date:w.date, ...(Number(w.limit) > 0 ? { limit:Math.min(200, Math.round(Number(w.limit))) } : {}), title:(w.title || "").trim(), note:(w.note || "").trim(), rir: w.rir ?? null,
          stations:w.stations.filter(s => s.exId).map(s => ({ id:s.id, section:HZ.secOf(s), superset: HZ.secOf(s) !== "main" && !!s.superset, exId:s.exId, warmup: HZ.secOf(s) === "main" ? (s.warmup || 0) : 0, sets:s.sets || 3, reps:s.reps || 5, ...(HZ.stRange(s) ? { repsMax:s.repsMax } : {}), ...(HZ.isSec(s) ? { unit:"s" } : {}), rir: s.rir ?? null, work:(s.work||"").trim(), rest:(s.rest||"").trim(), note:(s.note||"").trim() })) };
        ev.currentTarget.disabled = true;
        const { data, error } = await HZ.api.saveWorkout(row);
        if (error){ toast(HZ.dbError(error)); render(); return; }
        S.workouts = S.workouts.filter(x => x.id !== data.id).concat(data); A.editW = null; toast("Zapisano trening. Klienci już go widzą.");
        if (A.backTo){ const b = A.backTo; A.backTo = null; await openClient(b); openEntry(A.clients.find(c => c.id === b), data.id); return; }
        render(); }, text:"Zapisz trening" }),
      el("button", { onclick(){ A.editW = null; if (A.backTo){ const b = A.backTo; A.backTo = null; openClient(b); return; } render(); }, text:"Anuluj" }),
      el("button", { class:"ghost", onclick(){ saveAsTemplate(w); }, text:"Zapisz jako szablon" })));
}
/* ---------- workout templates (e.g. "Siła A", "Siła B") ---------- */
async function saveAsTemplate(w){
  const name = ((w.title || "").trim() || window.prompt("Nazwa szablonu, np. Siła A:", "") || "").trim().slice(0, 60); if (!name) return;
  const t = { id:HZ.uuid().slice(0, 8), name, title:(w.title || "").trim(), note:(w.note || "").trim(), rir: w.rir ?? null, ...(w.group ? { group:w.group } : {}), ...(w.limit ? { limit:w.limit } : {}),
    stations:(w.stations || []).filter(s => s.exId).map(s => { const c = HZ.clone(s); delete c.id; return c; }) };
  const list = [...(A.templates || []).filter(x => x.name !== name), t].slice(-30);
  const { error } = await HZ.api.saveTemplates(list); if (error){ toast(HZ.dbError(error)); return; }
  A.templates = list; toast(`Zapisano szablon „${name}”`); render(); }
function templatesBar(nextFri){
  const ts = A.templates || []; if (!ts.length) return null;
  return el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text:"Szablony" }), el("span", { class:"small muted", text:"nowy trening jednym kliknięciem" })),
    el("div", { class:"row" }, ts.map(t => el("span", { class:"row tpl", style:"gap:2px;flex-wrap:nowrap" },
      el("button", { onclick(){ A.editW = { id:null, date:nextFri, title:t.title || "", note:t.note || "", rir:t.rir ?? null, ...(t.group ? { group:t.group } : {}), ...(t.limit ? { limit:t.limit } : {}), stations:HZ.clone(t.stations || []).map(s => ({ ...s, id:HZ.uuid() })) };
        render(); window.scrollTo(0, 0); toast(`Szablon „${t.name}” – sprawdź datę i zapisz`); }, text:"+ " + t.name }),
      el("button", { class:"ghost small", "aria-label":`Usuń szablon ${t.name}`, async onclick(){ if (!window.confirm(`Usunąć szablon „${t.name}”?`)) return; const list = ts.filter(x => x.id !== t.id);
        const { error } = await HZ.api.saveTemplates(list); if (error){ toast(HZ.dbError(error)); return; } A.templates = list; render(); }, text:"✕" })))));
}
/* ---------- alerts: who needs attention ---------- */
function alertsList(){
  if (!A.clients || !A.allLogs) return [];
  const today = HZ.todayISO(), d21 = new Date(); d21.setDate(d21.getDate() - 21); const cut = d21.toISOString().slice(0, 10), out = [];
  for (const c of A.clients){ if (c.guest) continue;
    const logs = A.allLogs.filter(l => l.user_id === c.id && !l.own).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    if (logs.length >= 2 && logs[0].date < cut) out.push(["🕒", c, `nie było od ${Math.round((Date.parse(today) - Date.parse(logs[0].date)) / 864e5)} dni (ostatnio ${HZ.fmtDate(logs[0].date)})`]);
    const pain = logs.slice(0, 4).filter(l => l.pain); if (pain.length >= 2) out.push(["🩹", c, `zgłosił/-a ból ${pain.length}× w ostatnich treningach: „${pain[0].pain}”`]);
    for (const ex of S.config.exercises){ const h = HZ.history(logs, ex.id, null, "kg");
      if (HZ.stalled(h)){ out.push(["📉", c, `stoi w miejscu: ${ex.name} (3 ostatnie treningi bez większego ciężaru i bez większej liczby powtórzeń)`]); break; } } }
  return out;
}
function alertsCard(){
  const out = alertsList(); if (!out.length) return null;
  return HZ.fold("alerts", "Wymaga uwagi", "kogo dawno nie było, ból, brak postępu", () => [
    el("div", {}, out.slice(0, 15).map(([ic, c, t]) => el("div", { class:"alert" }, el("span", { "aria-hidden":"true", text:ic }),
      el("span", { style:"flex:1" }, el("b", { text:c.name }), " – " + t), el("button", { class:"ghost small", onclick(){ A.tab = "clients"; HZ.LS.set("hz-admin-tab", "clients"); openClient(c.id); }, text:"Karta ›" }))))], render, { badge:out.length });
}
/* ---------- announcement + class schedule (calendar reminders for clients) ---------- */
function announceCard(){
  const a = S.config.announce || {}, st = (A.annDraft = A.annDraft || { text:a.text || "", until:a.until || "" });
  const s = S.config.schedule || {}, sd = (A.schDraft = A.schDraft || { day: s.day ?? 5, time:s.time || "", dur:s.dur || 60, place:s.place || "" });
  return el("div", { class:"card" }, el("h3", { text:"Ogłoszenie i termin zajęć" }),
    el("label", { class:"f" }, "Ogłoszenie dla wszystkich (na górze aplikacji)", el("textarea", { id:"ann-text", rows:"2", maxlength:"300", placeholder:"np. W piątek zaczynamy 15 min później.", value:st.text, oninput(e){ st.text = e.target.value; } })),
    el("label", { class:"f" }, "Pokazuj do (opcjonalnie)", el("input", { id:"ann-until", type:"date", value:st.until, onchange(e){ st.until = e.target.value; } })),
      el("div", { class:"row" }, el("button", { class:"primary", async onclick(){ const t = st.text.trim(); const val = t ? { text:t.slice(0, 300), until:st.until || null, at:new Date().toISOString() } : null;
          const { error } = await HZ.api.setLibraryField({ announce:val }); if (error){ toast(HZ.dbError(error)); return; } S.config.announce = val; toast(t ? "Ogłoszenie opublikowane" : "Ogłoszenie usunięte"); render(); }, text: a.text ? "Zapisz" : "Opublikuj" }),
        a.text ? el("button", { class:"ghost", async onclick(){ const { error } = await HZ.api.setLibraryField({ announce:null }); if (error){ toast(HZ.dbError(error)); return; } S.config.announce = null; A.annDraft = { text:"", until:"" }; toast("Ogłoszenie usunięte"); render(); }, text:"Usuń" }) : null),
    el("div", { class:"sep", role:"separator" }),
    el("p", { class:"small muted", text:"Termin zajęć: klienci mogą dodać zajęcia do kalendarza w telefonie (przypomnienie 2 godziny wcześniej)." }),
    el("div", { class:"grid2" },
      el("label", { class:"f" }, "Dzień", el("select", { id:"sch-day", value:String(sd.day), onchange(e){ sd.day = Number(e.target.value); } }, [1,2,3,4,5,6,0].map(d => el("option", { value:String(d), text:HZ.DAY_NAMES[d] })))),
      el("label", { class:"f" }, "Godzina", el("input", { id:"sch-time", type:"time", value:sd.time, onchange(e){ sd.time = e.target.value; } })),
      el("label", { class:"f" }, "Czas trwania (min)", el("input", { id:"sch-dur", inputmode:"numeric", value:String(sd.dur || ""), oninput(e){ sd.dur = Math.round(HZ.parseNum(e.target.value) || 60); } })),
      el("label", { class:"f" }, "Miejsce (opcjonalnie)", el("input", { id:"sch-place", maxlength:"80", value:sd.place, oninput(e){ sd.place = e.target.value; } }))),
    el("div", { class:"row" }, el("button", { async onclick(){ const val = sd.time ? { day:sd.day, time:sd.time, dur:sd.dur || 60, place:(sd.place || "").trim().slice(0, 80) } : null;
        const { error } = await HZ.api.setLibraryField({ schedule:val }); if (error){ toast(HZ.dbError(error)); return; } S.config.schedule = val; toast(val ? "Zapisano termin zajęć" : "Usunięto termin"); render(); }, text:"Zapisz termin" }),
      S.config.schedule ? el("button", { class:"ghost", onclick(){ HZ.icsDownload(S.config.schedule); }, text:"Sprawdź plik kalendarza" }) : null));
}
/* ---------- client card: everything about one person on one screen ---------- */
function clientSummary(c){
  const logs = (A.allLogs || []).filter(l => l.user_id === c.id), club = logs.filter(l => !l.own && l.workout_id), since = (c.created_at || "").slice(0, 10) || (club[0] || {}).date || "";
  // attendance counted from the person's first training with the group (same rule as the client sees)
  const since0 = club.map(l => l.date).filter(Boolean).sort()[0] || since;
  const mine = new Set(club.map(l => l.workout_id)), past = HZ.sortedWorkouts().filter(w => (w.date < HZ.todayISO() || mine.has(w.id)) && (!since0 || w.date >= since0));
  const nIn = past.filter(w => mine.has(w.id)).length, freq = past.length ? Math.round(nIn / past.length * 100) : null;
  const last = logs.map(l => l.date).sort().pop(), pains = logs.filter(l => l.pain).sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 3);
  let run = 0; for (const w of [...past].reverse()){ if (mine.has(w.id)) run++; else break; }
  const tops = S.config.exercises.map(ex => { const h = HZ.history(logs, ex.id, null, "kg"); if (!h.length) return null; const best = Math.max(...h.map(x => Math.max(0, ...x.entry.sets.map(s => typeof s.load === "number" ? s.load : 0))));
    return best > 0 ? `${ex.name} ${HZ.fmtKg(best)} kg` : null; }).filter(Boolean).slice(0, 4);
  const al = alertsList().filter(([, x]) => x.id === c.id);
  return el("div", { class:"card" }, el("div", { class:"row", style:"flex-wrap:nowrap;gap:12px" }, HZ.avatar(c, "av av-lg"), el("div", { class:"stack", style:"gap:2px" }, el("h2", { text:c.name || "Klient" }), el("span", { class:"small muted", text: since ? `w klubie od ${HZ.fmtDate(since)}` : "" }))),
    el("div", { class:"ccard-grid" },
      el("div", {}, el("span", { class:"small muted", text:"Treningi" }), el("b", { text:String(club.length) })),
      el("div", {}, el("span", { class:"small muted", text:"Frekwencja" }), el("b", { text: freq == null ? "–" : freq + "%" }), freq == null ? null : el("span", { class:"small muted", text:`${nIn} z ${past.length} zajęć od ${HZ.fmtDate(since0)}` })),
      el("div", {}, el("span", { class:"small muted", text:"Z rzędu" }), el("b", { text:String(run) })),
      el("div", {}, el("span", { class:"small muted", text:"Ostatnio" }), el("b", { style:"font-size:1rem", text: last ? HZ.fmtDate(last) : "–" }))),
    tops.length ? el("p", { class:"small", text:"Najlepsze ciężary: " + tops.join(" · ") }) : null,
    al.length ? el("div", { class:"stack", style:"gap:4px" }, al.map(([ic, , t]) => el("span", { class:"small", text:`${ic} ${t}` }))) : null,
    pains.length ? el("div", { class:"stack", style:"gap:4px" }, el("b", { class:"small", text:"Zgłoszony ból" }), pains.map(l => el("span", { class:"small", text:`${HZ.fmtDate(l.date)}: ${l.pain}` }))) : null,
    el("div", { class:"row" }, logs.length ? el("button", { class:"ghost small", onclick(){ HZ.csvDownload(`wyniki-${(c.name || "klient").replace(/\s+/g, "-")}.csv`, HZ.logsCsvRows(logs, () => c.name || "")); }, text:"Pobierz wyniki (Excel)" }) : null,
      el("button", { class:"ghost small", onclick(){ window.print(); }, text:"Drukuj / PDF" })));
}
/* trainer: records for a client (added by hand) */
function recordsEditor(c){
  const list = (A.records = A.records || {})[c.id]; if (list === undefined){ A.records[c.id] = null; HZ.api.recordsOf(c.id).then(r => { A.records[c.id] = r.data || []; render(); }); return null; }
  if (list === null) return null;
  const f = (A.recDraft = A.recDraft || {})[c.id] || (A.recDraft[c.id] = { exId:(S.config.exercises[0] || {}).id, value:"", date:HZ.todayISO() });
  const save = async next => { const { error } = await HZ.api.setRecords(c.id, next); if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return false; } A.records[c.id] = next; render(); return true; };
  return HZ.recordsCard(list, { title:"Rekordy", onDelete(r){ save(list.filter(x => x !== r)); },
    edit: el("div", { class:"stack goal-form" }, el("span", { class:"small muted", text:"Wpisz rekord ręcznie – klient zobaczy go w zakładce Postępy." }),
      el("div", { class:"grid2" }, el("label", { class:"f" }, "Ćwiczenie", el("select", { id:"rec-ex", value:f.exId, onchange(e){ f.exId = e.target.value; } }, S.config.exercises.filter(e => e.name).map(e => el("option", { value:e.id, text:e.name })))),
        el("label", { class:"f" }, "Wynik", el("input", { id:"rec-v", maxlength:"40", placeholder:"np. 100 kg × 1 albo 12 powt.", value:f.value, oninput(e){ f.value = e.target.value; } })),
        el("label", { class:"f" }, "Data", el("input", { id:"rec-d", type:"date", value:f.date, onchange(e){ f.date = e.target.value; } }))),
      el("button", { style:"align-self:flex-start", async onclick(){ if (!f.value.trim()){ toast("Wpisz wynik rekordu"); return; }
        if (await save([...list, { exId:f.exId, exName:(HZ.exById(f.exId) || {}).name || "", value:f.value.trim().slice(0, 40), date:f.date || HZ.todayISO() }].slice(-50))){ A.recDraft[c.id] = null; toast("Dodano rekord"); } }, text:"Dodaj rekord" })) });
}

/* ---------- results ---------- */
async function loadResults(wid, quiet){
  if (!quiet){ A.res = { wid, rows:null, loading:true }; render(); }
  const { data, error } = await HZ.api.logsForWorkout(wid);
  if (error){ toast(HZ.dbError(error)); A.res = { wid, rows:[], loading:false }; render(); return; }
  const [dr, tq, at] = await Promise.all([HZ.api.draftsForWorkout(wid), HZ.api.techniqueFor(wid), HZ.api.getAbsent(wid)]);
  A.res.absent = new Set((at && at.data) || []);
  A.res.drafts = new Map(((dr && dr.data) || []).map(x => [x.user_id, x])); A.res.tech = Object.fromEntries(((tq && tq.data) || []).map(x => [x.id, x.items || {}]));
  const byUser = new Map(data.map(l => [l.user_id, l]));
  const rows = A.clients.map(c => ({ client:c, log:byUser.get(c.id) || null }));
  for (const l of data) if (!A.clients.some(c => c.id === l.user_id)) rows.push({ client:{ id:l.user_id, name:"(trener)" }, log:l });
  rows.sort((a,b) => (b.log ? 1 : 0) - (a.log ? 1 : 0) || (a.client.name || "").localeCompare(b.client.name || "", "pl"));
  A.res = { ...A.res, wid, rows, loading:false }; render();
}
function resultsView(){
  const ws = HZ.sortedWorkouts(); if (!ws.length) return [el("div", { class:"empty", text:"Wyniki pojawią się, gdy dodasz trening i klienci zapiszą serie." })];
  const wid = A.res.wid && ws.some(w => w.id === A.res.wid) ? A.res.wid : HZ.defaultWorkoutId();
  if (!A.res.loading && (A.res.wid !== wid || !A.res.rows)) setTimeout(() => loadResults(wid), 0);
  const pick = el("select", { id:"res-w", "aria-label":"Trening", onchange(e){ loadResults(e.target.value); } },
    [...ws].reverse().map(w => el("option", { value:w.id, text:`${HZ.workoutLabel(w)}` })));
  pick.value = wid;
  const rows0 = A.res.wid === wid ? A.res.rows : null, absent = A.res.absent || new Set();
  const isAbs = r => absent.has(r.client.id) && !r.log;   // someone marked absent but with results still counts as present
  const rows = rows0 ? [...rows0.filter(r => !isAbs(r)), ...rows0.filter(isAbs)] : null; const done = rows ? rows.filter(r => r.log) : [];
  const expected = A.clients.filter(c => !(absent.has(c.id) && !(rows0 || []).some(r => r.client.id === c.id && r.log))).length;
  const avg = (() => { const f = done.map(r => r.log.fatigue).filter(v => v != null); return f.length ? (f.reduce((a,b) => a+b, 0) / f.length).toLocaleString("pl-PL", { maximumFractionDigits:1 }) : "–"; })();
  const w = ws.find(x => x.id === wid), isToday = w.date === HZ.todayISO(), su = A.signups && A.signups[wid];
  clearTimeout(liveTimer); if (rows && isToday) liveTimer = setTimeout(() => { if (A.tab === "results" && A.res.wid === wid && !A.entry && !LV && document.visibilityState === "visible") loadResults(wid, true); }, 20000);
  const known = c => A.clients.some(x => x.id === c.id), draftOf = r => { const d = A.res.drafts && A.res.drafts.get(r.client.id); return d && (!r.log || (d.saved_at || "") > (r.log.saved_at || "")) ? d : null; };
  const setAbs = async (ids, on) => { const next = new Set(absent); ids.forEach(id => on ? next.add(id) : next.delete(id));
    const { error } = await HZ.api.setAbsent(wid, [...next]); if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; } A.res.absent = next; render(); };
  const typing = rows ? rows.filter(r => !r.log && draftOf(r)).length : 0;
  const out = [approvalCard(), el("div", { class:"card res-head" },
    el("div", { class:"stack", style:"gap:8px" }, el("h2", { text: isToday ? "Zajęcia na żywo" : "Wyniki treningu" }), pick),
    rows ? el("div", { class:"grid3" },
      el("div", { class:"stat" }, el("span", { class:"eyebrow", text:"Wysłało" }), el("span", { class:"v", text:`${done.length}/${expected}` })),
      el("div", { class:"stat" }, el("span", { class:"eyebrow", text:"Wpisuje" }), el("span", { class:"v", text:String(typing) })),
      el("div", { class:"stat" }, el("span", { class:"eyebrow", text:"Zmęczenie" }), el("span", { class:"v", text:avg })))
      : HZ.skeleton(2),
    S.config.features.requireStart ? openBtn(w) : null)];
  if (rows && !A.clients.length) out.push(el("div", { class:"empty", text:"Nikt jeszcze nie założył konta. Wyślij klientom link do strony głównej i kod klubu." }));
  if (!rows) return out;
  const open = A.resOpen = A.resOpen || {};
  const details = ({ client, log }, newer) => el("div", { class:"stack res-body" },
    log && log.pain ? el("span", { class:"chip bad", style:"align-self:flex-start;white-space:normal", text:"Ból: " + log.pain }) : null,
    log ? el("div", { class:"list" }, (log.entries || []).map(e => el("div", { class:"stack", style:"gap:4px" },
        el("span", {}, el("b", { text:e.exName }), el("span", { class:"small muted", text:` cel ${e.targetSets}×${e.repsMin ? e.repsMin + "–" : ""}${e.targetReps}${HZ.isSec(e) ? " s" : ""}` })),
        el("span", { class:"num", style:"font-size:1.05rem", text:HZ.setsText(e) }),
        techPick(log, client, wid, e))))
      : newer ? null : el("span", { class:"muted small", text:"Brak wpisu z tego treningu." }),
    newer ? draftBox(newer, client, wid, !!log) : null,
    log && log.note ? el("p", { class:"small" }, el("b", { text:"Wiadomość: " }), log.note) : null,
    log && known(client) ? feedbackBox(log, client, wid) : null,
    el("div", { class:"row" }, known(client) ? el("button", { onclick(){ openEntry(client, wid); }, text: log ? "Edytuj wyniki" : "Wpisz wyniki" }) : null,
      known(client) ? el("button", { class:"ghost", onclick(){ openClient(client.id); }, text:"Karta klienta ›" }) : null));
  const list = [...rows0].sort((a, b) => (b.log ? 1 : 0) - (a.log ? 1 : 0) || (a.client.name || "").localeCompare(b.client.name || "", "pl"));
  const free = list.filter(r => known(r.client) && !r.log);
  out.push(el("div", { class:"card res-card" }, el("div", { class:"stack", style:"gap:2px" }, el("h3", { text:"Uczestnicy" }),
      el("span", { class:"small muted", text:"✓ po lewej to obecność. Stuknij osobę, żeby zobaczyć lub wpisać wyniki." + (su ? ` Zapisanych: ${su.uids.length}${w.limit ? "/" + w.limit : ""}.` : "") })),
    el("div", { class:"res-list" }, list.map(r => { const c = r.client, abs = isAbs(r), newer = draftOf(r), on = !!open[c.id];
      const [k, t] = abs ? ["absent", "nieobecny/-a"] : r.log ? ["sent", "✓ wysłane"] : newer ? ["typing", "✎ wpisuje"] : ["", "brak"];
      const sub = [r.log && r.log.fatigue != null ? `zmęczenie ${r.log.fatigue}/10` : null, r.log && r.log.note ? "💬 wiadomość" : null, r.log && r.log.pain ? "⚠ ból" : null,
        r.log && newer ? "niewysłane zmiany" : null, c.manual ? "bez konta" : null, su && su.uids.includes(c.id) ? "zapisany/-a" : null].filter(Boolean).join(" · ");
      return el("div", { class:"res-row" + (abs ? " absent" : "") + (on ? " open" : "") },
        el("div", { class:"res-top" },
          known(c) ? el("button", { type:"button", class:"att", "aria-pressed":String(!abs), disabled: r.log ? true : null, title: r.log ? "Ma wyniki – obecny/-a" : abs ? "Oznacz jako obecnego" : "Oznacz jako nieobecnego",
            "aria-label":`${c.name}: ${abs ? "nieobecny" : "obecny"}`, onclick(){ setAbs([c.id], !abs); }, text: abs ? "✗" : "✓" }) : null,
          el("button", { type:"button", class:"res-open", "aria-expanded":String(on), onclick(){ open[c.id] = !on; render(); } }, HZ.avatar(c, "av av-sm"),
            el("span", { class:"ex-item-main" }, el("b", { text:c.name || c.email || "Klient" }), sub ? el("span", { class:"small muted", text:sub }) : null),
            el("span", { class:"live-st " + k, text:t }), el("span", { class:"acc-chev", "aria-hidden":"true" }))),
        on ? details(r, newer) : null); })),
    free.length ? el("details", { class:"ctl-box" }, el("summary", { class:"small", text:"Obecność dla wszystkich" }), el("div", { class:"row", style:"margin-top:6px" },
      el("button", { class:"ghost small", onclick(){ setAbs(free.map(r => r.client.id), false); }, text:"Wszyscy obecni" }),
      su ? el("button", { class:"ghost small", onclick(){ setAbs(free.filter(r => !su.uids.includes(r.client.id)).map(r => r.client.id), true); }, text:"Obecni = zapisani" }) : null,
      el("button", { class:"ghost small", onclick(){ setAbs(free.map(r => r.client.id), true); }, text:"Bez wyników = nieobecni" }))) : null,
    el("div", { class:"row" }, el("button", { class:"ghost small", onclick(){ loadResults(wid); }, text:"Odśwież" }), done.length ? el("button", { class:"ghost small", onclick(){ exportCsv(wid, done); }, text:"Pobierz do Excela" }) : null)));
  return out;
}
let liveTimer = null;   // today's results refresh by themselves every 20 s
function exportCsv(wid, rows){
  const w = S.workouts.find(x => x.id === wid);
  const lines = [["data","trening","klient","cwiczenie","cel","typ","seria","obciazenie","powtorzenia","RIR","zmeczenie"].join(";")];
  for (const { client, log } of rows) for (const e of (log.entries || [])){ let wi = 0, ri = 0; e.sets.forEach(s => lines.push([log.date, "#" + HZ.workoutNo(wid), client.name, e.exName, `${e.targetSets}x${e.targetReps}`, s.warmup ? "wstepna" : "robocza", s.warmup ? ++wi : ++ri,
    e.type === "band" ? HZ.bandName(s.load) : (s.load == null ? "" : String(s.load).replace(".", ",")), s.reps, s.rir ?? "", log.fatigue ?? ""]
    .map(v => { let t = String(v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; }).join(";"))); }   // no spreadsheet formula injection
  const blob = new Blob(["﻿" + lines.join("\n")], { type:"text/csv;charset=utf-8" });
  const a = el("a", { href:URL.createObjectURL(blob), download:`hubzone-wyniki-${w ? w.date : "trening"}.csv` });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------- trainer enters results for a client without an account ---------- */
async function openEntry(client, wid){
  const w = S.workouts.find(x => x.id === wid); if (!w) return;
  const r = await HZ.api.logsOf(client.id); if (r.error){ toast(HZ.dbError(r.error)); return; }
  const logs = r.data || []; const existing = logs.find(l => l.workout_id === wid);
  const d = { fatigue: existing ? existing.fatigue ?? null : null, note: existing ? existing.note || "" : "", st:{}, mode:{} };
  for (const st of (w.stations || [])){
    const ex = HZ.exById(st.exId); if (!ex) continue;
    const prev = existing && (existing.entries || []).find(e => e.stationId === st.id);
    const mode = prev && prev.type !== "bw" ? (prev.type || ex.type) : ex.type; d.mode[st.id] = mode;
    d.st[st.id] = prev ? prev.sets.map(s => ({ load:s.load ?? null, reps:s.reps ?? null, rir:s.rir ?? null, ...(s.warmup ? { warmup:true, manual:true } : {}) }))
      : entrySets(w, st, ex, mode, logs);
  }
  A.entry = { client, w, d, logs }; render(); window.scrollTo(0, 0);
}
function entrySets(w, st, ex, mode, logs){
  const sg = HZ.secify(HZ.suggest(HZ.dropRejected(logs, A.appr || {}), ex.id, mode, ex, w.id, HZ.targetRir(w, st), HZ.stRange(st)), HZ.isSec(st));
  return HZ.buildSets({ ...ex, type:mode }, HZ.secOf(st) === "main" ? (st.warmup || 0) : 0, st.sets || 3, sg.next ?? null);
}
function entryView(){
  const { client, w, d, logs } = A.entry;
  const order = HZ.orderStations(w.stations || []); const labels = HZ.stationLabels(order);
  const out = [el("div", { class:"card" },
    el("span", { class:"eyebrow", text:`Wpisujesz za: ${client.name}` }),
    el("h2", { text:`Trening #${HZ.workoutNo(w.id)} · ${HZ.fmtDate(w.date)}` }),
    el("p", { class:"small muted", text:"Wpisz ciężar lub gumę i powtórzenia. Puste serie się nie zapiszą." + (client.manual ? "" : " Klient zobaczy ten trening u siebie w historii i postępach.") }))];
  for (const sec of HZ.SECTIONS){
    const items = order.filter(st => HZ.secOf(st) === sec.key && HZ.exById(st.exId)); if (!items.length) continue;
    out.push(el("div", { class:"sechead" }, el("h2", { text:sec.title }), el("span", { class:"eyebrow", text:sec.sub })));
    for (const st of items){
      const exBase = HZ.exById(st.exId), isMain = sec.key === "main";
      const mode = HZ.modeFor(exBase, d.mode[st.id]); if (d.mode[st.id] && d.mode[st.id] !== mode){ d.mode[st.id] = mode; d.st[st.id] = null; }
      const ex = { ...exBase, type:mode };
      const sets = d.st[st.id] || (d.st[st.id] = entrySets(w, st, exBase, mode, logs));
      HZ.refreshWarmups(ex, sets);
      const tRir = HZ.targetRir(w, st); const sg = HZ.suggest(HZ.dropRejected(logs, A.appr || {}), ex.id, mode, exBase, w.id, tRir, HZ.stRange(st));
      out.push(el("section", { class:"card station" + (isMain ? " main" : "") },
        el("div", { class:"row between", style:"align-items:flex-start" },
          el("div", { class:"stack", style:"gap:2px" }, el("span", { class:"eyebrow", text:labels[st.id] }), el("h3", { text:ex.name })),
          el("div", { class:"row", style:"gap:4px" }, el("span", { class:"badge", text:`${st.sets || "?"} × ${HZ.repsTxt(st)}` }), tRir != null ? el("span", { class:"badge rir", text:`RIR ${tRir}` }) : null)),
        HZ.modeToggle(mode, m => { d.mode[st.id] = m; d.st[st.id] = entrySets(w, st, exBase, m, logs); render(); }, exBase),
        HZ.tipBox(sg, load => { HZ.applyLoad(ex, sets, load); render(); }, (sets.find(s => !s.warmup) || {}).load),
        isMain && (mode === "kg" || mode === "band") && sets.some(s => s.warmup) ? HZ.warmHint(ex, sets) : null,
        HZ.setsEditor(ex, sets, `en-${st.id}`, structural => { if (structural) render(); }, { repsHint:sg.reps, noWarmup:!isMain, noRir:(S.config.features || {}).rir === "off", unit:st.unit })));
    }
  }
  out.push(el("div", { class:"card" }, el("h3", { text:"Zmęczenie po treningu" }),
    HZ.fatiguePicker(d.fatigue, v => { d.fatigue = v; render(); }),
    el("label", { class:"f" }, "Notatka / feedback (opcjonalnie)", el("textarea", { id:"en-note", maxlength:"1000", value:d.note, oninput(e){ d.note = e.target.value; } })),
    el("div", { class:"row" },
      el("button", { class:"primary", onclick(ev){ saveEntry(ev.currentTarget); }, text:"Zapisz wyniki" }),
      el("button", { onclick(){ A.entry = null; render(); }, text:"Anuluj" }))));
  return out;
}
async function saveEntry(btn){
  const { client, w, d, logs } = A.entry; const entries = [];
  for (const st of (w.stations || [])){ const ex = HZ.exById(st.exId); if (!ex) continue;
    const sets = (d.st[st.id] || []).filter(s => s.reps != null).map(s => ({ load: s.load === "" ? null : s.load ?? null, reps:s.reps, rir: s.warmup ? null : (s.rir ?? null), ...(s.warmup ? { warmup:true } : {}) }));
    const tRir = HZ.targetRir(w, st);
    if (sets.length) entries.push({ stationId:st.id, exId:ex.id, exName:ex.name, type:d.mode[st.id] || ex.type, ...(tRir != null ? { targetRir:tRir } : {}),
      targetSets:st.sets || sets.filter(x => !x.warmup).length, targetReps:st.repsMax || st.reps || 0, ...(HZ.stRange(st) ? { repsMin:st.reps } : {}), ...(HZ.isSec(st) ? { unit:"s" } : {}), sets }); }
  if (!entries.length){ toast("Wpisz powtórzenia przynajmniej w jednej serii."); return; }
  btn.disabled = true;
  const row = { user_id:client.id, workout_id:w.id, date:w.date, title:w.title || "", own:false, fatigue:d.fatigue ?? null, note:(d.note || "").trim().slice(0,1000), entries, saved_at:new Date().toISOString() };
  const { data, error } = await HZ.api.saveWorkoutLog(row);
  if (error){ toast(HZ.dbError(error)); btn.disabled = false; return; }
  const all = logs.filter(l => l.id !== data.id).concat(data);
  // results typed in by the trainer are trusted: records from this entry are approved automatically
  for (const pd of HZ.computeStats(all, A.appr || {}).pending.filter(x => x.logId === data.id)){
    const r2 = await HZ.api.setApproval(pd.logId, client.id, pd.stationId, "ok");
    if (!r2.error){ const ap = A.appr[pd.logId] || (A.appr[pd.logId] = { id:pd.logId, user_id:client.id, items:{} }); ap.items = { ...(ap.items || {}), [pd.stationId]:"ok" }; } }
  if (S.config.rankingEnabled !== false) await syncManualRanking(client, all);
  if (A.clientId === client.id) A.clientLogs = all;   // client view shows the new entry right away
  A.entry = null; A.rankRows = null; toast(`Zapisano wyniki: ${client.name}`);
  await loadClients().catch(() => {}); loadResults(w.id);
}

/* ranking row of a client without an account: only with the consent the trainer recorded */
async function syncManualRanking(c, logs){
  const cs = c.consent || {};
  if (!cs.ranking){ await HZ.api.deleteRanking(c.id); return; }
  const rk = await HZ.api.saveRanking(c.id, { name:c.name, ...HZ.rankFull(logs || [], A.appr || {}, cs.health ? c.bodyweight : null, c.birthYear, c.sex), hidden:false, updatedAt:new Date().toISOString() });
  if (rk.error) toast("Ranking się nie zaktualizował: opublikuj nowe reguły w Firebase.");
}
async function setManualConsent(c, patch, extra = {}){
  const consent = HZ.makeConsent(c.consent, { ...patch, by:"trener" });
  const { error } = await HZ.api.updateProfile(c.id, { consent, ...extra });
  if (error){ toast(error.code === "permission-denied" ? "Opublikuj nowe reguły w Firebase (Firestore → Rules)." : HZ.dbError(error)); return false; }
  c.consent = consent; Object.assign(c, extra.bodyweight !== undefined ? { bodyweight:extra.bodyweight } : {}, extra.birthYear !== undefined ? { birthYear:extra.birthYear } : {}, extra.sex !== undefined ? { sex:extra.sex } : {});
  const logs = A.clientId === c.id && A.clientLogs ? A.clientLogs : ((await HZ.api.logsOf(c.id)).data || []);
  await syncManualRanking(c, logs); A.rankRows = null; return true;
}

/* ---------- clients ---------- */
async function openClient(id){
  A.tab = "clients"; HZ.LS.set("hz-admin-tab", "clients"); A.clientId = id; A.clientLogs = null; A.clientTech = null; A.mergeTo = null; A.mergeOk = false; render();
  HZ.api.techniqueOf(id).then(r => { A.clientTech = (r && r.data) || []; render(); });
  HZ.api.planOf(id).then(r => { A.clientPlan = (r && r.data) || {}; render(); });
  const { data, error } = await HZ.api.logsOf(id);
  if (error){ toast(HZ.dbError(error)); A.clientLogs = []; } else A.clientLogs = data;
  render(); window.scrollTo(0, 0);
}
function clientsView(){
  if (A.clientId){
    const c = A.clients.find(x => x.id === A.clientId) || { name:"Klient" };
    const cs = c.consent || {};
    const delBar = el("div", { class:"row" },
      c.manual ? el("span", { class:"chip", text:"bez konta · wyniki wpisujesz Ty" }) : null,
      c.guest ? el("span", { class:"chip", text:"gość · jeszcze bez e-maila" }) : null,
      A.confirmDelClient === c.id
        ? el("span", { class:"stack", style:"gap:6px" }, el("span", { class:"small", text: c.manual ? "Usunąć klienta i wszystkie jego wyniki na stałe?" : "Usunąć profil, wszystkie wyniki i wpis w rankingu tego klienta? Jego konto logowania zostanie (usuniesz je w Firebase → Authentication). Tego nie da się cofnąć." }),
            el("span", { class:"row" },
              el("button", { class:"danger", async onclick(ev){ ev.currentTarget.disabled = true; const { error } = await HZ.api.deleteClientData(c.id); if (error){ toast(HZ.dbError(error)); ev.currentTarget.disabled = false; return; }
                A.clients = A.clients.filter(x => x.id !== c.id); A.clientId = null; A.confirmDelClient = null; A.rankRows = null; toast("Usunięto dane klienta"); render(); }, text:"Usuń na stałe" }),
              el("button", { onclick(){ A.confirmDelClient = null; render(); }, text:"Anuluj" })))
        : el("button", { class:"ghost", onclick(){ A.confirmDelClient = c.id; render(); }, text: c.manual ? "Usuń klienta" : "Usuń dane klienta (RODO)" }));
    /* merge: old account (this one) → new account */
    const others = A.clients.filter(x => x.id !== c.id && !x.isAdmin && !x.is_admin).sort((a, b) => (a.name || "").localeCompare(b.name || "", "pl"));
    const mergeBox = others.length ? el("details", { class:"merge", open: A.mergeTo ? true : null },
      el("summary", { class:"small", text:"🔀 Przenieś dane do innego konta (połącz konta)" }),
      el("p", { class:"small muted", text:`Gdy ktoś założył nowe konto (np. nowy e-mail albo logowanie przez Google), przenieś tu wszystko ze starego: wyniki, komentarze, plan, rekordy, obecność, zapisy i wygrane talerze. Konto „${c.name || "to"}” zostanie potem usunięte. Jeśli nowe konto ma już wynik z tego samego treningu, zostaje ten z nowego.` }),
      el("label", { class:"f" }, "Nowe konto (docelowe)", el("select", { id:"merge-to", onchange(e){ A.mergeTo = e.target.value || null; A.mergeOk = false; render(); } },
        el("option", { value:"", text:"– wybierz –" }), others.map(o => el("option", { value:o.id, selected: A.mergeTo === o.id || null, text:`${o.name || "Bez imienia"}${o.email ? " · " + o.email : o.guest ? " · gość" : o.manual ? " · bez konta" : ""}` })))),
      A.mergeTo ? el("label", { class:"row small", style:"flex-wrap:nowrap;gap:6px;cursor:pointer" }, el("input", { type:"checkbox", style:"width:auto", checked: A.mergeOk || null, onchange(e){ A.mergeOk = e.target.checked; render(); } }),
        el("span", { text:`Rozumiem: dane z „${c.name || "tego konta"}” trafią do „${(others.find(o => o.id === A.mergeTo) || {}).name || "nowego konta"}”, a stare konto zostanie usunięte. Tego nie da się cofnąć.` })) : null,
      A.mergeTo ? el("button", { class:"primary", disabled: !A.mergeOk || A.merging || null, async onclick(ev){
        const btn = ev.currentTarget, to = A.mergeTo; A.merging = true; btn.disabled = true;
        const { data, error } = await HZ.api.mergeAccounts(c.id, to, t => { btn.textContent = t; });
        A.merging = false;
        if (error){ toast(HZ.dbError(error)); btn.disabled = false; btn.textContent = "Przenieś dane"; return; }
        A.clients = A.clients.filter(x => x.id !== c.id); A.mergeTo = null; A.mergeOk = false; A.rankRows = null; A.allLogs = null; openClient(to);
        toast(`Przeniesiono ${data.logs} ${HZ.plural(data.logs, "wynik", "wyniki", "wyników")}${data.skipped ? ` (${data.skipped} pominięto – były już na nowym koncie)` : ""}`); render(); }, text:"Przenieś dane" }) : null) : null;
    const consentBar = el("div", { class:"stack", style:"gap:6px" }, c.photo ? el("div", { class:"row", style:"flex-wrap:nowrap" }, HZ.avatar(c, "av"), el("span", { class:"small muted", text:"Zdjęcie profilowe klienta" }),
        el("button", { class:"ghost small", async onclick(e){ e.currentTarget.disabled = true; const { error } = await HZ.api.setPhoto(c.id, null); if (error){ toast(HZ.dbError(error)); return; } c.photo = null; A.rankRows = null; toast("Usunięto zdjęcie klienta"); render(); refreshRanking().then(render).catch(() => {}); }, text:"Usuń zdjęcie" })) : null,
      el("p", { class:"small muted", text: c.manual
        ? `Zgody (zebrane przez Ciebie): ranking ${cs.ranking ? "tak" : "nie"}, masa ciała ${cs.health ? "tak" : "nie"}.`
        : `Zgody klienta: polityka ${HZ.consentOk(c) ? "zaakceptowana" : "jeszcze nie"}, ranking ${cs.ranking ? "tak" : "nie"}, masa ciała ${cs.health ? "tak" : "nie"}.` }));
    const bwIn = el("input", { id:"cl-bw", inputmode:"decimal", placeholder:"kg", value: c.bodyweight ? HZ.fmtKg(c.bodyweight) : "", style:"max-width:6rem;text-align:center" });
    const hcIn = el("input", { id:"cl-health", type:"checkbox", style:"width:auto;margin-top:3px", checked: cs.health || null });
    const rkIn = el("input", { id:"cl-rank", type:"checkbox", style:"width:auto;margin-top:3px", checked: cs.ranking || null,
      async onchange(ev){ if (await setManualConsent(c, { ranking:ev.target.checked })) { toast(ev.target.checked ? "Klient w rankingu" : "Usunięto z rankingu"); render(); } } });
    const bwBar = el("div", { class:"card" }, el("h3", { text: c.manual ? "Zgody i masa ciała" : "Masa ciała" }),
        c.manual ? el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, rkIn, el("span", { text:"Klient zgodził się na udział w rankingu grupy." })) : null,
        c.manual ? null : el("p", { class:"small muted", style:"margin:0", text: c.bodyweight ? `Aktualnie: ${HZ.fmtKg(c.bodyweight)} kg${cs.by === "trener" ? " (wpisane przez Ciebie)" : " (wpisał/-a klient)"}.` : "Klient może wpisać wagę sam (Konto) albo wpisz ją tutaj, jeśli zgodził się ustnie." }),
        el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, hcIn, el("span", { text:"Klient wyraził wyraźną zgodę na przetwarzanie masy ciała (dane o zdrowiu) do rankingu siły względnej." })),
        el("div", { class:"row" }, el("span", { class:"small", text:"Masa ciała:" }), bwIn, el("span", { class:"small", text:"Rok ur.:" }),
          el("input", { id:"cl-by", inputmode:"numeric", maxlength:"4", placeholder:"1990", value: c.birthYear ? String(c.birthYear) : "", style:"max-width:5rem;text-align:center" }),
          el("select", { id:"cl-sex", "aria-label":"Płeć", value:c.sex || "", style:"max-width:7.5rem" }, el("option", { value:"", text:"płeć –" }), el("option", { value:"K", text:"Kobieta" }), el("option", { value:"M", text:"Mężczyzna" })),
          el("button", { async onclick(){ const v = HZ.parseNum(bwIn.value); if (v != null && (v < 25 || v > 300)){ toast("Wpisz masę ciała w kg."); return; }
            if (v != null && !hcIn.checked){ toast("Zaznacz, że klient zgodził się na przetwarzanie masy ciała."); return; }
            const bw = v == null || !hcIn.checked ? null : Math.round(v * 10) / 10;
            const byv = document.getElementById("cl-by").value.trim(), by = byv ? parseInt(byv, 10) : null;
            if (by != null && !(by >= 1920 && by <= new Date().getFullYear() - 16)){ toast("Wpisz rok urodzenia, np. 1990 (16+)."); return; }
            if (await setManualConsent(c, { health: bw != null }, { bodyweight:bw, birthYear:by, sex:document.getElementById("cl-sex").value || null })) { toast(bw != null ? "Zapisano masę ciała" : "Usunięto masę ciała"); render(); } }, text:"Zapisz" })));
    const advBar = c.manual ? null : el("label", { class:"row small", style:"flex-wrap:nowrap;cursor:pointer;gap:8px" },
      el("input", { id:"cl-adv", type:"checkbox", style:"width:auto", checked: c.advanced || null, async onchange(ev){ const on = ev.target.checked; const { error } = await HZ.api.setAdvanced(c.id, on);
        if (error){ ev.target.checked = !on; toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; } c.advanced = on; toast(on ? "Klient zaawansowany: widzi funkcje „dla zaawansowanych”" : "Zwykły widok klienta"); render(); } }),
      el("span", {}, el("b", { text:"Klient zaawansowany" }), " – widzi funkcje, które w ustawieniach są włączone „dla zaawansowanych” (np. RIR)."));
    const goals = HZ.feat("goals") ? HZ.goalsCard(c.goals || [], A.clientLogs || [], async next => { const { error } = await HZ.api.setGoals(c.id, next);
        if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; } c.goals = next; toast("Zapisano cele klienta"); render(); }, { key:"c-" + c.id, by:"coach", rerender:render, title:"Cele klienta", empty:"Brak celów. Dodaj cel, a klient zobaczy go u siebie z paskiem postępu." }) : null;
    const logsReady = !!A.clientLogs, has = logsReady && A.clientLogs.length, plan = planCard(c), tech = techHistory(c), k = "cl-";
    return [el("button", { class:"ghost back-btn", onclick(){ A.clientId = null; render(); window.scrollTo(0, 0); }, text:"‹ Wszyscy klienci" }), clientSummary(c),
      plan ? HZ.fold(k + "plan", "Plan na następny trening", "ustaw ciężar i powtórzenia", () => [plan], render) : null,
      HZ.fold(k + "past", "Wpisz wyniki za klienta", "także ze starszych treningów", () => [pastCard(c)], render),
      ...(logsReady ? HZ.progressView(A.clientLogs, c.name || "Klient", "c-" + A.clientId, render, { bw: c.bodyweight }) : [el("div", { class:"empty", text:"Wczytuję historię…" })]),
      ...(has ? HZ.personalStats(A.clientLogs, "", A.appr || {}, render, "cl").slice(1) : []),
      HZ.fold(k + "goals", HZ.feat("goals") ? "Cele i rekordy dodane ręcznie" : "Rekordy dodane ręcznie", "klient widzi je w Postępach", () => [goals, recordsEditor(c)], render),
      S.config.features.custom ? HZ.fold(k + "custom", "Progresja i zadanie", "tempo dokładania ciężaru, dodatkowe zadanie", () => [customCard(c)], render) : null,
      tech ? HZ.fold(k + "tech", "Ocena techniki", "widzisz tylko Ty", () => [tech], render) : null,
      HZ.fold(k + "data", "Masa ciała, zgody i widok", [c.bodyweight ? `${HZ.fmtKg(c.bodyweight)} kg` : "brak masy ciała", c.sex ? null : "brak płci", cs.ranking ? "w rankingu" : "poza rankingiem"].filter(Boolean).join(" · "), () => [bwBar, advBar, consentBar], render),
      HZ.fold(k + "acc", "Połącz lub usuń konto", c.email || (c.guest ? "gość" : c.manual ? "bez konta" : ""), () => [mergeBox, delBar], render)];
  }
  const nameIn = el("input", { id:"manual-name", maxlength:"60", placeholder:"Imię (i nazwisko)" });
  const infIn = el("input", { id:"manual-inf", type:"checkbox", style:"width:auto;margin-top:3px" });
  const rkIn = el("input", { id:"manual-rank", type:"checkbox", style:"width:auto;margin-top:3px" });
  const addCard = el("div", { class:"card" },
    el("p", { class:"small muted", text:"Dla osób bez telefonu. Wyniki wpisujesz za nich w zakładce Wyniki (przycisk „Wpisz wyniki”). Pojawiają się w rankingu i statystykach jak wszyscy." }),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, infIn,
      el("span", {}, "Klient ma ukończone 16 lat i został poinformowany o przetwarzaniu danych (", HZ.policyLink("polityka prywatności"), "). (wymagane)")),
    el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, rkIn,
      el("span", { text:"Klient zgodził się na udział w rankingu grupy. (dobrowolne)" })),
    el("div", { class:"row", style:"flex-wrap:nowrap" }, nameIn,
      el("button", { class:"primary", style:"white-space:nowrap", async onclick(ev){ const n = nameIn.value.trim().slice(0, 60); if (!n){ toast("Wpisz imię."); return; }
        if (!infIn.checked){ toast("Zaznacz, że klient został poinformowany o przetwarzaniu danych."); return; }
        ev.currentTarget.disabled = true; const { data, error } = await HZ.api.addManualClient(n, HZ.makeConsent(null, { age16:true, ranking:rkIn.checked, by:"trener" }));
        if (error){ toast(error.code === "permission-denied" ? "Firebase odrzucił zapis: wklej aktualny plik firestore.rules w Firestore → Rules i kliknij Publish." : HZ.dbError(error)); render(); return; }
        A.clients.push(data); A.clients.sort((a,b) => (a.name || "").localeCompare(b.name || "", "pl")); toast(`Dodano: ${n}`); render(); }, text:"Dodaj" })));
  const stale = A.clients.filter(c => c.guest && guestIdleDays(c) >= 90);
  const cleanCard = stale.length ? el("div", { class:"notice" }, el("span", { class:"small", text:`${stale.length} ${HZ.plural(stale.length, "gość nie trenuje", "gości nie trenuje", "gości nie trenuje")} od ponad 90 dni i nie ${stale.length === 1 ? "założył" : "założyło"} konta. Zgodnie z polityką prywatności usuń ich dane.` }),
    el("button", { class:"danger", async onclick(ev){ ev.currentTarget.disabled = true;
      for (const c of stale){ const { error } = await HZ.api.deleteClientData(c.id); if (error){ toast(HZ.dbError(error)); break; } A.clients = A.clients.filter(x => x.id !== c.id); }
      A.rankRows = null; toast("Usunięto nieaktywnych gości"); render(); }, text:"Usuń ich dane" })) : null;
  if (!A.clients.length) return [inviteCard(), addCard, el("div", { class:"empty" }, el("h3", { text:"Brak klientów" }), el("p", { class:"small", text:"Klienci pojawią się tu po założeniu konta na stronie głównej z kodem klubu albo gdy dodasz ich powyżej." }))];
  const q = (A.cq || "").trim().toLowerCase(), shown = A.clients.filter(c => !q || `${c.name || ""} ${c.email || ""}`.toLowerCase().includes(q));
  return [cleanCard, el("div", { class:"card cl-list" },
      el("div", { class:"cl-head" }, el("h2", { text:`Klienci (${A.clients.length})` }),
        A.clients.length > 6 ? el("input", { id:"cl-q", type:"search", placeholder:"🔍 Szukaj po imieniu…", "aria-label":"Szukaj klienta", value:A.cq || "", oninput(ev){ A.cq = ev.target.value; const pos = ev.target.selectionStart; render(); const n = document.getElementById("cl-q"); if (n){ n.focus(); try { n.setSelectionRange(pos, pos); } catch(_){} } } }) : null,
        el("button", { class:"ghost small", async onclick(){ await loadClients(); render(); toast("Odświeżono"); }, text:"Odśwież" })),
      shown.length ? el("div", { class:"ex-list tiles" }, shown.map(c => { const x = A.stats[c.id] || { n:0 };
        return el("button", { type:"button", class:"ex-item", onclick(){ openClient(c.id); } }, HZ.avatar(c, "av av-sm"),
          el("span", { class:"ex-item-main" }, el("b", { text:c.name || c.email || "Klient" }), el("span", { class:"small muted", text:[x.n ? `${x.n} ${HZ.plural(x.n, "trening", "treningi", "treningów")} · ostatnio ${HZ.fmtDate(x.last)}` : "jeszcze bez treningu", c.manual ? "bez konta" : c.guest ? "gość" : null].filter(Boolean).join(" · ") })),
          el("span", { class:"ex-item-go", "aria-hidden":"true", text:"›" })); })) : el("p", { class:"small muted", text:"Nikogo nie znaleziono." })),
    HZ.fold("cl-invite", "Zaproś klienta", "link i kod QR", () => [inviteCard()], render),
    HZ.fold("cl-add", "Dodaj klienta bez konta", "dla osób bez telefonu – wyniki wpisujesz Ty", () => [addCard], render)];
}

/* ---------- plan for the next training: trainer's weight & reps, or approve the system's suggestion ---------- */
function planCard(c){
  const logs = A.clientLogs; if (!logs || !logs.length || !A.clientPlan) return null;
  const sorted = [...logs].sort((a,b) => (b.date || "").localeCompare(a.date || ""));
  const mainIds = new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId)));
  const seen = new Map(); for (const l of sorted) for (const e of (l.entries || [])) if (!seen.has(e.exId) && HZ.exById(e.exId)) seen.set(e.exId, e.type || "kg");
  const items = [...seen.entries()].sort((a,b) => (mainIds.has(b[0]) ? 1 : 0) - (mainIds.has(a[0]) ? 1 : 0));
  const save = async (exId, val) => { const { error } = await HZ.api.setPlan(c.id, exId, val);
    if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; }
    A.clientPlan[exId] = val; toast(val ? "Ustawione na następny trening" : "Usunięto – klient dostanie zwykłą podpowiedź"); render(); };
  return el("div", { class:"card" }, el("h3", { text:"Na następny trening" }),
    el("p", { class:"small muted", text:"Klient zobaczy Twoje zalecenie zamiast podpowiedzi systemu (do czasu, aż zrobi to ćwiczenie). Zatwierdź podpowiedź jednym kliknięciem albo wpisz swoją." }),
    el("div", { class:"list" }, items.map(([exId, type]) => {
      const ex = HZ.exById(exId), base = S.config.features.custom ? HZ.progEx(ex, c.progression) : ex;
      const sg = HZ.suggest(HZ.dropRejected(logs, A.appr || {}), exId, type, base);
      const tip = HZ.trainerTip(A.clientPlan, logs, exId, (A.clientPlan[exId] || {}).type || type);   // the plan's own mode (may differ from the last session)
      const lastE = sorted.map(l => (l.entries || []).find(e => e.exId === exId)).find(Boolean); const lastW = lastE && HZ.workEntry(lastE);
      const T = (lastE && lastE.targetReps) || 5;
      const draft = (A.planDraft = A.planDraft || {})[c.id + exId] || (A.planDraft[c.id + exId] = { type, load: sg.next ?? null, reps: sg.reps || "" });
      const allowed = HZ.modesOf(ex);
      const nW = Math.max(0, ...S.workouts.flatMap(w => (w.stations || []).filter(st => st.exId === exId && HZ.secOf(st) === "main").map(st => st.warmup || 0)));
      if (draft.keep == null){ const cur = A.clientPlan[exId]; draft.keep = !!(cur && cur.keep); draft.warm = cur && Array.isArray(cur.warm) ? [...cur.warm] : []; }
      const autoW = draft.type === "kg" && nW ? HZ.warmupLoads({ ...ex, type:"kg" }, nW, typeof draft.load === "number" ? draft.load : null) : [];
      const extra = () => ({ keep: !!draft.keep, ...(draft.type === "kg" && draft.warm.some(v => v != null) ? { warm: draft.warm.slice(0, nW).map(v => v == null ? null : v) } : {}) });
      const bump = d => { const cur = typeof draft.load === "number" ? draft.load : (typeof sg.next === "number" ? sg.next : 0); draft.load = Math.max(0, Math.round((cur + d) * 100) / 100); render(); };
      const bandStep = d => { const bs = S.config.bands; let i = draft.load === "none" ? bs.length : HZ.bandIdx(draft.load); if (i < 0) i = 0; i = Math.max(0, Math.min(bs.length, i + d)); draft.load = i >= bs.length ? "none" : bs[i].id; render(); };
      return HZ.fold("plan-" + c.id + exId, ex.name, tip ? "✓ Ustawione: " + tip.title.replace("Trener zaleca: ", "") : "Podpowiedź: " + sg.title, () => el("div", { class:"stack", style:"gap:8px" },
        lastW ? el("span", { class:"small", text:`Ostatnio (${HZ.fmtDate(sorted.find(l => (l.entries || []).includes(lastE)).date)}): ${HZ.setsText(lastW, false)}` }) : null,
        el("span", { class:"small muted", text:"System: " + sg.title + (sg.reps ? ` · ${sg.reps} powt.` : "") }),
        allowed.length > 1 ? el("div", { class:"modes", role:"group", "aria-label":"Ciężar czy guma" }, allowed.map(m => el("button", { type:"button", "aria-pressed":String(draft.type === m),
          onclick(){ if (draft.type !== m){ draft.type = m; draft.load = m === "band" ? (S.config.bands[0] || {}).id || null : 0; render(); } }, text:HZ.MODE_LABEL[m] }))) : null,
        el("div", { class:"row", style:"flex-wrap:nowrap;gap:6px" },
          el("div", { style:"flex:1;min-width:0" }, HZ.loadInput({ ...ex, type:draft.type }, draft.load, v => { draft.load = v; if (v === 0 || v === null) setTimeout(render, 0); }, `pl-l-${exId}`)),
          el("input", { id:`pl-r-${exId}`, placeholder:"powt.", maxlength:"10", value:draft.reps, style:"width:5.5rem;text-align:center", oninput(e){ draft.reps = e.target.value; } })),
        el("div", { class:"chips" },
          ...(draft.type === "kg" ? [-2.5, -1.25, 1.25, 2.5, 5].map(d => el("button", { type:"button", class:"pick", onclick(){ bump(d); }, text:(d > 0 ? "+" : "−") + HZ.fmtKg(Math.abs(d)) }))
            : [el("button", { type:"button", class:"pick", onclick(){ bandStep(-1); }, text:"mocniejsza guma" }), el("button", { type:"button", class:"pick", onclick(){ bandStep(1); }, text:"słabsza guma" })]),
          lastW ? el("button", { type:"button", class:"pick", onclick(){ draft.type = lastE.type || "kg"; draft.load = HZ.workLoad(lastW); draft.reps = String(T); render(); }, text:"jak ostatnio" }) : null,
          el("button", { type:"button", class:"pick", onclick(){ draft.reps = String(Math.max(1, T - 2)); render(); }, text:`${Math.max(1, T - 2)} powt.` }),
          el("button", { type:"button", class:"pick", onclick(){ draft.reps = String(T); render(); }, text:`${T} powt. (pełne)` })),
        draft.type === "kg" && nW ? el("details", { class:"plan-warm", open: draft.warm.some(v => v != null) || null },
          el("summary", { class:"small", text:"Serie wstępne (opcjonalnie – puste = automatycznie)" }),
          el("div", { class:"row", style:"gap:6px;flex-wrap:wrap;margin-top:6px" }, Array.from({ length:nW }, (_, k) => el("label", { class:"f", style:"width:5.5rem" }, `W${k + 1} (kg)`,
            el("input", { id:`pl-w${k}-${exId}`, inputmode:"decimal", value: draft.warm[k] != null ? HZ.fmtKg(draft.warm[k]) : "", placeholder: autoW[k] === HZ.SCAP ? "akt." : autoW[k] != null ? HZ.fmtKg(autoW[k]) : "auto",
              oninput(e){ const v = e.target.value.trim(); draft.warm[k] = v === "" ? null : HZ.parseNum(v); } }))))) : null,
        el("label", { class:"row small", style:"flex-wrap:nowrap;gap:6px;cursor:pointer" }, el("input", { type:"checkbox", style:"width:auto", checked: draft.keep || null, onchange(e){ draft.keep = e.target.checked; } }),
          el("span", { text:"Na stałe – obowiązuje na kolejnych treningach, dopóki tego nie zmienisz" })),
        el("div", { class:"row" },
          sg.next != null ? el("button", { class:"primary", onclick(){ save(exId, { load:sg.next, reps:sg.reps || "", type, at:new Date().toISOString(), src:"system", ...extra() }); }, text:"✓ Zatwierdź podpowiedź" }) : null,
          sg.kind === "up" ? el("button", { onclick(){ save(exId, { load:sg.next, reps:String(T), type, at:new Date().toISOString(), src:"trener", ...extra() }); }, text:`✓ Dołóż i zostań przy ${T} powt.` }) : null,
          el("button", { onclick(){ if (draft.load == null || draft.load === ""){ toast("Wpisz ciężar albo wybierz gumę."); return; }
            save(exId, { load:draft.load, reps:String(draft.reps || "").trim().replace(/-/g, "–").slice(0, 10), type:draft.type, at:new Date().toISOString(), src:"trener", ...extra() }); }, text:"Zapisz moje" }),
          tip ? el("button", { class:"ghost", onclick(){ save(exId, null); }, text:"Usuń" }) : null)), render, { cls:"flat" }); })));
}
/* individual progression + extra task (feature "custom") */
function customCard(c){
  const task = el("textarea", { id:"cl-task", maxlength:"300", value:c.task || "", placeholder:"np. Dodatkowo 3×10 pompek na koniec" });
  const saveU = async patch => { const { error } = await HZ.api.updateClient(c.id, patch);
    if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return false; } Object.assign(c, patch); render(); return true; };
  return el("div", { class:"card" }, el("h3", { text:"Indywidualna progresja" }),
    el("label", { class:"f" }, "Tempo progresji", el("select", { id:"cl-prog", value:c.progression || "std", async onchange(e){ if (await saveU({ progression:e.target.value })) toast("Zapisano progresję"); } },
      el("option", { value:"std", text:"Standardowa" }), el("option", { value:"fast", text:"Szybsza – większe skoki ciężaru" }), el("option", { value:"slow", text:"Wolniejsza – tylko najmniejszy skok" }))),
    el("label", { class:"f" }, "Dodatkowe zadanie (klient zobaczy je na treningu)", task),
    el("div", { class:"row" }, el("button", { onclick(){ saveU({ task:task.value.trim().slice(0, 300) }).then(ok => ok && toast("Zapisano zadanie")); }, text:"Zapisz zadanie" }),
      c.task ? el("button", { class:"ghost", onclick(){ saveU({ task:"" }).then(ok => ok && toast("Usunięto zadanie")); }, text:"Usuń" }) : null));
}

/* ---------- client features (simple by default; more for advanced clients) ---------- */
/* full backup (JSON) + every result as a spreadsheet */
/* database rules: link to Google Cloud Shell + the one command to paste there */
const RULES_CMD = "curl -sL oskarzio.github.io/hubzone-edziennik/u.py | python3";
function rulesCard(){
  const copy = async () => { try { await navigator.clipboard.writeText(RULES_CMD); toast("Skopiowano – wklej w Cloud Shell i naciśnij Enter"); }
    catch(e){ const i = document.getElementById("rules-cmd"); if (i){ i.select(); document.execCommand("copy"); toast("Skopiowano"); } } };
  return el("div", { class:"card" },
    el("h3", { text:"🛠️ Reguły bazy (aktualizacja)" }),
    el("p", { class:"small muted", text:"Gdy aplikacja prosi o aktualizację reguł (np. nie zapisują się zwycięzcy miesiąca): 1) skopiuj komendę, 2) otwórz Google Cloud Shell, 3) wklej i naciśnij Enter." }),
    el("input", { id:"rules-cmd", readonly:true, value:RULES_CMD, style:"font-family:ui-monospace,monospace;font-size:.85rem", onclick(e){ e.target.select(); } }),
    el("div", { class:"row", style:"gap:8px;flex-wrap:wrap" },
      el("button", { class:"primary", onclick:copy, text:"📋 Skopiuj komendę" }),
      el("a", { class:"btn", href:"https://shell.cloud.google.com/?show=terminal", target:"_blank", rel:"noopener", text:"Otwórz Google Cloud Shell ↗" })));
}
function backupCard(){
  return el("div", { class:"card" }, el("h3", { text:"Kopia zapasowa i eksport" }),
    el("p", { class:"small muted", text:"Kopia zapasowa zawiera wszystkie dane aplikacji (bez kodu klubu). Przechowuj ją bezpiecznie – są w niej dane klientów." }),
    el("div", { class:"row" },
      el("button", { async onclick(e){ e.currentTarget.disabled = true; const { data, error } = await HZ.api.backup(); e.currentTarget.disabled = false; if (error){ toast(HZ.dbError(error)); return; }
        const a = el("a", { href:URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type:"application/json" })), download:`hubzone-kopia-${HZ.todayISO()}.json` }); document.body.append(a); a.click(); setTimeout(() => a.remove(), 500); toast("Pobrano kopię zapasową"); }, text:"Pobierz kopię (JSON)" }),
      el("button", { onclick(){ const names = Object.fromEntries([...(A.clients || []), ...(A.admins || [])].map(c => [c.id, c.name]));
        HZ.csvDownload(`hubzone-wyniki-${HZ.todayISO()}.csv`, HZ.logsCsvRows(A.allLogs || [], id => names[id] || "")); }, text:"Wszystkie wyniki (Excel)" })));
}
function featCard(){
  const f = S.config.features;
  const save = async patch => { const { error } = await HZ.api.setFeatures(patch); if (error){ toast(HZ.dbError(error)); return; } Object.assign(f, patch); HZ.applyHolo(); toast("Zapisano"); render(); };
  const sel = (key, label, hint) => el("label", { class:"f" }, label,
    el("select", { id:"feat-" + key, value:f[key], onchange(e){ save({ [key]:e.target.value }); } },
      el("option", { value:"off", text:"Wyłączone" }), el("option", { value:"adv", text:"Tylko klienci zaawansowani" }), el("option", { value:"all", text:"Wszyscy klienci" })),
    hint ? el("span", { class:"small muted", style:"font-weight:400", text:hint }) : null);
  const chk = (key, label, hint, onTurnOn) => el("label", { class:"row small", style:"flex-wrap:nowrap;align-items:flex-start;cursor:pointer;gap:8px" },
    el("input", { id:"feat-" + key, type:"checkbox", style:"width:auto;margin-top:3px", checked: f[key] ? true : null, onchange(e){ save({ [key]:e.target.checked, ...(e.target.checked && onTurnOn ? onTurnOn() : {}) }); } }),
    el("span", {}, el("b", { text:label }), hint ? " – " + hint : ""));
  return el("div", { class:"card" }, el("h2", { text:"Funkcje dla klientów" }),
    el("p", { class:"small muted", text:"Domyślnie widok klienta jest prosty. Bardziej zaawansowane rzeczy włączasz wszystkim albo tylko klientom oznaczonym jako zaawansowani (Klienci → imię). Ty w panelu widzisz zawsze wszystko." }),
    el("div", { class:"stack", style:"gap:14px" },
      sel("rir", "RIR (zapas powtórzeń)", "Bez RIR podpowiedzi opierają się na zrobionych powtórzeniach."),
      sel("acc", "Akcesoria (stacje)", "Wyłączone: klient widzi tylko trening główny. Akcesoria zostają w planie."),
      sel("pain", "„Czy coś bolało?” (beta)", "Po wpisaniu klient dostaje radę: zmniejsz ciężar albo zapytaj trenera.")),
    chk("goals", "Cele", "klient (i Ty w karcie klienta) ustawia cel, np. podciąganie bez gumy albo 60 kg, i widzi pasek postępu."),
    chk("signups", "Zapisy na zajęcia z limitem miejsc", "w treningu ustawiasz limit miejsc, a klienci zapisują się na najbliższe zajęcia."),
    chk("timer", "Stoper przerwy", "przycisk „⏱ Przerwa” przy każdym ćwiczeniu: odlicza przerwę między seriami i daje sygnał na koniec."),
    chk("requireStart", "Wpisywanie dopiero po rozpoczęciu treningu", "w Treningach klikasz „Rozpocznij” na zajęciach i „Zakończ” po nich. Bez tego nikt spoza zajęć nic nie wpisze."),
    chk("approve", "Każdy rekord ciężaru zatwierdzam ja", "bez tego zatwierdzasz tylko podejrzanie duże skoki (więcej niż 2× skok ciężaru albo 10%). Niezatwierdzone nie liczą się do rankingu.", () => ({ approveSince:HZ.todayISO() })),
    chk("holo", "Animacja holograficzna podium", "błyszczące naklejki za 1., 2. i 3. miejsce w rankingu."),
    chk("custom", "Indywidualna progresja i zadania", "w karcie klienta ustawisz szybszą lub wolniejszą progresję i dodatkowe zadanie, które zobaczy na treningu."),
    chk("groups", "Podział na grupy treningów", "np. „Piątek – grupa” i „Wtorek – siłownia”. Klient wybiera zajęcia, Ty filtrujesz treningi po grupie."),
    f.groups ? groupsEditor() : null);
}
function groupsEditor(){
  const g = A.editGroups || (A.editGroups = HZ.clone(S.config.groups || []));
  return el("div", { class:"stack", style:"gap:8px;border-top:1px solid var(--line);padding-top:10px" }, el("h3", { text:"Grupy" }),
    g.length ? null : el("p", { class:"small muted", text:"Dodaj przynajmniej dwie grupy. Istniejące treningi bez grupy przypiszesz w edycji treningu." }),
    g.map((x, i) => el("div", { class:"row", style:"flex-wrap:nowrap" }, el("input", { id:"grp-" + i, maxlength:"40", value:x.name, placeholder:"np. Piątek – grupa", oninput(e){ x.name = e.target.value; } }),
      el("button", { class:"ghost", "aria-label":"Usuń grupę", onclick(){ g.splice(i, 1); render(); }, text:"✕" }))),
    el("div", { class:"row" }, el("button", { onclick(){ g.push({ id:HZ.uuid().slice(0, 8), name:"" }); render(); }, text:"+ Grupa" }),
      el("button", { class:"primary", async onclick(){ const clean = g.filter(x => x.name.trim()).map(x => ({ id:x.id, name:x.name.trim().slice(0, 40) }));
        const { error } = await HZ.api.saveGroups(clean); if (error){ toast(HZ.dbError(error)); return; } S.config.groups = clean; A.editGroups = null; toast("Zapisano grupy"); render(); }, text:"Zapisz grupy" })));
}
function openBtn(w){
  if (!w || (!w.open && w.date < HZ.todayISO())) return null;   // past trainings can't be started
  return w.open ? el("button", { class:"danger", async onclick(ev){ ev.currentTarget.disabled = true; const { error } = await HZ.api.setWorkoutOpen(w.id, false); if (error){ toast(HZ.dbError(error)); return; }
      w.open = false; w.closedAt = new Date().toISOString(); toast("Zakończono – klienci nie mogą już wpisywać"); render(); }, text:"■ Zakończ wpisywanie" })
    : el("button", { class:"primary", async onclick(ev){ ev.currentTarget.disabled = true; const { error } = await HZ.api.setWorkoutOpen(w.id, true); if (error){ toast(HZ.dbError(error)); return; }
      w.open = true; delete w.closedAt; toast("Trening rozpoczęty – klienci mogą wpisywać"); render(); }, text: w.closedAt ? "▶ Otwórz ponownie" : "▶ Rozpocznij trening" });
}
/* records waiting for the trainer: big jumps always, every weight record when approval is on */
function pendingAll(){
  if (!A.allLogs) return [];
  const byUser = {}; for (const l of A.allLogs) (byUser[l.user_id] = byUser[l.user_id] || []).push(l);
  return A.clients.flatMap(c => HZ.computeStats(byUser[c.id] || [], A.appr || {}).pending.map(p => ({ ...p, client:c })));
}
async function decide(p, val){
  const { error } = await HZ.api.setApproval(p.logId, p.client.id, p.stationId, val);
  if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; }
  const a = A.appr[p.logId] || (A.appr[p.logId] = { id:p.logId, user_id:p.client.id, items:{} }); a.items = { ...(a.items || {}), [p.stationId]:val };
  if (S.config.rankingEnabled !== false && p.client.consent && p.client.consent.ranking) await syncManualRanking(p.client, A.allLogs.filter(l => l.user_id === p.client.id));
  A.rankRows = null; toast(val === "ok" ? "Zatwierdzono rekord" : "Odrzucono – nie liczy się do rekordów"); render();
}
async function decideAll(list){
  if (!window.confirm(`Zatwierdzić wszystkie rekordy (${list.length})? Wejdą do rekordów i rankingu.`)) return;
  A.busyAll = true; render(); let ok = 0; const touched = new Map();
  for (const p of list){ const { error } = await HZ.api.setApproval(p.logId, p.client.id, p.stationId, "ok");
    if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); break; }
    const a = A.appr[p.logId] || (A.appr[p.logId] = { id:p.logId, user_id:p.client.id, items:{} }); a.items = { ...(a.items || {}), [p.stationId]:"ok" }; touched.set(p.client.id, p.client); ok++; }
  if (S.config.rankingEnabled !== false) for (const c of touched.values()) if (c.consent && c.consent.ranking) await syncManualRanking(c, A.allLogs.filter(l => l.user_id === c.id));
  A.busyAll = false; A.rankRows = null; if (ok) toast(`Zatwierdzono ${ok} ${HZ.plural(ok, "rekord", "rekordy", "rekordów")}`); render();
}
function approvalCard(){
  const list = pendingAll(); if (!list.length) return null;
  return HZ.fold("approve", "Rekordy do zatwierdzenia", "duże skoki – nie liczą się, dopóki ich nie zatwierdzisz", () => [
    list.length > 1 ? el("button", { style:"align-self:flex-start", disabled: A.busyAll || null, onclick(){ decideAll(list); }, text: A.busyAll ? "Zatwierdzam…" : `Zatwierdź wszystkie (${list.length})` }) : null,
    el("div", { class:"appr-list" }, list.map(p => el("div", { class:"appr" },
      el("div", { class:"stack", style:"gap:1px;min-width:0" }, el("span", {}, el("b", { text:p.client.name }), ` · ${p.name}`),
        el("span", { class:"small muted", text:`${p.from === 0 ? "bez ciężaru" : HZ.fmtKg(p.from) + " kg"} → ${HZ.fmtKg(p.to)} kg × ${p.reps} · ${HZ.fmtDate(p.date)}` })),
      el("button", { class:"appr-ok", "aria-label":`Zatwierdź: ${p.client.name}, ${p.name}`, onclick(){ decide(p, "ok"); }, text:"✓" }), el("button", { class:"ghost", "aria-label":`Odrzuć: ${p.client.name}, ${p.name}`, onclick(){ decide(p, "no"); }, text:"✕" })))),
    el("p", { class:"small muted", text:"Odrzucony wynik zostaje w historii klienta." })], render, { badge:list.length });
}
/* unsent draft: the trainer sees it and can save it as the result */
/* trainer's comment to a client's result – the client sees it with the training and in "Postępy" */
function feedbackBox(log, client, wid){
  const id = log.id || (client.id + "_" + wid), cur = (A.feedback || {})[id], st = (A.fbDraft = A.fbDraft || {});
  if (!st[id] && !cur && !A.fbOpen?.[id]) return el("button", { class:"ghost small", style:"align-self:flex-start", onclick(){ (A.fbOpen = A.fbOpen || {})[id] = true; render(); }, text:"💬 Dodaj komentarz dla klienta" });
  const ta = el("textarea", { id:"fb-" + id, rows:"2", maxlength:"500", placeholder:"np. Ładna technika! Następnym razem +2,5 kg.", value: st[id] != null ? st[id] : cur ? cur.text : "", oninput(e){ st[id] = e.target.value; } });
  return el("div", { class:"stack coach-edit", style:"gap:6px" }, el("span", { class:"small muted", text: cur ? `Komentarz dla klienta (zapisany ${HZ.fmtDate((cur.at || "").slice(0, 10))})` : "Komentarz dla klienta" }), ta,
    el("div", { class:"row" }, el("button", { class:"primary small", async onclick(e){ const t = (st[id] != null ? st[id] : cur ? cur.text : "").trim(); e.currentTarget.disabled = true;
        const { error } = await HZ.api.setFeedback(id, client.id, wid, t); e.currentTarget.disabled = false;
        if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; }
        if (t) (A.feedback = A.feedback || {})[id] = { id, user_id:client.id, workout_id:wid, text:t, at:new Date().toISOString() }; else if (A.feedback) delete A.feedback[id];
        delete st[id]; if (A.fbOpen) delete A.fbOpen[id]; toast(t ? "Komentarz zapisany – klient go zobaczy" : "Usunięto komentarz"); render(); }, text:"Zapisz komentarz" }),
      cur ? el("button", { class:"ghost small", async onclick(){ const { error } = await HZ.api.setFeedback(id, client.id, wid, ""); if (error){ toast(HZ.dbError(error)); return; } delete A.feedback[id]; delete st[id]; render(); }, text:"Usuń" }) : null));
}
function draftBox(dr, client, wid, hasLog){
  return el("div", { class:"stack", style:"gap:6px;border:1px dashed var(--line);border-radius:8px;padding:8px" },
    el("span", { class:"chip warn", style:"align-self:flex-start", text:`${hasLog ? "Niewysłane zmiany" : "Nie wysłano"} · wersja robocza z ${new Date(dr.saved_at).toLocaleTimeString("pl-PL", { hour:"2-digit", minute:"2-digit" })}` }),
    el("div", { class:"list" }, (dr.entries || []).map(e => el("div", { class:"stack", style:"gap:2px" }, el("span", { style:"font-weight:600", text:e.exName }), el("span", { class:"num", text:HZ.setsText(e) })))),
    dr.pain ? el("span", { class:"chip bad", style:"align-self:flex-start", text:"Ból: " + dr.pain }) : null,
    el("button", { style:"align-self:flex-start", async onclick(ev){ ev.currentTarget.disabled = true;
      const { pain, ...rest } = dr; const row = { user_id:client.id, workout_id:wid, date:dr.date, title:dr.title || "", own:false, fatigue:dr.fatigue ?? null, note:dr.note || "", entries:dr.entries || [], saved_at:new Date().toISOString(), ...(pain ? { pain } : {}) };
      const { error } = await HZ.api.saveWorkoutLog(row); if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); ev.currentTarget.disabled = false; return; }
      await HZ.api.deleteDraft(client.id, wid); toast(`Zapisano wynik: ${client.name}`); await loadClients().catch(() => {}); loadResults(wid); }, text:"Zapisz jako wynik" }));
}
/* technique score 1–5 + short note: visible only to the trainer */
function techPick(log, client, wid, e){
  const cur = ((A.res.tech || {})[log.id] || {})[e.stationId] || {};
  const save = async val => { const { error } = await HZ.api.setTechnique(log.id, client.id, wid, e.stationId, val);
    if (error){ toast(error.code === "permission-denied" ? "Wgraj nowe reguły bazy (skrypt u.py)." : HZ.dbError(error)); return; }
    A.res.tech = A.res.tech || {}; A.res.tech[log.id] = { ...(A.res.tech[log.id] || {}), [e.stationId]:val }; render(); };
  const note = el("input", { class:"small", placeholder:"notatka (tylko dla Ciebie)", maxlength:"120", value:cur.note || "", style:"flex:1 1 140px;min-width:0;padding:4px 8px",
    onchange(ev){ save({ score:cur.score ?? null, note:ev.target.value.trim().slice(0,120) }); } });
  return el("div", { class:"techpick" }, el("span", { class:"small muted", text:"Technika:" }),
    [1,2,3,4,5].map(n => el("button", { type:"button", class:"ghost", "aria-pressed":String(cur.score === n), title:["","zła","słaba","ok","dobra","bardzo dobra"][n],
      onclick(){ save({ score: cur.score === n ? null : n, note:cur.note || "" }); }, text:String(n) })), cur.score != null || cur.note ? note : null);
}
function techHistory(c){
  if (!A.clientTech || !A.clientLogs) return null;
  const rows = [];
  for (const t of A.clientTech){ const log = A.clientLogs.find(l => l.id === t.id); if (!log) continue;
    for (const [sid, v] of Object.entries(t.items || {})){ if (v.score == null && !v.note) continue; const e = (log.entries || []).find(x => x.stationId === sid);
      rows.push({ date:log.date, name: e ? e.exName : "Ćwiczenie", ...v }); } }
  if (!rows.length) return null;
  rows.sort((a,b) => b.date.localeCompare(a.date));
  return el("div", { class:"card" }, el("h3", { text:"Ocena techniki (widzisz tylko Ty)" }),
    el("div", { class:"list" }, rows.slice(0, 12).map(r => el("div", { class:"row between", style:"flex-wrap:nowrap" },
      el("span", { style:"min-width:0" }, el("b", { text:r.name }), r.note ? el("span", { class:"small muted", text:" · " + r.note }) : null),
      el("span", { class:"small", style:"white-space:nowrap", text:(r.score != null ? `${r.score}/5 · ` : "") + HZ.fmtDate(r.date) })))));
}

/* ---------- trainer adds earlier trainings (e.g. from before the app) for any client ---------- */
function pastCard(c){
  const done = new Set((A.clientLogs || []).map(l => l.workout_id));
  const ws = HZ.sortedWorkouts().reverse();
  const sel = el("select", { id:"past-w", "aria-label":"Trening" }, ws.map(w => el("option", { value:w.id, text:`${HZ.workoutLabel(w)}${done.has(w.id) ? " ✓ wpisany" : ""}` })));
  const prevFri = (() => { const first = HZ.sortedWorkouts()[0]; const d = first ? new Date(first.date + "T12:00:00") : new Date(); d.setDate(d.getDate() - 7); return d.toLocaleDateString("sv-SE"); })();
  return el("div", { class:"card" }, el("h3", { text:"Wpisz wyniki za klienta" }),
    el("p", { class:"small muted", text:"Np. treningi sprzed aplikacji. Wybierz trening i wpisz serie. Klient zobaczy je u siebie w postępach, rekordach i rankingu." }),
    ws.length ? el("div", { class:"row", style:"flex-wrap:nowrap" }, el("div", { style:"flex:1;min-width:0" }, sel),
      el("button", { class:"primary", style:"white-space:nowrap", onclick(){ openEntry(c, sel.value); }, text:"Wpisz wyniki" })) : null,
    el("button", { class:"ghost", style:"align-self:flex-start", onclick(){
      const last = HZ.sortedWorkouts()[0];
      A.backTo = c.id; A.tab = "workouts"; HZ.LS.set("hz-admin-tab", "workouts");
      A.editW = { id:null, date:prevFri, title:"", note:"", stations: last ? HZ.clone(last.stations || []).map(s => ({ ...s, id:HZ.uuid() })) : [newStation("main"), newStation("acc")] };
      render(); window.scrollTo(0, 0); }, text:"+ Trening z wcześniejszą datą (nie ma go na liście)" }));
}

/* ---------- invite: link + QR ---------- */
function guestIdleDays(c){ const s = A.stats[c.id]; const last = (s && s.last) || (c.created_at || "").slice(0, 10); if (!last) return 0; return Math.floor((Date.now() - new Date(last + "T12:00:00").getTime()) / 864e5); }
function inviteLink(){ return HZ.inviteUrl(A.inviteNoCode ? "" : A.joinCode || ""); }
function inviteCard(){
  const url = inviteLink();
  const qr = window.HZQR ? HZQR.svg(url) : null; if (qr) qr.setAttribute("class", "qr");
  return el("div", { class:"card invite" }, el("h2", { text:"Zaproś na trening" }),
    el("p", { class:"small muted", text: A.inviteNoCode || !A.joinCode ? "Link prowadzi do aplikacji. Nowa osoba wpisze kod klubu sama." : "Osoba, która zeskanuje kod albo kliknie link, od razu wchodzi jako gość: wpisuje tylko imię. Kod klubu jest już w linku." }),
    el("div", { class:"invite-body" }, qr ? el("button", { class:"qrbtn", "aria-label":"Pokaż kod QR na cały ekran", onclick(){ A.showQr = true; render(); } }, qr) : null,
      el("div", { class:"stack", style:"gap:8px;flex:1;min-width:0" },
        el("input", { id:"invite-url", readonly:true, value:url, onfocus(e){ e.target.select(); } }),
        el("div", { class:"row" },
          el("button", { class:"primary", onclick(){ A.showQr = true; render(); }, text:"Pokaż QR na cały ekran" }),
          el("button", { async onclick(){ try { await navigator.clipboard.writeText(url); toast("Skopiowano link"); } catch(e){ const i = document.getElementById("invite-url"); i.select(); toast("Zaznaczono link – skopiuj go"); } }, text:"Kopiuj link" }),
          navigator.share ? el("button", { async onclick(){ try { await navigator.share({ title:"Hubzone Weightlifting e-Dziennik", text:"Zapisuj swoje wyniki z treningu w e-Dzienniku Hubzone:", url }); } catch(e){} }, text:"Udostępnij" }) : null),
        A.joinCode ? el("label", { class:"row small", style:"flex-wrap:nowrap;cursor:pointer" },
          el("input", { id:"invite-nocode", type:"checkbox", style:"width:auto", checked: A.inviteNoCode || null, onchange(e){ A.inviteNoCode = e.target.checked; render(); } }),
          el("span", { text:"Link bez kodu klubu (np. do publicznego posta)" })) : el("p", { class:"small", style:"color:var(--bad)", text:"Ustaw kod klubu (Opcje → Kod klubu i goście), wtedy link wpuści od razu." }))));
}
function qrScreen(){
  const url = inviteLink(); const qr = HZQR.svg(url); qr.setAttribute("class", "qr big");
  return el("div", { class:"qrscreen", onclick(){ A.showQr = false; render(); } },
    el("div", { class:"brand-mini", text:"Hubzone Weightlifting e-Dziennik" }),
    qr,
    el("p", { class:"qrhint", text:"Zeskanuj aparatem telefonu i wpisz swoje imię" }),
    el("p", { class:"small", style:"opacity:.7;word-break:break-all", text:url }),
    el("button", { onclick(){ A.showQr = false; render(); }, text:"Zamknij" }));
}

/* ---------- class mode: rotation timer + who is on which station (for a TV, tablet or phone in the gym) ----------
   LV = { wid, min, brk, st:[station ids], g:{ uid: start index }, show, snd, phase:"setup"|"work"|"break"|"done", round, end | left, dur } */
let LV = (() => { const v = HZ.LS.get("hz-live"); return v && v.phase !== "done" && Date.now() - (v.at || 0) < 4 * 36e5 ? v : null; })();
let lvTick = null, lvAc = null, lvLock = null, lvPlans = {}, lvBeeped = null;
const lvSave = () => { if (LV){ LV.at = Date.now(); HZ.LS.set("hz-live", LV); } else HZ.LS.set("hz-live", null); };
const lvStations = () => { const w = S.workouts.find(x => x.id === LV.wid); return HZ.orderStations((w && w.stations) || []).filter(x => HZ.exById(x.exId)); };
const lvOn = () => lvStations().filter(x => LV.st.includes(x.id));
const lvPeople = i => { const n = lvOn().length || 1; return A.clients.filter(c => LV.g[c.id] != null && (LV.g[c.id] + LV.round) % n === i); };
/* keep groups valid and even after a change of stations */
function lvFit(){ const n = lvOn().length; if (!n) return; const cnt = Array(n).fill(0);
  Object.values(LV.g).forEach(v => { if (v < n) cnt[v]++; });
  for (const id of Object.keys(LV.g)) if (LV.g[id] >= n){ const j = cnt.indexOf(Math.min(...cnt)); LV.g[id] = j; cnt[j]++; } }
function lvAdd(id){ const n = lvOn().length || 1, cnt = Array(n).fill(0); Object.values(LV.g).forEach(v => { if (v < n) cnt[v]++; }); LV.g[id] = cnt.indexOf(Math.min(...cnt)); }
function lvDeal(shuffle){ const ids = Object.keys(LV.g); if (shuffle) for (let i = ids.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; } LV.g = {}; ids.forEach(lvAdd); }
async function liveOpen(w){
  if (LV && LV.wid === w.id && LV.phase !== "done"){ render(); return; }
  clearInterval(lvTick); lvTick = null;
  const st = HZ.orderStations(w.stations || []).filter(x => HZ.exById(x.exId)), m = HZ.parseRest(((w.note || "").match(/co\s+(\d+)\s*min/i) || [])[0]) || HZ.parseRest((st.find(x => x.work) || {}).work);
  LV = { wid:w.id, min: m && m >= 60 && m <= 3600 ? Math.round(m / 60) : 8, brk:30, st:st.map(x => x.id), g:{}, show:false, snd:true, phase:"setup", round:0 };
  // start list: signed up for this class, otherwise everyone seen in the last 5 weeks
  const su = A.signups && A.signups[w.id], cut = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10);
  let abs = new Set(); try { const r = await HZ.api.getAbsent(w.id); abs = new Set(r.data || []); } catch(e){}
  A.clients.filter(c => !abs.has(c.id) && (su && su.uids.length ? su.uids.includes(c.id) : ((A.stats[c.id] || {}).last || "") >= cut)).forEach(c => lvAdd(c.id));
  lvSave(); render(); window.scrollTo(0, 0);
}
function lvClose(){ clearInterval(lvTick); lvTick = null; LV = null; lvSave(); if (lvLock){ lvLock.release().catch(() => {}); lvLock = null; } if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); render(); window.scrollTo(0, 0); }
/* end of a test: back to the setup, nothing is kept but the settings */
function lvEndTest(){ clearInterval(lvTick); lvTick = null; Object.assign(LV, { test:false, edit:false, phase:"setup", round:0, end:null, left:null }); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); lvSave(); render(); window.scrollTo(0, 0); }
function lvAudio(){ try { const AC = window.AudioContext || window.webkitAudioContext; if (AC){ lvAc = lvAc || new AC(); if (lvAc.state === "suspended") lvAc.resume(); } } catch(e){} }
function lvBeep(times, f = 880, len = .25){ if (!LV || !LV.snd || !lvAc) return; try { times.forEach(t => { const o = lvAc.createOscillator(), g = lvAc.createGain(), at = lvAc.currentTime + t; o.type = "square"; o.frequency.value = f; o.connect(g); g.connect(lvAc.destination);
  g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(.35, at + .02); g.gain.exponentialRampToValueAtTime(.0001, at + len); o.start(at); o.stop(at + len + .02); }); } catch(e){} }
async function lvAwake(){ if (lvLock || !navigator.wakeLock || document.visibilityState !== "visible") return; try { lvLock = await navigator.wakeLock.request("screen"); lvLock.addEventListener("release", () => { lvLock = null; }); } catch(e){} }
document.addEventListener("visibilitychange", () => { if (LV && LV.phase !== "setup") lvAwake(); });
/* LV.test = the whole class in fast forward */
function lvPhase(phase, from){ const d = (LV.test ? (phase === "work" ? 20 : Math.min(LV.brk, 8)) : phase === "work" ? LV.min * 60 : LV.brk) * 1000; LV.phase = phase; LV.dur = d; LV.left = null; LV.end = from + d; }
/* next step of the class; `from` = when it should have started (so the clock stays exact after the screen slept) */
function lvNext(from){ const n = lvOn().length;
  if (LV.phase === "work"){ if (LV.round >= n - 1){ LV.phase = "done"; LV.end = null; LV.left = null; return; } if (LV.brk > 0){ lvPhase("break", from); return; } }
  LV.round++; lvPhase("work", from); }
const lvLeft = () => LV.left != null ? LV.left : Math.max(0, (LV.end || 0) - Date.now());
function lvRun(){ clearInterval(lvTick); lvTick = setInterval(() => { if (!LV || LV.edit || !["work", "break"].includes(LV.phase)) return; if (LV.left != null) return;
    let moved = false; while (LV.end && Date.now() >= LV.end){ const was = LV.phase, e = LV.end; lvNext(e); moved = true; if (LV.phase === "done") break; if (was === LV.phase && LV.end <= e) break; }
    if (moved){ lvSave(); lvBeeped = null; LV.phase === "work" ? lvBeep([0, .35, .7], 1100, .3) : lvBeep([0, .45], 620, .4); HZ.buzz([250, 120, 250]); render(); return; }
    const sec = Math.ceil(lvLeft() / 1000), t = document.getElementById("lv-time"), b = document.getElementById("lv-bar"); if (t) t.textContent = HZ.fmtClock(sec);
    if (b) b.style.width = (LV.dur ? Math.min(100, 100 - lvLeft() / LV.dur * 100) : 0) + "%"; const s = document.querySelector(".lv"); if (s) s.classList.toggle("soon", sec <= 10);
    if (sec <= 3 && sec > 0 && lvBeeped !== sec){ lvBeeped = sec; lvBeep([0], 880, .12); } }, 200); }
/* weight for today: the trainer's plan first, then the usual tip */
function lvLoad(c, exId){ const logs = HZ.dropRejected(A.allLogs.filter(l => l.user_id === c.id), A.appr || {}), h = HZ.history(logs, exId, LV.wid); if (!h.length) return "";
  const type = h[0].entry.type || "kg", ex = HZ.exById(exId), tip = HZ.trainerTip(lvPlans[c.id] || {}, logs, exId, type), sg = tip || HZ.suggest(logs, exId, type, S.config.features.custom ? HZ.progEx(ex, c.progression) : ex, LV.wid);
  return sg && sg.next != null ? HZ.loadName({ ...ex, type }, sg.next) : ""; }
async function lvPlansLoad(){ const ids = Object.keys(LV.g).filter(id => !lvPlans[id]); await Promise.all(ids.map(async id => { try { const r = await HZ.api.planOf(id); lvPlans[id] = r.data || {}; } catch(e){ lvPlans[id] = {}; } })); }
function liveScreen(){
  if (LV.phase === "setup" || LV.edit) return liveSetup();
  if (!lvTick) lvRun(); lvAwake();
  const st = lvOn(), n = st.length, lbs = HZ.stationLabels(lvStations()), done = LV.phase === "done", brk = LV.phase === "break", paused = LV.left != null, sec = Math.ceil(lvLeft() / 1000);
  const full = () => { const r = document.documentElement; document.fullscreenElement ? document.exitFullscreen() : r.requestFullscreen && r.requestFullscreen().catch(() => {}); };
  const jump = d => { const r = Math.max(0, Math.min(n - 1, LV.round + d)); LV.round = r; const p = LV.left != null; lvPhase("work", Date.now()); if (p){ LV.left = LV.dur; LV.end = null; } lvBeeped = null; lvSave(); render(); };
  if (done && LV.test) return el("div", { class:"lv done" }, el("div", { class:"lv-end" }, el("h1", { text:"Test skończony ✅" }), el("p", { text:"Tak samo zadziała na zajęciach, tylko z Twoimi czasami. Nic się nie zapisało." }),
    el("div", { class:"row", style:"justify-content:center" }, el("button", { class:"primary", onclick: lvEndTest, text:"Wróć do ustawień" }), el("button", { onclick(){ LV.round = 0; lvPhase("work", Date.now()); lvAudio(); lvSave(); render(); }, text:"Test jeszcze raz" }), el("button", { class:"ghost", onclick: lvClose, text:"Zamknij" }))));
  if (done) return el("div", { class:"lv done" }, el("div", { class:"lv-end" }, el("h1", { text:"Koniec stacji! 💪" }), el("p", { text:"Wpiszcie wyniki w aplikacji i wyślijcie je do trenera." }),
    el("div", { class:"row", style:"justify-content:center" }, el("button", { class:"primary", onclick(){ const wid = LV.wid; A.tab = "results"; A.res = { wid, rows:null, loading:false }; lvClose(); }, text:"Zobacz wyniki" }), el("button", { onclick(){ LV.round = 0; lvPhase("work", Date.now()); lvAudio(); lvSave(); render(); }, text:"Jeszcze raz" }), el("button", { class:"ghost", onclick: lvClose, text:"Zamknij" }))));
  // during the change everyone already sees where to go next
  const shift = brk ? 1 : 0, at = i => A.clients.filter(c => LV.g[c.id] != null && (LV.g[c.id] + LV.round + shift) % n === i);
  return el("div", { class:"lv" + (LV.test ? " test" : "") + (brk ? " brk" : "") + (paused ? " paused" : "") + (sec <= 10 ? " soon" : "") },
    LV.test ? el("div", { class:"lv-test", text:"🧪 TEST · rundy po 20 s · nic się nie zapisuje" }) : null,
    el("div", { class:"lv-top" }, el("div", { class:"lv-clock" }, el("span", { id:"lv-time", class:"lv-time", role:"timer", text:HZ.fmtClock(sec) })),
      el("div", { class:"lv-info" }, el("b", { text: paused ? "Pauza" : brk ? "Zmiana stacji!" : `Runda ${LV.round + 1} z ${n}` }), el("span", { text: brk ? `Za chwilę runda ${LV.round + 2} z ${n}` : LV.round >= n - 1 ? "Ostatnia runda" : LV.test ? "Na zajęciach: zmiana co " + LV.min + " min" : `Zmiana co ${LV.min} min` }),
        el("div", { class:"lv-ctl" }, el("button", { "aria-label":"Poprzednia runda", disabled: LV.round <= 0 || null, onclick(){ jump(-1); }, text:"‹" }),
          el("button", { class:"primary", onclick(){ lvAudio(); if (paused){ LV.end = Date.now() + LV.left; LV.left = null; } else { LV.left = lvLeft(); LV.end = null; } lvSave(); render(); }, text: paused ? "▶ Wznów" : "❚❚ Pauza" }),
          el("button", { "aria-label":"Następna runda", disabled: LV.round >= n - 1 || null, onclick(){ jump(1); }, text:"›" }),
          el("button", { onclick(){ if (paused) LV.left += 60000; else LV.end += 60000; LV.dur += 60000; lvSave(); render(); }, text:"+1 min" }),
          el("button", { "aria-pressed":String(LV.snd), "aria-label":"Dźwięk", onclick(){ LV.snd = !LV.snd; lvAudio(); lvSave(); render(); if (LV.snd) lvBeep([0]); }, text: LV.snd ? "🔔" : "🔕" }),
          document.documentElement.requestFullscreen ? el("button", { "aria-label":"Pełny ekran", onclick: full, text:"⛶" }) : null,
          el("button", { onclick(){ if (LV.left == null){ LV.left = lvLeft(); LV.end = null; } LV.edit = true; lvSave(); render(); }, text:"Zmień" }),
          el("button", { onclick(){ if (LV.test) lvEndTest(); else if (window.confirm("Zakończyć tryb zajęć?")) lvClose(); }, text: LV.test ? "Zakończ test" : "Zakończ" })))),
    el("div", { class:"lv-track" }, el("span", { id:"lv-bar", style:`width:${LV.dur ? Math.min(100, 100 - lvLeft() / LV.dur * 100) : 0}%` })),
    el("div", { class:"lv-grid", style:`--cols:${n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : n <= 8 ? 4 : n === 9 ? 3 : 4}` }, st.map((x, i) => { const ex = HZ.exById(x.exId), ppl = at(i);
      return el("section", { class:"lv-st" + (HZ.secOf(x) === "main" ? " main" : "") + (ppl.length ? "" : " empty") }, el("div", { class:"lv-sth" }, el("span", { class:"lv-no", text:lbs[x.id].split(" ").pop() }), el("div", {}, el("h2", { text:ex.name }), el("span", { text:[`${x.sets} × ${HZ.repsTxt(x)}`, x.note].filter(Boolean).join(" · ") }))),
        el("div", { class:"lv-ppl" }, ppl.length ? ppl.map(c => { const v = LV.show ? lvLoad(c, x.exId) : ""; return el("span", { class:"lv-p" }, HZ.avatar(c, "av av-sm"), el("b", { text:c.name || "?" }), v ? el("span", { class:"lv-kg", text:v }) : null); }) : el("span", { class:"lv-none", text:"wolna" }))); })));
}
function liveSetup(){
  const all = lvStations(), on = lvOn(), n = on.length, lbs = HZ.stationLabels(all), people = Object.keys(LV.g).length, w = S.workouts.find(x => x.id === LV.wid);
  const step = (label, key, by, lo, hi, txt) => el("div", { class:"lv-step" }, el("span", { text:label }), el("div", { class:"row", style:"flex-wrap:nowrap;gap:6px" }, el("button", { "aria-label":`${label}: mniej`, onclick(){ LV[key] = Math.max(lo, LV[key] - by); lvSave(); render(); }, text:"−" }), el("b", { class:"num", text:txt(LV[key]) }), el("button", { "aria-label":`${label}: więcej`, onclick(){ LV[key] = Math.min(hi, LV[key] + by); lvSave(); render(); }, text:"+" })));
  const total = n * LV.min * 60 + Math.max(0, n - 1) * LV.brk, chip = (t, act, f, lab) => el("button", { type:"button", class:"lv-chip" + (act ? " on" : ""), "aria-pressed":String(act), onclick: f }, lab || null, t);
  const back = () => { if (LV.edit){ LV.edit = false; lvSave(); render(); } else lvClose(); };
  return el("div", { class:"lv-setup stack" },
    el("div", { class:"row between", style:"flex-wrap:nowrap" }, el("button", { class:"ghost", onclick: back, text:"‹ Wróć" }), el("span", { class:"small muted", text:HZ.fmtDate(w.date, true) })),
    el("div", { class:"row", style:"gap:10px" }, el("h1", { text:"Tryb zajęć" }), el("span", { class:"chip warn", text:"beta" })),
    LV.edit ? null : el("div", { class:"card" }, el("h3", { text:"🧪 Wypróbuj przed zajęciami" }), el("p", { class:"small muted", text:`Test przejdzie wszystkie stacje w przyspieszeniu: 20 s pracy i krótka zmiana${n ? `, razem ok. ${Math.max(1, Math.round((n * 20 + Math.max(0, n - 1) * Math.min(LV.brk, 8)) / 60))} min` : ""}. Nic się nie zapisuje, klienci nic nie widzą.` }),
      el("div", { class:"row" }, el("button", { class:"lv-try", disabled: !n || !people || null, async onclick(){ lvAudio(); lvFit(); if (LV.show) await lvPlansLoad(); LV.test = true; LV.round = 0; lvPhase("work", Date.now()); lvBeep([0, .35, .7], 1100, .3); lvBeeped = null; lvSave(); render(); window.scrollTo(0, 0); }, text:"▶ Uruchom test" }),
        el("button", { class:"ghost", onclick(){ LV.snd = true; lvAudio(); lvSave(); lvBeep([0, .35, .7], 1100, .3); toast("Słychać 3 sygnały? Jeśli nie, podgłośnij urządzenie."); }, text:"🔔 Sprawdź dźwięk" }))),
    el("div", { class:"card" }, el("h3", { text:"1. Czas" }), el("div", { class:"lv-steps" }, step("Praca na stacji", "min", 1, 1, 60, v => `${v} min`), step("Przerwa na zmianę", "brk", 15, 0, 300, v => v ? HZ.fmtClock(v) : "brak")),
      n ? el("p", { class:"small muted", text:`${n} ${HZ.plural(n, "runda", "rundy", "rund")}, razem ok. ${Math.round(total / 60)} min` }) : null),
    el("div", { class:"card" }, el("h3", { text:"2. Stacje w rotacji" }), el("p", { class:"small muted", text:"Stuknij, żeby wyłączyć ćwiczenie, które robicie poza rotacją." }),
      el("div", { class:"lv-chips" }, all.map(x => chip(HZ.exById(x.exId).name, LV.st.includes(x.id), () => { LV.st = LV.st.includes(x.id) ? LV.st.filter(y => y !== x.id) : [...LV.st, x.id]; const m = lvOn().length; if (LV.round >= m) LV.round = Math.max(0, m - 1); lvDeal(); lvSave(); render(); }, el("span", { class:"muted", text:lbs[x.id].split(" ").pop() }))))),
    el("div", { class:"card" }, el("h3", { text:`3. Kto dziś jest (${people})` }),
      el("div", { class:"lv-chips" }, A.clients.map(c => chip(c.name || c.email || "Klient", LV.g[c.id] != null, () => { if (LV.g[c.id] != null) delete LV.g[c.id]; else lvAdd(c.id); lvSave(); render(); })))),
    n && people ? el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text: LV.edit ? "4. Kto jest teraz gdzie" : "4. Kto gdzie zaczyna" }), el("button", { class:"small", onclick(){ lvDeal(true); lvSave(); render(); }, text:"🎲 Wymieszaj" })),
      el("p", { class:"small muted", text:"Stuknij osobę, żeby przenieść ją na następną stację." }),
      el("div", { class:"lv-pre" }, on.map((x, i) => el("div", { class:"lv-prow" }, el("b", { text:HZ.exById(x.exId).name }), el("div", { class:"lv-chips" }, lvPeople(i).length ? lvPeople(i).map(c => chip(c.name || "?", true, () => { LV.g[c.id] = (LV.g[c.id] + 1) % n; lvSave(); render(); })) : el("span", { class:"small muted", text:"nikt" })))))) : null,
    el("label", { class:"card row rank-sw", style:"flex-wrap:nowrap;cursor:pointer" }, el("input", { id:"lv-show", type:"checkbox", checked: LV.show || null, async onchange(e){ LV.show = e.target.checked; lvSave(); if (LV.show) await lvPlansLoad(); render(); } }),
      el("span", { class:"stack", style:"gap:1px" }, el("b", { text:"Pokaż ciężary przy imionach" }), el("span", { class:"small muted", text:"Podpowiedź na dziś. Na dużym ekranie zobaczy ją cała grupa." }))),
    el("div", { class:"row save-bar lv-go" }, el("button", { class:"primary big", disabled: !n || !people || null, async onclick(){ lvAudio(); lvFit(); if (LV.show) await lvPlansLoad();
        if (LV.edit){ LV.edit = false; LV.end = Date.now() + LV.left; LV.left = null; } else { LV.round = 0; lvPhase("work", Date.now()); lvBeep([0, .35, .7], 1100, .3); }
        lvBeeped = null; lvSave(); render(); window.scrollTo(0, 0); }, text: LV.edit ? "▶ Wznów zajęcia" : "▶ Start" })));
}

/* ---------- boot ---------- */
if (!HZ.ready){ render(); return; }
render();
HZ.api.onAuth(session => {
  const was = A.session && A.session.user.id;
  A.session = session;
  if (!session){ A.checked = false; A.profile = null; render(); return; }
  if (was !== session.user.id){ A.checked = false; render(); setTimeout(loadAll, 0); }
});
})();
