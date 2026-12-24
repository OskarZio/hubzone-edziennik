/* Hubzone Weightlifting e-Dziennik — wspólny kod (klient + trener) */
(function(){
"use strict";
const HZ = window.HZ = {};

/* ---------- security: refuse to run inside someone else's frame (clickjacking) ---------- */
if (window.top !== window.self){
  document.documentElement.style.display = "none";
  try { window.top.location = window.self.location.href; } catch(e){}
  throw new Error("framed");
}

/* ---------- privacy (RODO) ---------- */
HZ.POLICY_VERSION = "2026-10-20";
HZ.MIN_PASSWORD = 8;
HZ.legal = window.HZ_LEGAL || {};

/* ---------- Firebase ---------- */
const cfg = window.HZ_FIREBASE || {};
HZ.configured = !!(cfg.apiKey && cfg.projectId && !/TWOJ/.test(cfg.apiKey + cfg.projectId));
let db = null, auth = null;
if (HZ.configured && window.firebase){
  firebase.initializeApp(cfg);
  auth = firebase.auth(); db = firebase.firestore();
  db.settings({ ignoreUndefinedProperties:true });
  auth.languageCode = "pl";
  auth.getRedirectResult().catch(e => { HZ.redirectError = e; setTimeout(() => { const m = authMsg(e); if (m) HZ.toast(m); }, 600); });   // Google fallback (redirect) errors
}
/* Google sign-in: not inside the Android app's WebView (Google blocks it there) */
HZ.googleOk = () => !!auth && !/HubzoneApp|; wv\)/.test(navigator.userAgent || "");
const googleProvider = () => { const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt:"select_account" }); return p; };
const googleErr = e => { if (e && e.code === "auth/operation-not-allowed") e.code = "hz/google-off"; return e; };
HZ.ready = !!db;
const wrap = async fn => { try { return { data: await fn(), error:null }; } catch(e){ console.error(e); return { data:null, error:e }; } };
const list = s => s.docs.map(d => ({ id:d.id, ...d.data() }));
const asProfile = (id, d) => d ? { id, name:d.name || "", email:d.email || "", is_admin:d.isAdmin === true, manual:d.manual === true, guest:d.guest === true, advanced:d.advanced === true, progression: ["fast","slow"].includes(d.progression) ? d.progression : "std", task:(d.task || "").slice(0, 300), bodyweight: Number(d.bodyweight) > 0 ? Number(d.bodyweight) : null, birthYear: Number(d.birthYear) > 1900 ? Number(d.birthYear) : null, sex: d.sex === "K" || d.sex === "M" ? d.sex : null, created_at:d.createdAt || null, consent: d.consent || null, photo: typeof d.photo === "string" && d.photo.startsWith("data:image/jpeg;base64,") ? d.photo : null, goals: Array.isArray(d.goals) ? d.goals : [] } : null;
HZ.consentOk = p => !!(p && p.consent && p.consent.policy === HZ.POLICY_VERSION && p.consent.age16 === true);
HZ.makeConsent = (prev, patch) => ({ policy:HZ.POLICY_VERSION, at:new Date().toISOString(), age16:!!(prev && prev.age16), ranking:!!(prev && prev.ranking), health:!!(prev && prev.health), ...patch });
const delWhere = async (field, val) => { const s = await db.collection("logs").where(field, "==", val).get(); for (const d of s.docs) await d.ref.delete(); return s.size; };
HZ.api = {
  /* auth */
  onAuth(cb){ auth.onAuthStateChanged(u => { HZ.authKnown = true; cb(u ? { user:{ id:u.uid, email:u.email || "", guest:!!u.isAnonymous } } : null); }); },
  signOut: () => auth.signOut(),
  googleSignIn: async () => { const p = googleProvider();
    try { await auth.signInWithPopup(p); }
    catch(e){ if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(e.code)) return auth.signInWithRedirect(p); throw googleErr(e); } },
  googleName: () => ((auth && auth.currentUser && auth.currentUser.displayName) || "").trim().split(/\s+/)[0].slice(0, 60),
  /* guest → account with Google (same uid, results stay) */
  linkGoogle: uid => wrap(async () => {
    const u = auth.currentUser; if (!u || u.uid !== uid || !u.isAnonymous) throw { code:"auth/no-current-user" };
    let r; try { r = await u.linkWithPopup(googleProvider()); } catch(e){ throw googleErr(e); }
    await r.user.getIdToken(true);
    const email = r.user.email || ((r.user.providerData || []).find(x => x.providerId === "google.com") || {}).email || "";
    await db.doc("users/" + uid).update({ email, guest:false, convertedAt:new Date().toISOString() });
    return email;
  }),
  /* profiles */
  profile: uid => wrap(async () => { const s = await db.doc("users/" + uid).get(); return s.exists ? asProfile(uid, s.data()) : null; }),
  createProfile: (uid, { name, email, joinCode, consent, guest }) => wrap(() => db.doc("users/" + uid).set({ name, email, isAdmin:false, joinCode, createdAt:new Date().toISOString(), consent, ...(guest ? { guest:true } : {}) })),
  /* guest: quick entry without e-mail (Firebase anonymous sign-in); same uid is kept when the guest later creates an account */
  startGuest: ({ name, joinCode, ranking }) => {
    HZ.registering = (async () => {
      const cred = await auth.signInAnonymously();
      const consent = HZ.makeConsent(null, { age16:true, ranking:!!ranking, health:false });
      const r = await HZ.api.createProfile(cred.user.uid, { name, email:"", joinCode, consent, guest:true });
      if (r.error){ await cred.user.delete().catch(() => auth.signOut());
        const e = new Error("profile"); e.code = r.error.code === "permission-denied" ? "hz/join-code" : r.error.code; throw e; }
    })();
    return HZ.registering.finally(() => { HZ.registering = null; });
  },
  convertGuest: (uid, email, password) => wrap(async () => {
    const u = auth.currentUser; if (!u || u.uid !== uid || !u.isAnonymous) throw { code:"auth/no-current-user" };
    await u.linkWithCredential(firebase.auth.EmailAuthProvider.credential(email, password));
    await u.getIdToken(true);   // new token carries the e-mail, required by the database rules
    await db.doc("users/" + uid).update({ email, guest:false, convertedAt:new Date().toISOString() });
    u.sendEmailVerification().catch(() => {});
  }),
  /* RODO: access / portability (art. 15, 20) and erasure (art. 17) */
  exportMyData: uid => wrap(async () => {
    const [p, l, r] = await Promise.all([db.doc("users/" + uid).get(), db.collection("logs").where("user_id", "==", uid).get(), db.doc("ranking/" + uid).get()]);
    const profile = p.exists ? { ...p.data() } : null; if (profile) delete profile.joinCode;
    const fb = await db.collection("feedback").where("user_id", "==", uid).get().catch(() => ({ docs:[] })), rec = await db.doc("records/" + uid).get().catch(() => null);
    return { exportedAt:new Date().toISOString(), app:"Hubzone Weightlifting e-Dziennik", account:{ uid, email: auth.currentUser && auth.currentUser.email },
      profile, trainingLogs:list(l), ranking: r.exists ? r.data() : null, trainerComments:list(fb), records: rec && rec.exists ? rec.data().list || [] : [] };
  }),
  deleteMyAccount: (uid, password) => wrap(async () => {
    const u = auth.currentUser; if (!u || u.uid !== uid) throw { code:"auth/no-current-user" };
    if (!u.isAnonymous) await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, password));
    await delWhere("user_id", uid);
    for (const c of ["drafts", "ideas", "feedback"]) for (const d of (await db.collection(c).where("user_id", "==", uid).get().catch(() => ({ docs:[] }))).docs) await d.ref.delete().catch(() => {});
    await db.doc("records/" + uid).delete().catch(() => {});
    await db.doc("ranking/" + uid).delete().catch(() => {});
    await db.doc("users/" + uid).delete();
    await u.delete().catch(e => { if (!u.isAnonymous) throw e; return auth.signOut(); });
  }),
  deleteClientData: uid => wrap(async () => { const n = await delWhere("user_id", uid);
    await db.doc("plans/" + uid).delete().catch(() => {});
    await db.doc("records/" + uid).delete().catch(() => {});
    for (const c of ["drafts", "approvals", "technique", "ideas", "feedback"]) for (const d of (await db.collection(c).where("user_id", "==", uid).get().catch(() => ({ docs:[] }))).docs) await d.ref.delete().catch(() => {}); await db.doc("ranking/" + uid).delete().catch(() => {}); await db.doc("users/" + uid).delete(); return n; }),
  /* trainer: move everything from an old account to a new one (results, comments, approvals, plan, records, attendance, sign-ups, monthly winners), then remove the old profile */
  mergeAccounts: (from, to, step = () => {}) => wrap(async () => {
    const LOG_KEYS = ["user_id", "workout_id", "date", "own", "title", "fatigue", "note", "entries", "saved_at", "pain"], idMap = {}, out = { logs:0, skipped:0 };
    const mine = new Set((await db.collection("logs").where("user_id", "==", to).get()).docs.map(d => d.id));
    const old = (await db.collection("logs").where("user_id", "==", from).get()).docs;
    step(`Wyniki: 0/${old.length}`);
    for (const [i, d] of old.entries()){ const v = d.data(), row = Object.fromEntries(LOG_KEYS.filter(k => k in v).map(k => [k, v[k]])); row.user_id = to;
      const nid = v.workout_id && !v.own ? to + "_" + v.workout_id : null;
      if (nid && mine.has(nid)){ out.skipped++; idMap[d.id] = nid; continue; }   // the new account already has this training – keep the newer entry
      const ref = nid ? db.doc("logs/" + nid) : db.collection("logs").doc(); await ref.set(row); idMap[d.id] = ref.id; out.logs++; step(`Wyniki: ${i + 1}/${old.length}`); }
    for (const c of ["approvals", "technique", "feedback"]) for (const d of (await db.collection(c).where("user_id", "==", from).get().catch(() => ({ docs:[] }))).docs){
      const nid = idMap[d.id] || d.id; if (nid !== d.id) await db.doc(c + "/" + nid).set({ ...d.data(), user_id:to }, { merge:true }).catch(() => {}); }
    step("Plan, rekordy, obecność…");
    const pl = await db.doc("plans/" + from).get().catch(() => null), plTo = await db.doc("plans/" + to).get().catch(() => null);
    if (pl && pl.exists) await db.doc("plans/" + to).set({ ...pl.data(), ...(plTo && plTo.exists ? plTo.data() : {}) }).catch(() => {});
    const rc = await db.doc("records/" + from).get().catch(() => null), rcTo = await db.doc("records/" + to).get().catch(() => null);
    if (rc && rc.exists) await db.doc("records/" + to).set({ list:[...((rcTo && rcTo.exists && rcTo.data().list) || []), ...(rc.data().list || [])].slice(0, 50) }).catch(() => {});
    for (const d of (await db.collection("attendance").get().catch(() => ({ docs:[] }))).docs){ const a = d.data().absent || []; if (a.includes(from)) await d.ref.update({ absent:[...new Set(a.map(x => x === from ? to : x))] }).catch(() => {}); }
    for (const d of (await db.collection("signups").get().catch(() => ({ docs:[] }))).docs){ const v = d.data(), u = v.uids || []; if (!u.includes(from)) continue;
      const names = { ...(v.names || {}) }; if (names[from] && !names[to]) names[to] = names[from]; delete names[from];
      await d.ref.set({ ...v, uids:[...new Set(u.map(x => x === from ? to : x))], names }).catch(() => {}); }
    for (const d of (await db.collection("champions").get().catch(() => ({ docs:[] }))).docs){ const v = d.data(); let ch = false;
      const w = Object.fromEntries(Object.entries(v.w || {}).map(([k, arr]) => [k, (arr || []).map(x => x && x.id === from ? (ch = true, { ...x, id:to }) : x)]));
      if (ch) await d.ref.set({ ...v, w }).catch(() => {}); }
    step("Profil…");
    const pf = (await db.doc("users/" + from).get()).data() || {}, pt = (await db.doc("users/" + to).get()).data() || {}, patch = {};
    for (const k of ["bodyweight", "sex", "birthYear", "photo", "goals"]) if (pf[k] != null && pt[k] == null) patch[k] = pf[k];
    if (Object.keys(patch).length) await db.doc("users/" + to).update(patch).catch(() => {});
    step("Usuwanie starego konta…");
    for (const d of old) await d.ref.delete().catch(() => {});
    await db.doc("plans/" + from).delete().catch(() => {}); await db.doc("records/" + from).delete().catch(() => {});
    for (const c of ["drafts", "approvals", "technique", "ideas", "feedback"]) for (const d of (await db.collection(c).where("user_id", "==", from).get().catch(() => ({ docs:[] }))).docs) await d.ref.delete().catch(() => {});
    await db.doc("ranking/" + from).delete().catch(() => {}); await db.doc("users/" + from).delete();
    return out; }),
  /* trainer's comment to a result (one per training log) */
  feedbackOf: uid => wrap(async () => list(await db.collection("feedback").where("user_id", "==", uid).get())),
  allFeedback: () => wrap(async () => list(await db.collection("feedback").get())),
  setFeedback: (logId, uid, wid, text) => wrap(() => text ? db.doc("feedback/" + logId).set({ user_id:uid, workout_id:wid || null, text:text.slice(0, 500), at:new Date().toISOString() }) : db.doc("feedback/" + logId).delete()),
  /* goals (client or trainer), records written by the trainer */
  setGoals: (uid, goals) => wrap(() => db.doc("users/" + uid).update({ goals })),
  recordsOf: uid => wrap(async () => { const s = await db.doc("records/" + uid).get(); return s.exists ? (s.data().list || []) : []; }),
  setRecords: (uid, list) => wrap(() => db.doc("records/" + uid).set({ list })),
  /* sign-ups for a class with a seat limit */
  signups: wid => wrap(async () => { const s = await db.doc("signups/" + wid).get(); return s.exists ? { uids:s.data().uids || [], names:s.data().names || {} } : { uids:[], names:{} }; }),
  allSignups: () => wrap(async () => Object.fromEntries((await db.collection("signups").get()).docs.map(d => [d.id, { uids:d.data().uids || [], names:d.data().names || {} }]))),
  setSignup: (wid, uid, name, on) => wrap(async () => { const ref = db.doc("signups/" + wid), s = await ref.get(), cur = s.exists ? s.data() : { uids:[], names:{} };
    const uids = (cur.uids || []).filter(x => x !== uid), names = { ...(cur.names || {}) }; delete names[uid];
    if (on){ uids.push(uid); names[uid] = (name || "").slice(0, 60); }
    await ref.set({ uids, names }); return { uids, names }; }),
  /* trainer: workout templates, club settings in the library doc, full backup */
  templates: () => wrap(async () => { const s = await db.doc("settings/templates").get(); return s.exists ? (s.data().list || []) : []; }),
  saveTemplates: list => wrap(() => db.doc("settings/templates").set({ list })),
  setLibraryField: obj => wrap(() => db.doc("config/library").set(obj, { merge:true })),
  backup: () => wrap(async () => { const out = { exportedAt:new Date().toISOString(), app:"Hubzone Weightlifting e-Dziennik" };
    for (const c of ["users", "logs", "workouts", "config", "ranking", "plans", "attendance", "approvals", "technique", "feedback", "records", "signups", "drafts", "ideas", "settings"])
      out[c] = list(await db.collection(c).get().catch(() => ({ docs:[] })));
    if (out.settings) out.settings = out.settings.map(d => d.id === "club" ? { id:d.id, note:"kod klubu pominięty" } : d);
    return out; }),
  /* winners of past months (frozen by the trainer panel, kept forever) */
  champions: () => wrap(async () => list(await db.collection("champions").get()).sort((a, b) => (a.id || "").localeCompare(b.id || ""))),
  saveChampions: (k, data) => wrap(() => db.doc("champions/" + k).set(data)),
  setPhoto: (uid, photo) => wrap(() => db.doc("users/" + uid).update({ photo: photo || null })),
  updateName: (uid, name) => wrap(() => db.doc("users/" + uid).update({ name })),
  updateProfile: (uid, patch) => wrap(() => db.doc("users/" + uid).update(patch)),
  users: () => wrap(async () => (await db.collection("users").get()).docs.map(d => asProfile(d.id, d.data()))),
  /* logs */
  logsOf: uid => wrap(async () => list(await db.collection("logs").where("user_id", "==", uid).get())),
  logsForWorkout: wid => wrap(async () => list(await db.collection("logs").where("workout_id", "==", wid).get())),
  allLogs: () => wrap(async () => list(await db.collection("logs").get())),
  saveWorkoutLog: row => wrap(async () => { const id = row.user_id + "_" + row.workout_id; await db.doc("logs/" + id).set(row); return { id, ...row }; }),
  addOwnLog: row => wrap(async () => { const full = { ...row, saved_at:new Date().toISOString() }; const ref = await db.collection("logs").add(full); return { id:ref.id, ...full }; }),
  /* trainer data */
  saveLibrary: lib => wrap(() => db.doc("config/library").set(lib, { merge:true })),
  setOwnEnabled: on => wrap(() => db.doc("config/library").set({ ownEnabled:!!on }, { merge:true })),
  setGuestLimit: n => wrap(() => db.doc("config/library").set({ guestLimit:Math.max(0, Math.min(20, Math.round(n) || 0)) }, { merge:true })),
  setRankingEnabled: on => wrap(() => db.doc("config/library").set({ rankingEnabled:!!on }, { merge:true })),
  ranking: () => wrap(async () => list(await db.collection("ranking").get())),
  myRanking: uid => wrap(async () => { const s = await db.doc("ranking/" + uid).get(); return s.exists ? s.data() : null; }),
  // old database rules don't know "top" (best results for the profile) yet: save without it instead of failing the whole row
  saveRanking: (uid, row) => wrap(async () => { try { await db.doc("ranking/" + uid).set(row); }
    catch(e){ if (e && e.code === "permission-denied" && row && (row.top || (row.m && row.m.pos != null))){ const { top, ...rest } = row; if (rest.m){ const { att, pos, ...mm } = rest.m; rest.m = mm; } await db.doc("ranking/" + uid).set(rest); HZ.rulesOld = true; } else throw e; } }),
  deleteRanking: uid => wrap(() => db.doc("ranking/" + uid).delete()),
  /* clients without an account (no phone): created and filled in by the trainer */
  addManualClient: (name, consent) => wrap(async () => { const id = "m_" + HZ.uuid().replace(/-/g, "").slice(0, 20);
    const doc = { name, email:"", isAdmin:false, manual:true, createdAt:new Date().toISOString(), consent };
    await db.doc("users/" + id).set(doc); return asProfile(id, doc); }),
  renameManualClient: (id, name) => wrap(() => db.doc("users/" + id).update({ name })),
  deleteManualClient: id => wrap(async () => { await delWhere("user_id", id); await db.doc("ranking/" + id).delete().catch(() => {}); await db.doc("users/" + id).delete(); }),
  setFeatures: patch => wrap(() => db.doc("config/library").set({ features:patch }, { merge:true })),
  setAdvanced: (uid, on) => wrap(() => db.doc("users/" + uid).update({ advanced:!!on })),
  updateClient: (uid, patch) => wrap(() => db.doc("users/" + uid).update(patch)),
  setWorkoutOpen: (id, open) => wrap(() => db.doc("workouts/" + id).update(open ? { open:true, openedAt:new Date().toISOString() } : { open:false, closedAt:new Date().toISOString() })),
  /* records approved / rejected by the trainer (client can read own) */
  approvalsOf: uid => wrap(async () => list(await db.collection("approvals").where("user_id", "==", uid).get())),
  allApprovals: () => wrap(async () => list(await db.collection("approvals").get())),
  setApproval: (logId, userId, stationId, val) => wrap(() => db.doc("approvals/" + logId).set({ user_id:userId, items:{ [stationId]:val }, at:new Date().toISOString() }, { merge:true })),
  /* technique notes: trainer only */
  techniqueFor: wid => wrap(async () => list(await db.collection("technique").where("workout_id", "==", wid).get())),
  techniqueOf: uid => wrap(async () => list(await db.collection("technique").where("user_id", "==", uid).get())),
  setTechnique: (logId, userId, wid, stationId, val) => wrap(() => db.doc("technique/" + logId).set({ user_id:userId, workout_id:wid, items:{ [stationId]:val } }, { merge:true })),
  /* unsent drafts, so the trainer sees results even if someone forgot to send */
  saveDraft: row => wrap(() => db.doc("drafts/" + row.user_id + "_" + row.workout_id).set(row)),
  deleteDraft: (uid, wid) => wrap(() => db.doc("drafts/" + uid + "_" + wid).delete()),
  draftsForWorkout: wid => wrap(async () => list(await db.collection("drafts").where("workout_id", "==", wid).get())),
  /* attendance: clients marked absent for a training (trainer only) */
  getAbsent: wid => wrap(async () => { const d = await db.doc("attendance/" + wid).get(); return d.exists ? (d.data().absent || []) : []; }),
  sendIdea: (uid, name, text) => wrap(() => db.collection("ideas").add({ user_id:uid, name:(name || "").slice(0, 60), text, at:new Date().toISOString() })),
  ideas: () => wrap(async () => list(await db.collection("ideas").get()).sort((a, b) => (b.at || "").localeCompare(a.at || ""))),
  deleteIdea: id => wrap(() => db.doc("ideas/" + id).delete()),
  setAbsent: (wid, absent) => wrap(() => db.doc("attendance/" + wid).set({ absent, at:new Date().toISOString() })),
  saveGroups: groups => wrap(() => db.doc("config/library").set({ groups }, { merge:true })),
  /* trainer's plan for the next training: weight and reps per exercise */
  planOf: uid => wrap(async () => { const d = await db.doc("plans/" + uid).get(); return d.exists ? (d.data().items || {}) : {}; }),
  setPlan: (uid, exId, val) => wrap(() => db.doc("plans/" + uid).set({ user_id:uid, items:{ [exId]:val } }, { merge:true })),
  getClub: () => wrap(async () => { const s = await db.doc("settings/club").get(); return s.exists ? (s.data().joinCode || null) : null; }),
  setClub: code => wrap(() => db.doc("settings/club").set({ joinCode:code })),
  saveWorkout: row => wrap(async () => { const { id, ...body } = row; await db.doc("workouts/" + id).set(body); return row; }),
  deleteWorkout: id => wrap(() => db.doc("workouts/" + id).delete())
};

/* ---------- theme (per device): light / dark / auto + accent colour ---------- */
HZ.ACCENTS = {
  orange:{ name:"Pomarańczowy", light:["#D9480F","#FBE3D6","#FFFFFF"], dark:["#FF7A45","#3A2016","#1A0D06"] },
  red:   { name:"Czerwony",     light:["#C92A3A","#F9DDE0","#FFFFFF"], dark:["#FF6B7A","#3A1A1F","#1A0608"] },
  blue:  { name:"Niebieski",    light:["#1C64C8","#DCE9FB","#FFFFFF"], dark:["#5CA3FF","#16263F","#06101E"] },
  teal:  { name:"Turkusowy",    light:["#0B7F7A","#D3F0EE","#FFFFFF"], dark:["#3CCFC6","#123130","#04191A"] },
  green: { name:"Zielony",      light:["#2F8A2F","#DDF2DB","#FFFFFF"], dark:["#6ACB5F","#1A3319","#081A07"] },
  purple:{ name:"Fioletowy",    light:["#7340C9","#ECE2FA","#FFFFFF"], dark:["#B08CFF","#2A1F40","#120A22"] },
  pink:  { name:"Różowy",       light:["#C2256F","#F9DDEA","#FFFFFF"], dark:["#FF6FAE","#3A1828","#1E0812"] },
  gold:  { name:"Złoty",        light:["#A86A00","#F7EAD0","#FFFFFF"], dark:["#F2B33D","#3A2B10","#1C1302"] }
};
HZ.getTheme = () => { let t = null; try { t = JSON.parse(localStorage.getItem("hz-theme")); } catch(e){} return { mode:(t && t.mode) || "auto", accent:(t && HZ.ACCENTS[t.accent] ? t.accent : "orange") }; };
HZ.applyTheme = () => {
  const t = HZ.getTheme(), root = document.documentElement;
  if (t.mode === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t.mode);
  const dark = t.mode === "dark" || (t.mode === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  const [acc, soft, ink] = HZ.ACCENTS[t.accent][dark ? "dark" : "light"];
  root.style.setProperty("--accent", acc); root.style.setProperty("--accent-soft", soft); root.style.setProperty("--accent-ink", ink);
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", dark ? "#0F1418" : "#14202A");
};
HZ.setTheme = patch => { const t = { ...HZ.getTheme(), ...patch }; try { localStorage.setItem("hz-theme", JSON.stringify(t)); } catch(e){} HZ.applyTheme(); };
try { HZ.applyTheme(); if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", HZ.applyTheme); } catch(e){}

/* ---------- automatic update: when a newer version is published, every open app reloads itself ---------- */
HZ.APP_V = "202612241715";
HZ.checkUpdate = async () => { try {
  const r = await fetch("version.json?t=" + Date.now(), { cache:"no-store" }); if (!r.ok) return;
  const { v } = await r.json(); if (!v || v === HZ.APP_V) return;
  const k = "hz-upd-" + v; if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1");   // reload once per new version
  if (navigator.serviceWorker && navigator.serviceWorker.getRegistration){ const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update().catch(() => {}); }
  location.reload();
} catch(e){} };
if (location.protocol !== "file:"){ setTimeout(HZ.checkUpdate, 1500); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") HZ.checkUpdate(); }); setInterval(HZ.checkUpdate, 10 * 60 * 1000); }
/* ---------- install as an app (Android: install button, iPhone: Share → Add to Home Screen) ---------- */
HZ.install = { prompt:null, listeners:[] };
try { if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {}); } catch(e){}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); HZ.install.prompt = e; HZ.install.listeners.forEach(f => f()); });
window.addEventListener("appinstalled", () => { HZ.install.prompt = null; HZ.install.done = true; HZ.install.listeners.forEach(f => f()); });
HZ.APK_URL = "https://github.com/OskarZio/hubzone-edziennik/releases/download/android/hubzone.apk";
HZ.isStandalone = () => { try { return /HubzoneApp/.test(navigator.userAgent) || matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch(e){ return false; } };
HZ.platform = () => { const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  return /Android/.test(ua) ? "android" : "desktop"; };
HZ.installCard = (rerender, { compact = false, title = "Aplikacja na telefonie", onClose = null } = {}) => {
  if (HZ.isStandalone() || HZ.install.done) return null;
  if (rerender && !HZ.install.hooked){ HZ.install.hooked = true; HZ.install.listeners.push(rerender); }
  const pf = HZ.platform(), pr = HZ.install.prompt;
  const steps = pf === "ios"
    ? el("ol", { class:"small", style:"margin:0;padding-left:1.2em;display:grid;gap:4px" },
        el("li", {}, "Stuknij ", el("b", { text:"Udostępnij" }), " (kwadrat ze strzałką ⬆︎) na dole Safari."),
        el("li", {}, "Przewiń i wybierz ", el("b", { text:"„Do ekranu początkowego”" }), "."),
        el("li", {}, "Stuknij ", el("b", { text:"„Dodaj”" }), " – ikona Hubzone pojawi się na pulpicie."))
    : pf === "android"
      ? el("p", { class:"small", style:"margin:0" }, "Otwórz menu przeglądarki ", el("b", { text:"⋮" }), " i wybierz ", el("b", { text:"„Zainstaluj aplikację”" }), " albo ", el("b", { text:"„Dodaj do ekranu głównego”" }), ".")
      : el("p", { class:"small", style:"margin:0", text:"Na telefonie otwórz tę stronę i dodaj ją do ekranu głównego. Na komputerze w Chrome lub Edge kliknij ikonę instalacji w pasku adresu." });
  return el("div", { class:"card install" + (compact ? " compact" : "") },
    el("div", { class:"row between", style:"flex-wrap:nowrap;align-items:flex-start" },
      el("div", { class:"row", style:"flex-wrap:nowrap;gap:10px" }, el("img", { src:"assets/icons/icon-192.png", alt:"", width:"40", height:"40", style:"border-radius:10px;flex:none" }),
        el("div", { class:"stack", style:"gap:2px" }, el("b", { text:title }), el("span", { class:"small muted", text:"Ikona na pulpicie, pełny ekran, szybkie wejście na treningu." }))),
      onClose ? el("button", { class:"ghost", "aria-label":"Zamknij", onclick: onClose, text:"✕" }) : null),
    pf === "android" ? el("a", { class:"btn" + (pr ? "" : " primary"), href:HZ.APK_URL, rel:"noopener", text:"⬇️ Pobierz plik APK (Android)" }) : null,
    pf === "android" ? el("span", { class:"small muted", text:"Po pobraniu otwórz plik i zezwól na instalację z tej przeglądarki. Możesz też dodać stronę do ekranu głównego:" }) : null,
    pr ? el("button", { class:"primary", async onclick(){ pr.prompt(); try { const r = await pr.userChoice; if (r && r.outcome === "accepted") HZ.toast("Instaluję aplikację…"); } catch(e){} HZ.install.prompt = null; if (rerender) rerender(); }, text:"📲 Pobierz aplikację" })
      : steps,
    pf === "ios" ? el("span", { class:"small muted", text:"Na iPhonie działa w Safari (oraz w Chrome od iOS 16.4)." }) : null);
};

/* ---------- DOM helpers ---------- */
const SVGNS = "http://www.w3.org/2000/svg";
function el(tag, props, ...kids){
  const e = document.createElement(tag); let val;
  if (props) for (const [k,v] of Object.entries(props)){
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "value") val = v;
    else if (k === "style") e.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)){ if (c == null || c === false) continue; e.append(c instanceof Node ? c : document.createTextNode(String(c))); }
  if (val !== undefined) e.value = val;
  return e;
}
function sv(tag, attrs, ...kids){ const e = document.createElementNS(SVGNS, tag); for (const [k,v] of Object.entries(attrs||{})) if (v != null) e.setAttribute(k, v); for (const c of kids.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c))); return e; }
HZ.el = el; HZ.sv = sv;
HZ.uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c === "x" ? r : (r&3|8)).toString(16); }));
HZ.clone = o => JSON.parse(JSON.stringify(o));
HZ.todayISO = () => new Date().toLocaleDateString("sv-SE");
HZ.parseNum = v => { if (v === "" || v == null) return null; const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
HZ.fmtKg = n => n == null ? "–" : Number(n).toLocaleString("pl-PL", { maximumFractionDigits:2 });
const DAYS = ["nd","pn","wt","śr","cz","pt","sb"];
HZ.fmtDate = (iso, long) => { if (!iso) return ""; const [y,m,d] = iso.split("-").map(Number); const dt = new Date(y, m-1, d);
  return long ? dt.toLocaleDateString("pl-PL", { weekday:"long", day:"numeric", month:"long" }) : `${DAYS[dt.getDay()]} ${String(d).padStart(2,"0")}.${String(m).padStart(2,"0")}`; };
HZ.LS = { get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } }, set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };
let toastTimer;
HZ.buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch(e){} };
HZ.toast = msg => { document.querySelectorAll(".toast").forEach(t => t.remove()); const t = el("div", { class:"toast", role:"status", text:msg }); document.body.append(t); HZ.buzz(12); clearTimeout(toastTimer); setTimeout(() => t.classList.add("out"), Math.max(1200, 2300 + String(msg).length * 30)); toastTimer = setTimeout(() => t.remove(), 2800); };
/* workout sections: main lifts first, then accessory stations */
HZ.SECTIONS = [
  { key:"main", title:"Trening główny", sub:"boje", item:"Bój", add:"+ Dodaj bój" },
  { key:"acc", title:"Akcesoria", sub:"stacje", item:"Stacja", add:"+ Dodaj stację" }
];
HZ.secOf = st => st.section === "main" ? "main" : "acc";
HZ.targetRir = (w, st) => { const v = st && st.rir != null && st.rir !== "" ? st.rir : (w && w.rir != null && w.rir !== "" ? w.rir : null); return v == null ? null : Number(v); };
HZ.orderStations = stations => [...stations.filter(s => HZ.secOf(s) === "main"), ...stations.filter(s => HZ.secOf(s) !== "main")];
/* labels: main lifts "Bój 1…"; accessories get letters, supersets share a letter: A1, A2, then B, C1, C2… */
HZ.stationLabels = stations => {
  const out = {}; let n = 0;
  stations.filter(s => HZ.secOf(s) === "main").forEach(s => { out[s.id] = "Bój " + (++n); });
  const acc = stations.filter(s => HZ.secOf(s) !== "main"); const groups = [];
  acc.forEach((s, i) => { if (i > 0 && s.superset) groups[groups.length - 1].push(s); else groups.push([s]); });
  groups.forEach((g, gi) => { const L = String.fromCharCode(65 + (gi % 26));
    g.forEach((s, k) => { out[s.id] = g.length > 1 ? L + (k + 1) : L; }); });
  return out;
};
HZ.supersetInfo = stations => { const lb = HZ.stationLabels(stations), out = {};
  for (const s of stations){ const l = lb[s.id]; if (/^[A-Z]\d$/.test(l)) out[s.id] = stations.filter(x => lb[x.id] && lb[x.id][0] === l[0] && /^[A-Z]\d$/.test(lb[x.id]) && x.id !== s.id).map(x => lb[x.id]); }
  return out; };
HZ.TYPE_LABEL = { kg:"ciężar (kg)", band:"guma (asysta)", bw:"masa ciała" };
HZ.plural = (n, one, few, many) => n === 1 ? one : (n%10 >= 2 && n%10 <= 4 && (n%100 < 10 || n%100 >= 20)) ? few : many;

/* re-render keeping scroll and the field the user just tapped */
let swapKey;
HZ.swap = (app, nodes, key) => {
  if (key !== undefined){ if (swapKey !== undefined && key !== swapKey){ app.classList.remove("vt"); void app.offsetWidth; app.classList.add("vt"); } swapKey = key; }   // section changed → short rise-in
  const y = window.scrollY, a = document.activeElement, id = a && a.id, sel = a && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null;
  app.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); window.scrollTo(0, y);
  if (id){ const n = document.getElementById(id); if (n && n !== a){ n.focus({ preventScroll:true }); if (sel && typeof n.setSelectionRange === "function") try { n.setSelectionRange(sel[0], sel[1]); } catch(e){} } }
};
/* appearance card: theme + accent */
HZ.themeCard = rerender => {
  const t = HZ.getTheme();
  return el("div", { class:"card" }, el("h3", { text:"Wygląd" }),
    el("div", { class:"stack", style:"gap:6px" }, el("span", { class:"eyebrow", text:"Motyw" }),
      el("div", { class:"modes", role:"group", "aria-label":"Motyw" },
        [["auto","Jak w telefonie"],["light","Jasny"],["dark","Ciemny"]].map(([k, label]) => el("button", { type:"button", "aria-pressed":String(t.mode === k), onclick(){ HZ.setTheme({ mode:k }); rerender(); }, text:label })))),
    el("div", { class:"stack", style:"gap:6px" }, el("span", { class:"eyebrow", text:"Kolor akcentu" }),
      el("div", { class:"swatches", role:"group", "aria-label":"Kolor akcentu" },
        Object.entries(HZ.ACCENTS).map(([k, a]) => el("button", { type:"button", title:a.name, "aria-label":a.name, "aria-pressed":String(t.accent === k),
          style:`background:${a.light[0]}`, onclick(){ HZ.setTheme({ accent:k }); rerender(); } }))),
      el("span", { class:"small muted", text:`Wybrany: ${HZ.ACCENTS[t.accent].name}. Ustawienie zapisuje się na tym urządzeniu.` })));
};
HZ.brand = (sub) => el("div", { class:"brand" }, el("img", { class:"mark logo", src:"assets/icons/icon-192.png", alt:"", width:"44", height:"44" }),
  el("span", { class:"bt" }, el("b", { text:"Hubzone Weightlifting" }), el("span", { text: sub || "e-Dziennik" })));

/* ---------- shared state ---------- */
const S = HZ.S = { config:{ exercises:[], bands:[] }, workouts:[] };
HZ.exById = id => S.config.exercises.find(e => e.id === id);
HZ.bandIdx = id => S.config.bands.findIndex(b => b.id === id);
/* band assistance: a single value (15) or a range (3–5 kg) */
HZ.parseKgRange = t => { const m = String(t || "").replace(/,/g, ".").match(/^\s*(\d+(?:\.\d+)?)\s*(?:[-–—]\s*(\d+(?:\.\d+)?))?\s*(?:kg)?\s*$/i);
  if (!m) return null; const a = Number(m[1]), b = m[2] != null ? Number(m[2]) : a; return a > 0 ? [Math.min(a, b), Math.max(a, b)] : null; };
HZ.bandKgText = b => !b || !b.kg ? "" : b.kgMax ? `${HZ.fmtKg(b.kg)}–${HZ.fmtKg(b.kgMax)}` : HZ.fmtKg(b.kg);
HZ.bandKgMid = b => !b || !b.kg ? 0 : b.kgMax ? (Number(b.kg) + Number(b.kgMax)) / 2 : Number(b.kg);
HZ.bandFull = id => { const b = S.config.bands.find(b => b.id === id); return b ? b.name + (b.kg ? ` (~${HZ.bandKgText(b)} kg)` : "") : HZ.bandName(id); };
HZ.bandName = id => { if (id === HZ.SCAP) return "aktywacja łopatek"; if (id === "none") return "bez gumy"; const b = S.config.bands.find(b => b.id === id); return b ? b.name : "?"; };
HZ.sortedWorkouts = () => [...S.workouts].sort((a,b) => (a.date||"").localeCompare(b.date||""));
/* optional groups of trainings (e.g. Friday group, Tuesday gym) – numbering runs inside a group */
HZ.groupsOn = () => !!(S.config && S.config.features && S.config.features.groups) && (S.config.groups || []).length > 0;
HZ.groupName = gid => ((S.config.groups || []).find(g => g.id === gid) || {}).name || "";
HZ.workoutNo = id => { const w = S.workouts.find(x => x.id === id); if (!w) return 0;
  const same = HZ.groupsOn() ? HZ.sortedWorkouts().filter(x => (x.group || "") === (w.group || "")) : HZ.sortedWorkouts(); return same.findIndex(x => x.id === id) + 1; };
HZ.workoutLabel = w => (HZ.groupsOn() && HZ.groupName(w.group) ? HZ.groupName(w.group) + " · " : "") + `#${HZ.workoutNo(w.id)} · ${HZ.fmtDate(w.date)}${w.title ? " · " + w.title : ""}`;
HZ.defaultWorkoutId = () => {
  const ws = HZ.sortedWorkouts(); if (!ws.length) return null;
  const t = HZ.todayISO(); const past = ws.filter(w => w.date <= t);
  const soon = ws.find(w => w.date > t && (new Date(w.date) - new Date(t)) <= 2*864e5);
  return (soon || past[past.length-1] || ws[0]).id;
};
HZ.fmtLoad = (type, load) => { if (type === "band") return load ? HZ.bandName(load) : "–"; if (type === "kg") return load == null ? "–" : load === 0 ? "bez ciężaru" : HZ.fmtKg(load) + " kg"; return load ? "+" + HZ.fmtKg(load) + " kg" : "masa ciała"; };

/* ---------- data ---------- */
HZ.loadConfig = async () => {
  const s = await db.doc("config/library").get(); const d = s.exists ? s.data() : {};
  S.config = { exercises:(d.exercises || []).map(e => ({ ...e, type: e.type === "band" ? "band" : "kg", inc:Number(e.inc) || 0 })), bands:d.bands || [], ownEnabled:d.ownEnabled === true, rankingEnabled:d.rankingEnabled !== false,
    features:{ badges:true, goals:false, signups:false, rir:"off", acc:"all", pain:"off", approve:false, approveSince:null, requireStart:false, holo:true, groups:false, custom:false, ...(d.features || {}) }, groups:d.groups || [], guestLimit: Number(d.guestLimit) > 0 ? Number(d.guestLimit) : 0,
    announce: d.announce && d.announce.text ? d.announce : null, schedule: d.schedule && d.schedule.time ? d.schedule : null };
};
/* client features: "off" | "adv" (only clients marked as advanced) | "all"; the trainer's client view shows exactly what clients see */
HZ.feat = (name, profile) => { const v = ((S.config && S.config.features) || {})[name];
  return v === "all" || v === true || (v === "adv" && !!(profile && profile.advanced)); };
HZ.loadWorkouts = async () => { S.workouts = list(await db.collection("workouts").get()); };
HZ.dbError = (e) => {
  const c = (e && e.code) || "";
  if (c === "permission-denied") return "Brak uprawnień do tej operacji.";
  if (c === "unauthenticated") return "Sesja wygasła. Zaloguj się ponownie.";
  if (c === "unavailable" || c === "deadline-exceeded") return "Brak połączenia z internetem. Spróbuj ponownie.";
  if (c === "resource-exhausted") return "Przekroczono dzienny limit bazy. Spróbuj jutro.";
  return "Nie udało się zapisać. Spróbuj ponownie.";
};

/* ---------- progression ---------- */
HZ.history = (logs, exId, excludeWorkoutId, type) => {
  const out = [];
  for (const l of logs){ if (excludeWorkoutId && l.workout_id === excludeWorkoutId) continue;
    for (const e of (l.entries || [])) if (e.exId === exId && (!type || (e.type || "kg") === type)){ const w = HZ.workEntry(e); if (w) out.push({ log:l, entry:w }); } }
  return out.sort((a,b) => (b.log.date||"").localeCompare(a.log.date||"") || (b.log.saved_at||"").localeCompare(a.log.saved_at||""));
};
/* no progress in the last 3 sessions (h = HZ.history, newest first). Progress = better best set, a new heaviest working weight,
   or more reps in total than the session before at the same (or higher) weight, e.g. 5/4/4 → 5/5/5 */
HZ.stalled = h => { if (h.length < 4 || Date.parse(h[0].log.date) - Date.parse(h[3].log.date) < 21 * 864e5) return false;
  const top = x => Math.max(0, ...x.entry.sets.map(s => typeof s.load === "number" ? HZ.e1rm(s.load, s.reps) : 0)), reps = x => x.entry.sets.reduce((a, s) => a + (s.reps || 0), 0);
  const load = x => { const v = HZ.workLoad(x.entry); return typeof v === "number" ? v : 0; };
  if (!h.slice(0, 3).some(x => top(x) > 0)) return false;
  return ![0, 1, 2].some(i => { const x = h[i], old = h.slice(i + 1); return top(x) > Math.max(...old.map(top)) || load(x) > Math.max(...old.map(load)) || (load(x) >= load(h[i + 1]) && reps(x) > reps(h[i + 1])); }); };
/* warm-up sets (warmup:true) never count towards progression or charts */
HZ.workEntry = e => { const sets = (e.sets || []).filter(s => !s.warmup); return sets.length ? { ...e, sets } : null; };
HZ.warmSets = e => (e.sets || []).filter(s => s.warmup);
/* warm-up ramp (trainer's scheme):
   W1 = movement practice: empty bar / strongest band, 5–6 reps
   W2 ≈ 60% of working weight, 3–4 reps
   W3 ≈ 80% (70–80%), 1–2 reps   e.g. working 90 kg → 72,5 kg  (75 kg would be 83%) */
HZ.WARM_REPS = (i, n, type, ex) => i === 0 ? ((type === "band" ? ex && ex.warmRepsBand : ex && ex.warmReps) || (type === "band" ? "6–8" : "5–6")) : (n >= 3 && i === n - 1 ? "1–2" : "3–4");
/* W1 description: separate for people on a band and people without a band / with weight (e.g. band: "aktywacja łopatek", weight: "podciąganie bez ciężaru") */
HZ.warmText = ex => ex && ex.type === "band" ? (ex.warmLabelBand || "Aktywacja łopatek") : ((ex && ex.warmLabel) || "Aktywacja łopatek");
HZ.SCAP = "scap";   // band mode, 1st warm-up: scapular activation on the bar, no band
HZ.warmPct = (i, n) => n === 1 ? 0.5 : i === 0 ? 0.45 : n === 2 ? 0.6 : n === 3 ? [0.45, 0.6, 0.8][i] : 0.5 + 0.3 * (i - 1) / (n - 2);
HZ.warmupLoads = (ex, n, next) => {
  if (!n) return [];
  if (ex.type === "band"){
    const bands = S.config.bands; if (!bands.length) return Array(n).fill("");
    let w = next === "none" ? bands.length : HZ.bandIdx(next); if (w < 0) w = bands.length;
    const top = Math.max(0, w - 1);
    const ramp = (m, from = 0) => { const hi = Math.max(from, top);
      return Array.from({ length:m }, (_, i) => bands[Math.min(bands.length - 1, m === 1 ? hi : Math.round(from + (hi - from) * i / (m - 1)))].id); };
    // W1 set by the trainer per exercise: "scap" (no band, e.g. scapular activation), a specific band, or "auto" (ramp from the strongest)
    const w1 = ex.warmBand === "auto" ? null : (ex.warmBand && bands.some(b => b.id === ex.warmBand) ? ex.warmBand : HZ.SCAP);
    if (w1 === null) return ramp(n);
    if (w1 === HZ.SCAP) return [w1, ...ramp(n - 1)];
    const k = HZ.bandIdx(w1); return [w1, ...ramp(n - 1, Math.min(k + 1, Math.max(k, top)))];
  }
  if (ex.type !== "kg") return Array(n).fill(null);
  /* W1 without load: the trainer's text shows in the weight column */
  if (ex.warmKgScap || (ex.warmLabel && !(Number(ex.warmStart) > 0))){ const rest = HZ.warmupLoads({ ...ex, warmKgScap:false, warmStart:null, warmLabel:"" }, n, next); rest[0] = HZ.SCAP; return rest; }
  /* warm-ups typed by the trainer for this client (plan) win */
  if (Array.isArray(ex.planWarm) && ex.planWarm.some(v => v != null)){ const auto = HZ.warmupLoads({ ...ex, planWarm:null }, n, next); return auto.map((v, i) => ex.planWarm[i] ?? v); }
  const bar = HZ.barOf(ex), onBar = bar > 0 && next != null && next >= bar;
  const step = HZ.incRange(ex)[0], start = Number(ex.warmStart) > 0 ? Number(ex.warmStart) : (onBar ? bar : null);
  const ws = next != null && next >= 40 ? Math.max(step, 2.5) : step;   // heavier lifts: whole plate pairs
  const r = v => Math.max(0, Math.round(v / ws) * ws);
  /* warm-up on bands before a weighted bodyweight exercise (e.g. pull-ups): strong band → lighter band → body weight → ~50% */
  if (ex.warmBandKg && S.config.bands.length){
    const bands = S.config.bands, tail = [];
    if (next != null && next > 0){ if (n >= 3) tail.unshift(r(next * 0.5)); if (n >= 2) tail.unshift(0); }
    const m = n - tail.length;
    const ramp = Array.from({ length:m }, (_, i) => bands[Math.min(bands.length - 1, m === 1 ? 0 : Math.round(i * (bands.length - 1) / m))].id);
    return [...ramp, ...tail];
  }
  if (next == null) return Array.from({ length:n }, (_, i) => i === 0 && start ? start : null);
  return Array.from({ length:n }, (_, i) => {
    if (i === 0 && start != null) return Math.min(onBar ? Math.max(start, bar) : start, next);
    /* barbell: never below the empty bar; close to the bar → even steps from the bar up (27 kg: 20 → 22,5 → 25) */
    const v = onBar ? Math.max(bar, r(next * HZ.warmPct(i, n)), r(bar + (next - bar) * i / n)) : r(next * HZ.warmPct(i, n));
    return start != null ? Math.min(next, Math.max(start, v)) : v;
  });
};
/* empty barbell weight: set per exercise by the trainer (0 = no bar); barbell lifts default to 20 kg */
HZ.BAR_RE = /sztang|przysiad|martwy|zarzut|rwanie|podrzut|wiośl|wiosl|hip ?thrust|good ?morning|bench/i;
HZ.barOf = ex => !ex || ex.type !== "kg" ? 0 : ex.bar != null && ex.bar !== "" ? (Number(ex.bar) || 0) : (HZ.BAR_RE.test(ex.name || "") && !/hantl|kettl|odważ|goblet|bez obciąż|masą ciała/i.test(ex.name || "") ? 20 : 0);
HZ.workLoad = e => {
  const c = new Map(); for (const s of e.sets){ const k = JSON.stringify(s.load ?? null); c.set(k, (c.get(k)||0) + 1); }
  let best = JSON.stringify(e.sets[e.sets.length-1].load ?? null), n = 0; for (const [k,v] of c) if (v > n){ best = k; n = v; }
  return JSON.parse(best);
};
HZ.judge = e => {
  const tr = e.targetReps || 0, ts = e.targetSets || e.sets.length;
  const done = e.sets.filter(s => s.reps != null);
  const hit = done.length >= ts && done.every(s => s.reps >= tr);
  const rirs = done.map(s => s.rir).filter(r => r != null);
  return { hit, minRir: rirs.length ? Math.min(...rirs) : null };
};
/* jump range per exercise, e.g. 1,25–2,5 kg (trainer sets it) */
HZ.incRange = ex => {
  if (ex == null || typeof ex !== "object"){ const m = Number(ex) > 0 ? Number(ex) : 2.5; return [Math.min(1.25, m), m]; }
  let hi = Number(ex.incMax ?? ex.inc) || 2.5, lo = Number(ex.incMin) || Math.min(1.25, hi);
  if (lo > hi) [lo, hi] = [hi, lo]; return [lo, hi];
};
/* rep range of a station, e.g. "6-8" → 6…8 (trainer types it in the workout) */
HZ.parseReps = v => { const m = String(v ?? "").match(/(\d+)\s*(?:[-–—]|do|\.\.)\s*(\d+)/); if (m){ const a = +m[1], b = +m[2]; return { reps:Math.min(a, b), repsMax: a === b ? null : Math.max(a, b) }; }
  const n = Math.round(HZ.parseNum(v) || 0); return { reps:n, repsMax:null }; };
HZ.stRange = st => st && st.repsMax > st.reps ? { lo:st.reps, hi:st.repsMax } : null;
HZ.isSec = x => !!x && x.unit === "s";   // station / entry measured in seconds (e.g. plank, hollow hold, handstand)
HZ.repsTxt = st => st ? (HZ.stRange(st) ? `${st.reps}–${st.repsMax}` : String(st.reps || "?")) + (HZ.isSec(st) ? " s" : "") : "?";
/* suggestion texts talk about reps; for a timed station say seconds */
HZ.secify = (sg, on) => { if (!on || !sg) return sg; const f = t => typeof t === "string" ? t.replace(/,? z zapasem \d+[–-]\d+ powtórze(?:ń|nia)/g, "").replace(/(\d+(?:[–-]\d+)?) ?powt(?:órzeń|órzenia|órzenie)?\.?/g, "$1 s").replace(/powtórze(?:nie|nia|ń)/g, "sekund").replace(/powt\./g, "s") : t;
  return { ...sg, title:f(sg.title), text:f(sg.text), reps: sg.reps }; };
const repRange = (a, b) => { a = Math.max(1, a); b = Math.max(1, b); return a === b ? String(a) : `${a}–${b}`; };
/* targetRir: trainer's planned RIR for today (optional). Lower than last time's reserve → heavier, higher → hold or lighter. */
HZ.suggest = (logs, exId, type, ex, excludeWorkoutId, targetRir = null, range = null) => {
  const { fmtKg, fmtDate, bandName, bandIdx, fmtLoad } = HZ;
  const h = HZ.history(logs, exId, excludeWorkoutId, type);
  const goal = targetRir != null ? ` Cel na dziś: RIR ${targetRir}.` : "";
  if (!h.length && range) return { kind:"first", title:"Pierwszy raz w tym trybie", text:`Zakres ${range.lo}–${range.hi} powtórzeń: zacznij od ${range.lo} w każdej serii, z zapasem 1–2 powtórzeń.`, next:null, reps:String(range.lo) };
  if (!h.length) return { kind:"first", title:"Pierwszy raz w tym trybie", text: targetRir != null ? `Dobierz obciążenie tak, żeby na końcu serii zostało ${targetRir} powt. zapasu (RIR ${targetRir}).` : (HZ.rirOn === false ? "Dobierz obciążenie, z którym zrobisz wszystkie serie i zostaną ci jeszcze 2–3 powtórzenia w zapasie." : "Dobierz obciążenie, przy którym na końcu serii zostają ci 2–3 powtórzenia zapasu (RIR 2–3)."), next:null };
  const { log, entry } = h[0]; const load = HZ.workLoad(entry); let { hit, minRir } = HZ.judge(entry);
  // rep range (e.g. 6–8): today's range from the workout, else the one saved with the last result
  const R = range || (entry.repsMin && entry.targetReps > entry.repsMin ? { lo:entry.repsMin, hi:entry.targetReps } : null);
  const workDone = entry.sets.filter(s => !s.warmup && s.reps != null), lowReps = workDone.length ? Math.min(...workDone.map(s => s.reps)) : 0;
  if (R) hit = workDone.length >= (entry.targetSets || workDone.length) && lowReps >= R.hi;   // top of the range in every set → time to add weight
  if (log.pain) return { kind:"down", title:"Ostatnio coś bolało", text:`Po treningu ${fmtDate(log.date)} zgłoszono: „${log.pain}”. Zmniejsz ciężar albo zapytaj trenera, zanim dołożysz.`, next:load, base: type === "kg" ? (load || 0) : null };
  const u = HZ.isSec(entry) ? " s" : "";
  const setTxt = entry.sets.map(s => type === "kg" ? `${fmtKg(s.load)}×${s.reps ?? "–"}${u}` : type === "band" ? `${bandName(s.load)}×${s.reps ?? "–"}${u}` : `${s.reps ?? "–"}${u}`).join(" · ");
  const last = `Ostatnio (${fmtDate(log.date)}): ${setTxt}` + (minRir != null ? `, najniższy RIR ${minRir}` : "");
  const tiredNote = log.fatigue != null && log.fatigue >= 9 ? ` Zmęczenie było wtedy wysokie (${log.fatigue}/10), więc dołóż tylko, jeśli dziś czujesz się lepiej.` : "";
  const [lo, hi] = HZ.incRange(ex);
  const bands = S.config.bands;
  if (hit){
    const T = R ? R.hi : entry.targetReps || 5;
    let small = minRir == null || minRir <= 1;             // RIR 0–1 (or not given): small jump, expect 3–4 reps
    if (targetRir != null && minRir != null){
      const room = minRir - targetRir;                     // reserve left last time vs. reserve planned today
      if (room <= -2){
        const why2 = `${last}.${goal} Ostatnio zostawało tylko ${minRir}, więc dziś zejdź z ciężaru.`;
        if (type === "kg"){ const nx = Math.max(0, (load || 0) - lo); return { kind:"down", title:`Lżej: −${fmtKg(lo)} kg → ${fmtKg(nx)} kg`, text:why2, next:nx, base:load || 0 }; }
        if (type === "band"){ const i = load === "none" ? bands.length : bandIdx(load); const nx = i > 0 ? bands[i-1].id : load;
          return { kind:"down", title: nx === load ? "Zostań przy tej gumie" : `Mocniejsza guma → ${HZ.bandFull(nx)}`, text:why2, next:nx }; }
        return { kind:"down", title:"Zrób o 1–2 powt. mniej", text:why2, next:load, reps:repRange(T - 2, T - 1) };
      }
      if (room === -1) return { kind:"hold", title:`Zostań przy: ${fmtLoad(type, load)}`, text:`${last}.${goal} Ostatnio zapas był mniejszy, więc dziś nie dokładaj.`, next:load, base: type === "kg" ? (load || 0) : null };
      small = room === 0;                                   // exactly as planned → small jump; more reserve → bigger
    }
    const reps = R ? String(R.lo) : String(Math.max(1, T - 2));   // double progression: after the jump back to the bottom of the range (or 2 reps down), then +1 rep each session
    const why = minRir == null ? "nie wpisano RIR" : small ? `RIR ${minRir}, mały zapas` : `RIR ${minRir}, jest zapas`;
    if (type === "kg"){
      const base = load || 0, rec = small ? lo : hi;
      const options = (lo === hi ? [lo] : [lo, hi]).map(a => ({ load: base + a, label:`+${fmtKg(a)} → ${fmtKg(base + a)} kg`, rec: a === rec }));
      return { kind:"up", title: lo === hi ? `Dołóż ${fmtKg(lo)} kg` : `Dołóż ${fmtKg(lo)}–${fmtKg(hi)} kg`,
        text:`${last}. Polecam +${fmtKg(rec)} kg (${minRir == null ? (HZ.rirOn === false ? "wszystkie powtórzenia zrobione" : "nie wpisano RIR") : small ? "mały zapas" : "był zapas"}). Cel ${T} powt. zrobiony, więc po dołożeniu zejdź do ${reps} powt. i co trening dokładaj po 1, aż znów dojdziesz do ${T}.` + goal + tiredNote, next: base + rec, options, reps, base };
    }
    if (type === "band"){
      const i = bandIdx(load);
      if (load === "none" || i < 0) return { kind:"up", title:"Bez gumy: dołóż powtórzenie", text:last + ". Spróbuj zrobić o 1 powtórzenie więcej w każdej serii." + tiredNote, next:"none" };
      const nx = i + 1 >= bands.length ? "none" : bands[i + 1].id;
      const options = [{ load:nx, label: nx === "none" ? "Bez gumy" : `Słabsza: ${HZ.bandFull(nx)}`, rec:true }, { load, label:`Zostań: ${HZ.bandFull(load)}`, rec:false }];
      return { kind:"up", title: nx === "none" ? "Spróbuj bez gumy" : `Zmniejsz gumę → ${HZ.bandFull(nx)}`,
        text:`${last}. Cel ${T} powt. zrobiony: na słabszej gumie zejdź do ${reps} powt. i co trening dokładaj po 1, aż znów dojdziesz do ${T}.` + goal + tiredNote, next:nx, options, reps };
    }
    if (small) return { kind:"hold", title:`Zostań przy: ${fmtLoad(type, load)}`, text:last + ". Serie wyszły, ale blisko upadku. Powtórz" + (goal || " i celuj w RIR 2."), next:load };
    const add = minRir >= 4 ? 2 : 1;
    return { kind:"up", title:`Dołóż ${add} powt. w serii`, text:last + `. Cel: ${T + add} powtórzeń.` + goal + tiredNote, next:load, reps:String(T + add) };
  }
  const prev = h[1];
  const total = e => e.sets.reduce((a, x) => a + (x.reps || 0), 0);
  // stalled twice at the same load (no more reps than last time) -> go lighter; otherwise keep climbing reps
  const missedTwice = prev && JSON.stringify(HZ.workLoad(prev.entry)) === JSON.stringify(load) && !HZ.judge(prev.entry).hit && total(entry) <= total(prev.entry);
  if (missedTwice){
    if (type === "kg"){ const nx = Math.max(0, (load||0) - hi); return { kind:"down", title:`Zmniejsz o ${fmtKg(hi)} kg → ${fmtKg(nx)} kg`, text:last + ". Dwa treningi z rzędu bez poprawy na tym ciężarze." + goal, next:nx, base:load || 0 }; }
    if (type === "band"){ const i = load === "none" ? bands.length : bandIdx(load); const nx = i > 0 ? bands[i-1].id : load;
      return { kind:"down", title: nx === load ? "Zostań przy tej gumie" : `Mocniejsza guma → ${HZ.bandFull(nx)}`, text:last + ". Dwa treningi z rzędu bez poprawy na tym ciężarze.", next:nx }; }
  }
  if (R){ const sec = HZ.isSec(entry), step = sec ? 5 : 1, nx = Math.min(R.hi, Math.max(R.lo, lowReps + step));   // timed: +5 s per session
    return { kind:"hold", title:`Zostań przy: ${fmtLoad(type, load)}, cel ${nx} powt.`, text:last + `. Zakres ${R.lo}–${R.hi}: co trening +${step} ${sec ? "s" : "powtórzenie"} (${R.lo} → ${R.hi}), a gdy zrobisz ${R.hi} we wszystkich seriach – dokładasz i wracasz do ${R.lo}.` + goal, next:load, reps:String(nx), base: type === "kg" ? (load || 0) : null }; }
  const T2 = entry.targetReps || 5, low = Math.min(...entry.sets.map(x => x.reps || 0));
  return { kind:"hold", title:`Zostań przy: ${fmtLoad(type, load)} i dołóż powtórzenie`, text:last + `. Cel to ${T2} powt. w każdej serii – dziś spróbuj o 1 więcej (${Math.min(T2, low + 1)}).` + goal, next:load, reps:String(Math.min(T2, low + 1)), base: type === "kg" ? (load || 0) : null };
};

/* legend: how the weight tip works */
HZ.progressLegend = (open) => el("details", { class:"card legend", open: open ? true : null }, el("summary", { text:"Jak działa podpowiedź ciężaru?" }),
  el("ol", { class:"small" },
    el("li", { text:"Robisz zalecane serie, np. 3 × 10." }),
    el("li", { text:"Gdy we wszystkich seriach dojdziesz do celu (np. 10), dokładasz ciężar i schodzisz o 2 powtórzenia (np. 8)." }),
    el("li", { text:"Co trening dokładasz po 1 powtórzeniu (8 → 9 → 10), aż znów zrobisz cel. Wtedy znowu dokładasz ciężar." }),
    el("li", { text:"Dwa razy z rzędu bez poprawy na tym samym ciężarze – zejdź z ciężaru (albo mocniejsza guma)." }),
    el("li", { text:"Guma: słabsza guma = postęp, „bez gumy” to cel." }),
    el("li", {}, "Kolor ćwiczenia: ", el("span", { class:"kdot heavy" }), " zielony = ciężkie ćwiczenie, małe skoki; ", el("span", { class:"kdot light" }), " czerwony = większe skoki."),
    el("li", { text:"★ Trener może ustawić inny plan, np. dołożyć i dalej robić 10 powtórzeń – wtedy obowiązuje jego zalecenie." })));
/* exercise colour: green = heavy (small jumps), red = bigger jumps */
HZ.kindOf = ex => ex && (ex.kind === "heavy" || ex.kind === "light") ? ex.kind : "";
HZ.kindDot = ex => HZ.kindOf(ex) ? el("span", { class:"kdot " + HZ.kindOf(ex), title: HZ.kindOf(ex) === "heavy" ? "Ciężkie ćwiczenie – małe skoki" : "Większe skoki ciężaru" }) : null;

/* ---------- UI pieces ---------- */
/* line icons for the section bar (24×24, drawn with the current text colour) */
const TAB_ICONS = {
  today:"M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11",
  progress:"M4 19.5h16M5.5 15.5l4.5-4.5 3 3 6-6.5M15 7.5h4v4",
  ranking:"M8 4h8v5.5a4 4 0 0 1-8 0zM8 6H5v1.5a3 3 0 0 0 3 3M16 6h3v1.5a3 3 0 0 1-3 3M12 13.5V17M8.5 20h7M10 17h4v3h-4z",
  own:"M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 8.5v7M8.5 12h7",
  account:"M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0",
  workouts:"M4.5 6h15v14h-15zM4.5 10.5h15M9 3.5v4M15 3.5v4M8.5 14.5h3",
  results:"M9 3.5h6v3H9zM7.5 5H5v15.5h14V5h-2.5M9 13.5l2 2 4-4.5",
  clients:"M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7zM3 20a6 6 0 0 1 12 0M15.5 4.3a3.5 3.5 0 0 1 0 6.4M17.5 14a6 6 0 0 1 3.5 6",
  settings:"M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1M15 4.5v4M9 10v4M17 15.5v4",
  fame:"M4 18h16M5 15l-1.5-8 4.5 3.5L12 4l3.5 6.5L20 7l-1.5 8z"
};
const tabIcon = k => { const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "tab-ic");
  p.setAttribute("d", TAB_ICONS[k] || TAB_ICONS.today); s.append(p); return s; };
/* collapsible card used everywhere: title + one line of context, content only when open (state kept in memory) */
const folds = {};
HZ.fold = (key, title, sub, content, rerender, o = {}) => { const open = folds[key] ?? !!o.open;
  return el("div", { class:"card acc-sec" + (open ? " open" : "") + (o.cls ? " " + o.cls : "") },
    el("button", { type:"button", class:"acc-head", "aria-expanded":String(open), onclick(){ folds[key] = !open; rerender(); } },
      el("span", { class:"stack", style:"gap:1px;text-align:left;flex:1" }, el("b", { text:title }), sub ? el("span", { class:"small muted", text:sub }) : null),
      o.badge ? el("span", { class:"tab-badge", text:String(o.badge) }) : null, el("span", { class:"acc-chev", "aria-hidden":"true" })),
    open ? el("div", { class:"stack acc-body" }, [content()].flat(Infinity).filter(Boolean)) : null); };
HZ.foldSet = (key, on) => { folds[key] = on; };
/* section bar (icons + names; short names on phones). items: [key, label, shortLabel?, badge?] */
HZ.tabBar = (items, cur, onPick) => el("nav", { class:"tabs", "aria-label":"Sekcje" },
  items.map(([k, label, short, badge]) => { const two = short && short !== label;
    return el("button", { type:"button", "aria-pressed":String(cur === k), "aria-current": cur === k ? "page" : null, "aria-label": badge ? `${label} (${badge})` : two ? label : null,
      onclick(){ onPick(k); window.scrollTo(0, 0); } },
      tabIcon(k), two ? [el("span", { class:"tab-l", text:label }), el("span", { class:"tab-s", text:short })] : el("span", { class:"tab-one", text:label }),
      badge ? el("span", { class:"tab-badge", "aria-hidden":"true", text:String(badge) }) : null); }));

/* placeholder cards while data loads */
HZ.skeleton = (n = 3) => el("div", { class:"skel-wrap", role:"status", "aria-label":"Wczytuję…" }, Array.from({ length:n }, (_, i) =>
  el("div", { class:"card skel" }, el("span", { class:"sk sk-h" }), el("span", { class:"sk" }), el("span", { class:"sk", style:`width:${[72, 54, 64][i % 3]}%` }))));
/* tap a number field → whole value selected, so the next digit replaces it */
document.addEventListener("focusin", e => { const t = e.target; if (t && t.matches && t.matches("input[inputmode]") && t.value) try { t.select(); } catch(err){} });
/* no internet: say so (typed results stay on the phone) */
(() => { let bar; const show = () => { const off = navigator.onLine === false;
    if (off && !bar){ bar = el("div", { class:"offline", role:"status", text: document.body.classList.contains("admin") ? "Brak internetu – zmiany mogą się nie zapisać" : "Brak internetu – wpisy zostają w telefonie, wyślij po powrocie sieci" }); document.body.append(bar); }
    else if (!off && bar){ bar.remove(); bar = null; HZ.toast("Internet wrócił"); } };
  window.addEventListener("offline", show); window.addEventListener("online", show); document.addEventListener("DOMContentLoaded", show); })();
/* ---------- rest timer: floating pill, survives re-renders, beeps and vibrates at the end ---------- */
HZ.parseRest = t => { if (t == null) return null; const s = String(t).toLowerCase().replace(",", ".").trim(); let m;
  if ((m = s.match(/^(\d+):(\d{1,2})$/))) return +m[1] * 60 + +m[2];
  if ((m = s.match(/([\d.]+)\s*min/))){ const sec = s.match(/min\D*(\d+)\s*s/); return Math.round(parseFloat(m[1]) * 60) + (sec ? +sec[1] : 0); }
  if ((m = s.match(/([\d.]+)/))) return Math.round(parseFloat(m[1])); return null; };
HZ.fmtClock = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
HZ.rest = (() => { let end = 0, total = 0, label = "", node, tick, ac, doneT;
  const soundOn = () => HZ.LS.get("hz-rest-sound") !== false;
  const beep = () => { if (!soundOn() || !ac) return; try { [0, .28, .56].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(), at = ac.currentTime + t; o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
    g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(.3, at + .02); g.gain.exponentialRampToValueAtTime(.0001, at + .2); o.start(at); o.stop(at + .22); }); } catch(e){} };
  const stop = () => { clearInterval(tick); clearTimeout(doneT); end = 0; if (node){ node.remove(); node = null; } document.body.classList.remove("resting"); };
  const draw = () => { if (!node) return; const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    node.querySelector(".rt-time").textContent = HZ.fmtClock(left); node.style.setProperty("--p", String(total ? Math.min(1, 1 - left / total) : 1));
    if (left <= 0){ clearInterval(tick); node.classList.add("done"); node.querySelector(".rt-label").textContent = "Koniec przerwy – do roboty!"; HZ.buzz([220, 120, 220, 120, 320]); beep(); doneT = setTimeout(stop, 8000); } };
  const start = (sec, name) => { stop(); if (!sec || sec < 1) return; total = sec; end = Date.now() + sec * 1000; label = name || "Przerwa";
    try { const AC = window.AudioContext || window.webkitAudioContext; if (AC && soundOn()){ ac = ac || new AC(); if (ac.state === "suspended") ac.resume(); } } catch(e){}
    const snd = el("button", { type:"button", class:"rt-btn", "aria-label":"Dźwięk na koniec przerwy", "aria-pressed":String(soundOn()), onclick(){ HZ.LS.set("hz-rest-sound", !soundOn()); snd.setAttribute("aria-pressed", String(soundOn())); snd.textContent = soundOn() ? "🔔" : "🔕"; }, text: soundOn() ? "🔔" : "🔕" });
    node = el("div", { class:"rest-timer", role:"timer", "aria-live":"off" },
      el("div", { class:"rt-main" }, el("span", { class:"rt-time", text:HZ.fmtClock(sec) }), el("span", { class:"rt-label", text:label })),
      el("button", { type:"button", class:"rt-btn", "aria-label":"Dodaj 30 sekund", onclick(){ if (node.classList.contains("done")) return start(30, name); end += 30000; total += 30; draw(); }, text:"+30 s" }),
      snd, el("button", { type:"button", class:"rt-btn", "aria-label":"Zakończ przerwę", onclick: stop, text:"✕" }));
    document.body.append(node); document.body.classList.add("resting"); HZ.buzz(15); draw(); tick = setInterval(draw, 250); };
  document.addEventListener("visibilitychange", () => { if (end && document.visibilityState === "visible") draw(); });
  return { start, stop, active: () => end > 0 }; })();
/* first moments after opening: the phone is still restoring the saved login – show a placeholder, never the login form */
HZ.authKnown = false;
HZ.authWait = rerender => { if (!HZ.authWaitT) HZ.authWaitT = setTimeout(() => { HZ.authKnown = true; rerender(); }, 8000);
  return el("div", { class:"auth-wait", role:"status", "aria-label":"Wczytuję…" }, el("span", { class:"spin", "aria-hidden":"true" }), el("span", { class:"small muted", text:"Wczytuję…" })); };
HZ.fatiguePicker = (cur, onPick) => el("div", { class:"fatigue", role:"group", "aria-label":"Zmęczenie od 1 do 10" },
  Array.from({ length:10 }, (_,i) => i+1).map(n => el("button", { type:"button", "aria-pressed":String(cur === n), onclick(){ onPick(cur === n ? null : n); }, text:n })));
HZ.loadInput = (ex, val, onVal, id) => {
  if (ex.type === "band") return el("select", { id, "aria-label":"Guma", value: val || "", onchange(e){ onVal(e.target.value || null); } },
    el("option", { value:"", text:"–" }), S.config.bands.map(b => el("option", { value:b.id, text: b.name + (b.kg ? ` ~${HZ.bandKgText(b)} kg` : "") })), el("option", { value:"none", text:"bez gumy" }));
  /* kg: 0 = without weight (e.g. dips / pull-ups with body weight only) */
  if (ex.type === "kg" && val === 0) return el("button", { type:"button", id, class:"nokg", title:"Stuknij, żeby wpisać ciężar", onclick(){ onVal(null); }, text:"bez ciężaru" });
  const inp = el("input", { id, inputmode:"decimal", placeholder: ex.type === "bw" ? "+kg" : "kg", "aria-label": ex.type === "bw" ? "Dodatkowe obciążenie" : "Ciężar w kg",
    value: val == null ? "" : HZ.fmtKg(val), onchange(e){ onVal(HZ.parseNum(e.target.value)); } });
  if (ex.type !== "kg") return inp;
  return el("div", { class:"kgwrap" }, inp, el("button", { type:"button", class:"nokg-btn", "aria-label":"Bez ciężaru", title:"Bez ciężaru (0 kg)", onclick(){ onVal(0); }, text:"bez" }));
};
/* RIR as a row of tap targets 0–5 (tap again to clear) */
HZ.rirPicker = (val, onVal, id) => {
  const wrap = el("div", { class:"rirpick", role:"group", "aria-label":"Zapas powtórzeń (RIR)", id });
  wrap.append(el("span", { class:"rl", text:"RIR" }));
  [0,1,2,3,4,5].forEach(n => wrap.append(el("button", { type:"button", "aria-pressed":String(val === n), title: n === 0 ? "0 = do upadku" : `${n} powt. zapasu`,
    onclick(ev){ const on = ev.currentTarget.getAttribute("aria-pressed") === "true"; wrap.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", "false"));
      if (!on) ev.currentTarget.setAttribute("aria-pressed", "true"); onVal(on ? null : n); }, text: n === 5 ? "5+" : String(n) })));
  return wrap;
};
HZ.rirSelect = (val, onVal, id) => el("select", { id, "aria-label":"Zapas powtórzeń (RIR)", value: val == null ? "" : String(val), onchange(e){ onVal(e.target.value === "" ? null : Number(e.target.value)); } },
  el("option", { value:"", text:"–" }), [0,1,2,3,4,5].map(n => el("option", { value:String(n), text: n === 5 ? "5+" : String(n) })));
const ctlOpen = new Set();   // "change the number of sets" stays open while tapping + / −
HZ.setsEditor = (ex, sets, keyPrefix, onChange, opts = {}) => {
  const head = el("div", { class:"set head" }, el("span", { text:"#" }), el("span", { text: ex.type === "band" ? "Guma" : ex.type === "bw" ? "Dociąż." : "Ciężar" }), el("span", { class: opts.unit === "s" ? "sec-h" : null, text: opts.unit === "s" ? "Sekundy" : "Powt." }));
  let wn = 0, rn = 0;
  const warmIdx = i => sets.slice(0, i).filter(x => x.warmup).length;
  const rows = sets.map((s, i) => {
    const isBandLoad = typeof s.load === "string" && s.load && s.load !== "none" && s.load !== HZ.SCAP;
    const sw = isBandLoad ? (S.config.bands.find(b => b.id === s.load) || {}).color : null;
    const onLoad = v => { const old = s.load; s.load = v; if (s.warmup) s.manual = true;
      for (let j = i+1; j < sets.length; j++) if (!!sets[j].warmup === !!s.warmup && (JSON.stringify(sets[j].load) === JSON.stringify(old) || sets[j].load == null || sets[j].load === "")) sets[j].load = v;
      setTimeout(() => onChange(true), 0); };
    /* warm-ups of a weight exercise can be done on a band (mix: band → body weight → weight) */
    const isBandNow = typeof s.load === "string" && !!s.load && s.load !== HZ.SCAP;
    const mixable = s.warmup && ex.type === "kg" && S.config.bands.length && (ex.modes !== "kg" || isBandNow);   // weight-only lifts (squat): no band switch
    const onBand = mixable && isBandNow;
    const label = s.warmup ? "W" + (++wn) : String(++rn);
    return el("div", { class:"set" + (s.warmup ? " warm" : "") },
      el("span", { class:"n", title: s.warmup ? "Seria wstępna" : null, text:label }),
      el("div", { class:"row", style:"flex-wrap:nowrap;gap:4px" }, sw ? el("span", { class:"swatch", style:`background:${sw}` }) : null,
        s.warmup && s.load === HZ.SCAP ? el("span", { class:"scap", text: HZ.warmText(ex) })
          : mixable ? el("div", { class:"kgwrap" }, HZ.loadInput(onBand ? { ...ex, type:"band" } : ex, s.load, onLoad, `${keyPrefix}-l${i}`),
              el("button", { type:"button", class:"nokg-btn", title: onBand ? "Zmień na ciężar" : "Zmień na gumę", onclick(){ s.load = onBand ? null : S.config.bands[0].id; s.manual = true; onChange(true); }, text: onBand ? "kg" : "guma" }))
          : HZ.loadInput(ex, s.load, onLoad, `${keyPrefix}-l${i}`)),
      el("input", { id:`${keyPrefix}-r${i}`, inputmode:"numeric", class: opts.unit === "s" ? "secs" : null,
        placeholder: opts.unit === "s" ? (!s.warmup && opts.repsHint ? `${opts.repsHint} s` : "s") : s.warmup ? HZ.WARM_REPS(warmIdx(i), sets.filter(x => x.warmup).length, ex.type, ex) : (opts.repsHint || "–"),
        "aria-label": opts.unit === "s" ? "Sekundy" : "Powtórzenia", value: s.reps == null ? "" : String(s.reps),
        oninput(e){ const n = HZ.parseNum(e.target.value); s.reps = n == null ? null : Math.round(n); onChange(false); } }),
      s.warmup ? (warmIdx(i) === 0 && (ex.type === "band" ? ex.warmLabelBand : ex.warmLabel) && s.load !== HZ.SCAP ? el("span", { class:"wnote", text:HZ.warmText(ex) }) : null) : (opts.noRir ? null : HZ.rirPicker(s.rir, v => { s.rir = v; onChange(false); }, `${keyPrefix}-i${i}`)));
  });
  const nWarm = sets.filter(s => s.warmup).length, nWork = sets.length - nWarm;
  const ctl = el("div", { class:"row set-ctl" },
    opts.noWarmup ? null : el("button", { type:"button", class:"ghost", onclick(){
      const work = sets.find(s => !s.warmup); const warm = sets.filter(s => s.warmup);
      sets.splice(nWarm, 0, { load:null, reps:null, rir:null, warmup:true });
      if (work && warm.every(s => s.reps == null)){ const loads = HZ.warmupLoads(ex, nWarm + 1, work.load === "" ? null : work.load); sets.filter(s => s.warmup).forEach((s, k) => { s.load = loads[k] ?? s.load; }); }
      else { const lastW = warm[warm.length - 1]; sets[nWarm].load = lastW ? lastW.load : (ex.type === "band" ? "" : null); }
      onChange(true); }, text:"+ wstępna" }),
    nWarm && !opts.noWarmup ? el("button", { type:"button", class:"ghost", onclick(){ sets.splice(nWarm - 1, 1); onChange(true); }, text:"− wstępna" }) : null,
    el("button", { type:"button", class:"ghost", onclick(){ const last = sets.filter(s => !s.warmup).pop(); sets.push({ load: last ? last.load : null, reps:null, rir:null }); onChange(true); }, text:"+ seria" }),
    nWork > 1 ? el("button", { type:"button", class:"ghost", onclick(){ sets.pop(); onChange(true); }, text:"− seria" }) : null);
  const ctlBox = el("details", { class:"ctl-box", open: ctlOpen.has(keyPrefix) || null, ontoggle(e){ e.target.open ? ctlOpen.add(keyPrefix) : ctlOpen.delete(keyPrefix); } }, el("summary", { class:"small", text:"Zmień liczbę serii" }), ctl);
  const body = []; rows.forEach((r, i) => {
    if (nWarm && i === 0) body.push(el("div", { class:"setsec warm row between", style:"flex-wrap:nowrap" }, el("span", { text:"Rozgrzewka" }),
      el("button", { type:"button", class:"wg-btn", onclick(){ HZ.warmGuide(); }, text:"Jak to działa?" })));
    if (nWarm && i === nWarm) body.push(el("div", { class:"setsec", text:"Serie robocze" }));
    body.push(r); });
  return el("div", { class:"sets" + (opts.noRir ? " norir" : "") }, head, body, ctlBox);
};
HZ.tipBox = (sg, onPick, current) => el("div", { class:"tip " + sg.kind }, el("span", { class:"ic", "aria-hidden":"true", text:{ up:"↑", hold:"=", down:"↓", first:"•", plan:"★" }[sg.kind] }),
  el("div", { class:"stack", style:"gap:6px;min-width:0" }, el("div", {}, el("b", { text:sg.title }), ["up", "hold", "down"].includes(sg.kind) ? tipWhy(sg.text) : tipText(sg.text)),
    onPick && sg.options && sg.options.length > 1 ? el("div", { class:"chips" }, sg.options.map(o => el("button", { type:"button", class:"pick",
      "aria-pressed":String(JSON.stringify(current) === JSON.stringify(o.load)), onclick(){ onPick(o.load); }, text: o.label + (o.rec ? " · polecane" : "") }))) : null,
    onPick && sg.base != null ? customJump(sg, onPick, current) : null));
/* why this weight: hidden behind one word, the previous result is already shown above */
function tipWhy(t){ if (!t) return null;
  const sp = el("span", { class:"tip-txt why", hidden:true, text:t });
  const b = el("button", { type:"button", class:"link small tip-more", "aria-expanded":"false", onclick(){ sp.hidden = !sp.hidden; b.setAttribute("aria-expanded", String(!sp.hidden)); b.textContent = sp.hidden ? "Dlaczego?" : "Zwiń"; }, text:"Dlaczego?" });
  return el("span", { class:"tip-wrap" }, sp, b); }
/* long explanations: first lines only, "więcej" opens the rest */
function tipText(t){
  if (!t || t.length < 140) return el("span", { text:t || "" });
  const sp = el("span", { class:"tip-txt clamp", text:t });
  const b = el("button", { type:"button", class:"link small tip-more", "aria-expanded":"false", onclick(){ const open = sp.classList.toggle("clamp"); b.setAttribute("aria-expanded", String(!open)); b.textContent = open ? "więcej" : "mniej"; }, text:"więcej" });
  return el("span", { class:"tip-wrap" }, sp, b);
}
/* participant's own jump, e.g. +0,5 or +5 kg */
function customJump(sg, onPick, current){
  const isCustom = typeof current === "number" && current !== sg.next && current !== sg.base && !(sg.options || []).some(o => o.load === current);
  const inp = el("input", { type:"text", inputmode:"decimal", "aria-label":"Własny skok w kg", placeholder:"np. 0,5",
    value: isCustom && current > sg.base ? HZ.fmtKg(Math.round((current - sg.base) * 100) / 100) : "", style:"width:5rem;text-align:center;padding:6px 8px" });
  const go = () => { const v = HZ.parseNum(inp.value); if (v == null || v < 0 || v > 50){ HZ.toast("Wpisz skok od 0 do 50 kg, np. 0,5."); return; } onPick(Math.round((sg.base + v) * 100) / 100); };
  inp.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); go(); } });
  return el("details", { class:"jump", open: isCustom || null }, el("summary", { class:"small", text: isCustom ? `Własny skok → ${HZ.fmtKg(current)} kg` : "Własny skok" }),
    el("div", { class:"row small", style:"gap:6px;margin-top:6px" }, el("span", { text:"+" }), inp, el("span", { text:"kg" }),
      el("button", { type:"button", class:"pick", "aria-pressed":String(isCustom), onclick: go, text: isCustom ? `→ ${HZ.fmtKg(current)} kg` : "Ustaw" })));
}
/* participant picks how they do the exercise: weight, band or bodyweight */
HZ.MODE_LABEL = { kg:"Ciężar", band:"Guma", bw:"Masa ciała" };
/* which ways the trainer allows for an exercise: modes "kg" (weight only), "band" (band only), anything else = both */
HZ.modesOf = ex => { const all = ex && ex.modes === "kg" ? ["kg"] : ex && ex.modes === "band" ? ["band"] : ["kg","band"];
  const ok = all.filter(m => m !== "band" || S.config.bands.length); return ok.length ? ok : ["kg"]; };
HZ.modeFor = (exBase, wanted) => { const ok = HZ.modesOf(exBase); return ok.includes(wanted) ? wanted : ok.includes(exBase.type) ? exBase.type : ok[0]; };
HZ.modeToggle = (cur, onPick, exBase) => { const ok = exBase ? HZ.modesOf(exBase) : ["kg","band"].filter(m => m !== "band" || S.config.bands.length);
  if (ok.length < 2) return null;
  return el("div", { class:"modes", role:"group", "aria-label":"Sposób wykonania" },
  ok.map(m => el("button", { type:"button", "aria-pressed":String(cur === m), onclick(){ if (cur !== m) onPick(m); }, text:HZ.MODE_LABEL[m] }))); };
HZ.loadName = (ex, v) => v === HZ.SCAP ? HZ.warmText(ex).toLowerCase() : typeof v === "string" ? (v === "none" ? "bez gumy" : HZ.bandName(v)) : v === 0 ? "bez ciężaru" : v == null || v === "" ? "?" : HZ.fmtKg(v) + " kg";
/* no working weight yet: say where to type it (the warm-up is then calculated by itself) */
HZ.warmHint = (ex, sets) => { const work = sets.find(s => !s.warmup), v = work && work.load;
  return !sets.some(s => s.warmup) || (v != null && v !== "") ? null : el("p", { class:"hintline small", text: ex.type === "band" ? "Wybierz gumę w serii 1, a rozgrzewka wypełni się sama." : "Wpisz ciężar w serii 1, a rozgrzewka wypełni się sama." }); };
/* dedicated guide for warm-up sets (opens over the page) */
HZ.warmGuide = () => {
  if (document.querySelector(".wg-full")) return;
  const close = () => box.remove();
  const ex = (t, rows) => el("div", { class:"wg-ex" }, el("b", { text:t }), el("div", { class:"wg-rows" }, rows.map(([n, l, r]) => el("div", { class:"wg-row" + (n.startsWith("W") ? " warm" : "") }, el("span", { class:"mk-n", text:n }), el("span", { text:l }), el("span", { class:"muted", text:r })))));
  const box = el("div", { class:"wg-full", role:"dialog", "aria-modal":"true", "aria-label":"Instrukcja: serie wstępne", onclick(e){ if (e.target === box) close(); } },
    el("div", { class:"wg-card" },
      el("div", { class:"row between", style:"flex-wrap:nowrap" }, el("h2", { text:"🔥 Serie wstępne – instrukcja" }), el("button", { class:"ghost", "aria-label":"Zamknij", onclick: close, text:"✕" })),
      el("p", { text:"Serie wstępne (W1, W2, W3) to rozgrzewka przed seriami roboczymi. Przygotowują stawy i technikę. Nie liczą się do wyników, rekordów ani rankingu." }),
      el("h3", { text:"Jak policzyć" }),
      el("p", {}, "Wpisz ciężar (albo wybierz gumę) w ", el("b", { text:"serii roboczej 1" }), ". Aplikacja sama wypełni W1, W2 i W3. Potem wpisujesz tylko powtórzenia."),
      el("h3", { text:"Ciężar – przykład: serie robocze 80 kg" }),
      ex("", [["W1", "20 kg (gryf) lub to, co ustawił trener", "5–6 powt."], ["W2", "47,5 kg (≈60%)", "3–4 powt."], ["W3", "65 kg (≈80%)", "1–2 powt."], ["1–3", "80 kg – serie robocze", "cel"]]),
      el("h3", { text:"Guma – przykład: serie robocze na zielonej" }),
      ex("", [["W1", "aktywacja łopatek / najmocniejsza guma", "6–8 powt."], ["W2", "mocniejsza guma (więcej pomocy)", "3–4 powt."], ["W3", "guma pośrednia", "1–2 powt."], ["1–3", "zielona – serie robocze", "cel"]]),
      el("p", { class:"small" }, "Im ", el("b", { text:"mocniejsza guma" }), ", tym łatwiej – dlatego rozgrzewka idzie od mocnej gumy do gumy roboczej."),
      el("h3", { text:"Podciąganie / dipy z ciężarem" }),
      el("p", { class:"small", text:"Rozgrzewka może być mieszana: guma → bez ciężaru → ok. 50% dociążenia. Przy każdej serii wstępnej przycisk „guma / kg” przełącza sposób." }),
      el("h3", { text:"Ważne" }),
      el("ul", { class:"small" }, el("li", { text:"Rozgrzewka ma być lekka – nie męcz się przed seriami roboczymi." }),
        el("li", { text:"Możesz zmienić ciężar w serii wstępnej ręcznie albo usunąć ją: „Zmień liczbę serii” → „− wstępna”." }),
        el("li", { text:"Nie wiesz, od czego zacząć? Zapytaj trenera." })),
      el("button", { class:"primary", style:"width:100%", onclick: close, text:"Rozumiem" })));
  document.body.append(box);
  const k = e => { if (e.key === "Escape"){ close(); document.removeEventListener("keydown", k); } }; document.addEventListener("keydown", k);
};
/* working sets reset to a new load (warm-ups without reps follow for kg) */
HZ.applyLoad = (ex, sets, load) => {
  for (const s of sets) if (!s.warmup) s.load = load;
  const warm = sets.filter(s => s.warmup);
  if ((ex.type === "kg" || ex.type === "band") && warm.every(s => s.reps == null)) HZ.warmupLoads(ex, warm.length, load).forEach((l, k) => { warm[k].load = l; });
};
/* untouched warm-ups (no manual load change, no reps yet) always follow the current settings */
HZ.refreshWarmups = (ex, sets) => {
  const warm = sets.filter(x => x.warmup); if (!warm.length) return;
  const work = sets.find(x => !x.warmup); const next = work ? (work.load === "" ? null : work.load) : null;
  const loads = HZ.warmupLoads(ex, warm.length, next);
  warm.forEach((x, k) => { if (!x.manual && x.reps == null) x.load = loads[k] ?? x.load; });
};
HZ.buildSets = (ex, nWarm, nWork, next) => [
  ...HZ.warmupLoads(ex, nWarm, next).map(load => ({ load, reps:null, rir:null, warmup:true })),
  ...Array.from({ length:nWork }, () => ({ load: ex.type === "band" ? (next || "") : (next ?? null), reps:null, rir:null })) ];
HZ.setText = (e, s) => HZ.isSec(e) && (s.load == null || s.load === "") && s.reps != null ? `${s.reps} s` : (s.load === HZ.SCAP ? "aktywacja×" + s.reps : (e.type === "band" || (typeof s.load === "string" && s.load !== "none") ? HZ.bandName(s.load) : e.type === "kg" ? (s.load === 0 ? "bez ciężaru" : HZ.fmtKg(s.load)) : (s.load ? "+" + HZ.fmtKg(s.load) : "MC")) + "×" + s.reps) + (HZ.isSec(e) && s.reps != null ? " s" : "");
HZ.setsText = (e, withRir = true) => {
  const warm = HZ.warmSets(e), work = (e.sets || []).filter(s => !s.warmup);
  const w = warm.length ? "wstępne: " + warm.map(s => HZ.setText(e, s)).join(", ") + " | " : "";
  return w + work.map(s => HZ.setText(e, s) + (withRir && s.rir != null ? ` R${s.rir}` : "")).join(" · ");
};

/* ---------- progress & chart ---------- */
const progSel = {}, progMetric = {};
HZ.progressView = (logs, title, key, rerender, po = {}) => {
  const { fmtDate, fmtKg, bandName, bandIdx, exById } = HZ;
  const sorted = [...logs].sort((a,b) => (a.date||"").localeCompare(b.date||""));
  if (!sorted.length) return [el("div", { class:"empty" }, el("h3", { text:"Tu pojawią się postępy" }), el("p", { class:"small", text:"Po pierwszym zapisanym treningu zobaczysz wykres dla każdego ćwiczenia i średnie zmęczenie." }))];
  const all = sorted.flatMap(l => l.entries || []);
  /* one chart per exercise: band, no band and added weight are put on ONE scale (effective kg), so a weaker band, no band or more weight all go UP */
  const exIds = [...new Set(all.map(e => e.exId))];
  const nameOf = id => (exById(id) || {}).name || (all.find(e => e.exId === id) || {}).exName || "Ćwiczenie";
  const fat = sorted.filter(l => l.fatigue != null);
  const avgF = fat.length ? fat.reduce((a,l) => a + l.fatigue, 0) / fat.length : null;
  const mainIds = [...new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId)))].filter(id => exIds.includes(id));
  const ALL = "__main";
  if (progSel[key] !== ALL && !exIds.includes(progSel[key])) progSel[key] = mainIds.length > 1 ? ALL : exIds[0];
  if (progSel[key] === ALL && mainIds.length < 2) progSel[key] = exIds[0];
  const cur = progSel[key];
  const exBase = exById(cur) || { id:cur };
  const out = [];   // chart first, "how much more" after it
  const lifts = HZ.liftsCard(sorted);
  const about = t => el("details", { class:"about" }, el("summary", { class:"small", text:"Co pokazuje ten wykres?" }), el("p", { class:"small muted", text:t }));
  const bands = S.config.bands || [], bw = Number(po.bw) > 0 ? Number(po.bw) : null, bwUse = bw || 75;
  const entries = cur === ALL ? [] : sorted.flatMap(l => (l.entries || []).filter(e => e.exId === cur).map(e0 => ({ l, e:HZ.workEntry(e0), raw:e0 }))).filter(x => x.e);
  const bwOf = id => HZ.isBwExercise(exById(id)) || all.some(e => e.exId === id && (e.type || "kg") === "band");
  const isBw = cur === ALL ? false : bwOf(cur);
  const secs = entries.some(x => HZ.isSec(x.e));
  const weighted = !secs && entries.some(x => ["kg", "band"].includes(x.e.type || "kg") && x.e.sets.some(s => s.load != null && s.load !== ""));
  /* effective kg of one set: body weight − band help (+ added weight); plain weight for barbell lifts */
  const assistOf = id => { if (id === "none") return 0; const b = bands.find(b => b.id === id); if (!b) return null; const kg = HZ.bandKgMid(b); return kg > 0 ? kg : (bands.length - bandIdx(id)) * 5; };
  const effOf = (e, st, bwx = isBw) => { const isBw = bwx, t = e.type || "kg";
    if (t === "band"){ const a = assistOf(st.load); return a == null ? null : Math.max(1, bwUse - a); }
    if (t === "kg" && typeof st.load === "number") return (isBw ? bwUse : 0) + st.load;
    if (t === "kg" && isBw && (st.load == null || st.load === "")) return bwUse;
    return null; };
  /* strength counts only heavy sets (1–5 reps): 10×10 on a light weight says little about strength; an exercise never done for ≤5 reps uses all sets */
  const HEAVY = 5, everHeavy = id => all.some(e => e.exId === id && (e.sets || []).some(st => !st.warmup && st.reps > 0 && st.reps <= HEAVY));
  /* shown WITHOUT body weight: barbell = load, pull-ups/dips = added kg (+) or band help (−) */
  const net = (v, bwx) => bwx ? v - bwUse : v;
  const sgn = (v, bwx) => bwx ? (v > 0 ? "+" : v < 0 ? "−" : "") + fmtKg(Math.abs(v)) : fmtKg(v);
  const strOf = (e, bwx, heavyOnly) => { let best = null;
    for (const st of e.sets){ if (!(st.reps > 0) || (heavyOnly && st.reps > HEAVY)) continue; const f = effOf(e, st, bwx); if (f == null) continue;
      const v = HZ.e1rm(f, Math.min(st.reps, heavyOnly ? HEAVY : 12)); if (!best || v > best.v) best = { v, st }; }
    return best ? { y:Math.round(net(best.v, bwx) * 2) / 2, st:best.st } : null; };
  const loadTxt = (e, st) => (e.type || "kg") === "band" ? (st.load === "none" ? "bez gumy" : "guma " + bandName(st.load).toLowerCase()) : isBw ? (st.load > 0 ? `+${fmtKg(st.load)} kg` : "masa ciała") : `${fmtKg(st.load)} kg`;
  /* overall: sum of the main lifts' strength (estimated 1-rep max); a lift not done that day keeps its last value */
  if (cur === ALL){
    const r05 = v => Math.round(v * 2) / 2;
    const last = {}, first = {}, ptsA = [];
    for (const l of sorted){ let touched = false;
      for (const e0 of l.entries || []){ if (!mainIds.includes(e0.exId)) continue; const e = HZ.workEntry(e0); if (!e || HZ.isSec(e)) continue;
        const b = strOf(e, bwOf(e0.exId), everHeavy(e0.exId)); if (!b) continue;
        last[e0.exId] = b.y; if (first[e0.exId] == null) first[e0.exId] = b.y; touched = true; }
      if (touched && Object.keys(last).length) ptsA.push({ x:l.date, y:r05(Object.values(last).reduce((a, b) => a + b, 0)),
        label:`${fmtDate(l.date)}: razem ${fmtKg(r05(Object.values(last).reduce((a, b) => a + b, 0)))} kg · ` + mainIds.filter(id => last[id] != null).map(id => `${nameOf(id)} ${sgn(last[id], bwOf(id))}`).join(", "), fatigue:l.fatigue }); }
    const sel = el("select", { id:"prog-" + key, "aria-label":"Ćwiczenie", onchange(e){ progSel[key] = e.target.value; rerender(); } },
      el("option", { value:ALL, text:"⭐ Wszystkie boje główne" }), exIds.map(id => el("option", { value:id, text:nameOf(id) })));
    sel.value = ALL;
    const chips = el("div", { class:"lift-chips" }, mainIds.filter(id => last[id] != null).map(id => { const d = last[id] - first[id];
      return el("button", { type:"button", class:"lift-chip " + (d > 0 ? "up" : d < 0 ? "down" : ""), onclick(){ progSel[key] = id; rerender(); } },
        el("b", { text:nameOf(id) }), el("span", { text:`${sgn(last[id], bwOf(id))} kg` }), el("small", { text: d ? `${d > 0 ? "+" : "−"}${fmtKg(Math.abs(d))} kg` + (first[id] > 0 && !bwOf(id) ? ` (${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) / first[id] * 100)}%)` : "") : "bez zmian" })); }));
    out.push(el("div", { class:"card" },
      el("div", { class:"chart-head" }, el("h2", { text:"Wykres postępu" }), sel),
      about(`Siła razem = suma siły z bojów głównych (${mainIds.map(nameOf).join(", ")}), bez masy ciała: przy podciąganiu i dipach liczy się dociążenie (+) albo pomoc gumy (−). Liczą się tylko ciężkie serie 1–5 powtórzeń. Bój, którego danego dnia nie było, liczy się z ostatniego wyniku.`),
      compareRow(ptsA, { type:"kg", noPct: mainIds.some(bwOf) }),
      ptsA.length ? HZ.lineChart(ptsA, { fmt:v => fmtKg(v) }) : el("p", { class:"muted", text:"Brak danych." }),
      el("span", { class:"small muted", text:"Stuknij bój, żeby zobaczyć jego wykres:" }), chips));
    if (lifts) out.push(lifts);
    return out;
  }
  const metrics = weighted ? [["str", "Siła"], ["load", isBw ? "Ciężar / guma" : "Ciężar"], ["reps", "Powtórzenia"]] : [["reps", secs ? "Czas" : "Powtórzenia"]];
  if (!metrics.some(m => m[0] === progMetric[key])) progMetric[key] = metrics[0][0];
  const metric = progMetric[key], r05 = v => Math.round(v * 2) / 2, heavy = everHeavy(cur);
  const pts = [];
  for (const { l, e } of entries){
    const sets = e.sets.filter(st => st.reps > 0); if (!sets.length) continue;
    const repsTxt = sets.map(st => st.reps).join("/");
    if (metric === "reps" && !weighted){ const y = secs ? Math.max(...sets.map(st => st.reps)) : sets.reduce((a, st) => a + st.reps, 0);
      pts.push({ x:l.date, y, label:`${fmtDate(l.date)}: ${secs ? `najdłużej ${y} s (${repsTxt} s)` : `${y} powt. łącznie (${repsTxt})`}`, fatigue:l.fatigue }); continue; }
    const withEff = sets.map(st => ({ st, eff:effOf(e, st) })).filter(x => x.eff != null); if (!withEff.length) continue;
    const top = withEff.reduce((a, b) => b.eff > a.eff || (b.eff === a.eff && b.st.reps > a.st.reps) ? b : a);
    const desc = `${loadTxt(e, top.st)} × ${repsTxt}`;
    if (metric === "str"){ const b = strOf(e, isBw, heavy); if (!b) continue;
      pts.push({ x:l.date, y:b.y, label:`${fmtDate(l.date)}: ${desc} → siła ${sgn(b.y, isBw)} kg`, fatigue:l.fatigue }); }
    else if (metric === "load") pts.push({ x:l.date, y:r05(net(top.eff, isBw)), label:`${fmtDate(l.date)}: ${loadTxt(e, top.st)} · ${repsTxt}`, fatigue:l.fatigue });
    else { /* reps on the heaviest load of the day; a new load starts a new piece of the line, so fewer reps on more weight is not a drop */
      const reps = Math.max(...withEff.filter(x => x.eff === top.eff).map(x => x.st.reps)), seg = r05(top.eff), prev = pts[pts.length - 1];
      const mark = prev && prev.seg !== seg ? (seg > prev.seg ? "▲ " : "▼ ") + loadTxt(e, top.st) : !prev ? loadTxt(e, top.st) : null;
      pts.push({ x:l.date, y:reps, seg, mark, label:`${fmtDate(l.date)}: ${reps} powt. na ${loadTxt(e, top.st)} (${repsTxt})`, fatigue:l.fatigue }); }
  }
  const sel = el("select", { id:"prog-" + key, "aria-label":"Ćwiczenie", onchange(e){ progSel[key] = e.target.value; rerender(); } },
    mainIds.length > 1 ? el("option", { value:ALL, text:"⭐ Wszystkie boje główne" }) : null, exIds.map(id => el("option", { value:id, text:nameOf(id) })));
  sel.value = cur;
  const bwNote = isBw ? " Bez masy ciała: dociążenie to plus, pomoc gumy to minus (np. zielona −20 kg), bez gumy = 0." : "";
  const yLabel = metric === "str" ? `Siła = szacowany ciężar na 1 powtórzenie, liczony tylko z ciężkich serii (1–5 powtórzeń)${heavy ? "" : " – tu nie było jeszcze serii do 5 powtórzeń, więc liczą się wszystkie"}. Rośnie, gdy dokładasz ciężar, bierzesz słabszą gumę albo robisz więcej powtórzeń w tych seriach.${bwNote}`
    : metric === "load" ? (isBw ? `Najcięższa seria w treningu. Słabsza guma, brak gumy i dociążenie = wykres w górę.${bwNote}` : "Najcięższa seria w treningu (kg).")
    : weighted ? "Najwięcej powtórzeń w serii na najcięższym ciężarze danego dnia. Gdy zmieniasz ciężar lub gumę, linia zaczyna się od nowa (▲ = cięższy), więc mniej powtórzeń na większym ciężarze to nie spadek."
    : secs ? "Najdłuższa seria (sekundy)." : "Powtórzenia łącznie w seriach roboczych.";
  const rirCol = sorted.some(l => (l.entries || []).some(e => e.exId === cur && e.sets.some(x => x.rir != null)));
  const rows = [...sorted].reverse().flatMap(l => (l.entries || []).filter(e => e.exId === cur).map(e => el("tr", {},
    el("td", { text: fmtDate(l.date) + (l.own ? " (własny)" : "") }),
    el("td", { text: HZ.setsText(e, false) }),
    rirCol ? el("td", { text: e.sets.filter(s => !s.warmup).map(s => s.rir ?? "–").join("/") }) : null,
    el("td", { text: l.fatigue ?? "–" }))));
  const fmtY = metric === "reps" ? v => String(Math.round(v)) + (secs ? " s" : "") : v => sgn(v, isBw);
  out.push(el("div", { class:"card" },
    el("div", { class:"chart-head" }, el("h2", { text:"Wykres postępu" }), sel),
    metrics.length > 1 ? el("div", { class:"modes", role:"group", "aria-label":"Co pokazać na wykresie" },
      metrics.map(([m, t]) => el("button", { type:"button", "aria-pressed":String(metric === m), onclick(){ progMetric[key] = m; rerender(); }, text:t }))) : null,
    about(yLabel),
    compareRow(pts, metric === "reps" ? { type:"reps", secs } : { type:"kg", noPct:isBw }),
    pts.length ? HZ.lineChart(pts, { fmt:fmtY }) : el("p", { class:"muted", text:"Brak danych." }),
    HZ.fold("tbl-" + key, `Wszystkie serie (${rows.length})`, "", () => el("div", { class:"tablewrap" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text:"Data" }), el("th", { text:"Serie" }), rirCol ? el("th", { text:"RIR" }) : null, el("th", { text:"Zmęcz." }))),
      el("tbody", {}, rows))), rerender, { cls:"flat" })));
  if (lifts) out.push(lifts);
  return out;
};
/* last vs previous vs first workout, for the selected exercise */
function compareRow(pts, ex){
  if (pts.length < 2) return pts.length ? el("p", { class:"small muted", text:"Po kolejnym treningu zobaczysz tu porównanie z poprzednim." }) : null;
  const last = pts[pts.length - 1], prev = pts[pts.length - 2], first = pts[0];
  const sign = v => (v > 0 ? "+" : v < 0 ? "−" : "±") ;
  const fmt = (a, b) => {
    const d = a.y - b.y;
    if (ex.type === "reps" && a.seg != null && b.seg != null && a.seg !== b.seg) return a.seg > b.seg ? `▲ cięższy (+${HZ.fmtKg(a.seg - b.seg)} kg)` : `▼ lżejszy (−${HZ.fmtKg(b.seg - a.seg)} kg)`;
    if (ex.type === "reps") return `${sign(d)}${Math.abs(d)}${ex.secs ? " s" : " powt."}` + (b.y > 0 && d ? ` (${sign(d)}${Math.round(Math.abs(d) / b.y * 100)}%)` : "");
    if (ex.type === "kg") return `${sign(d)}${HZ.fmtKg(Math.abs(d))} kg` + (b.y > 0 && d && !ex.noPct ? ` (${sign(d)}${Math.round(Math.abs(d) / b.y * 100)}%)` : "");
    return d === 0 ? "ta sama guma" : `${Math.abs(d)} ${d > 0 ? "słabsz" : "mocniejsz"}${Math.abs(d) === 1 ? "a guma" : "e gumy"}`;
  };
  const cls = (a, b) => { const d = a.seg != null && b.seg != null && a.seg !== b.seg ? a.seg - b.seg : a.y - b.y; return d > 0 ? "up" : d < 0 ? "down" : ""; };
  const tile = (label, a, b) => el("div", { class:"stat cmp " + cls(a, b) }, el("span", { class:"eyebrow", text:label }), el("span", { class:"v", style:"font-size:1.3rem", text:fmt(a, b) }), el("span", { class:"small muted", text:`${HZ.fmtDate(b.x)} → ${HZ.fmtDate(a.x)}` }));
  return el("div", { class:"grid2" }, tile("Od poprzedniego", last, prev), tile("Od pierwszego", last, first));
}
function niceStep(raw){ const p = Math.pow(10, Math.floor(Math.log10(raw || 1))); const f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
HZ.lineChart = (pts, { ticks, fmt }) => {
  const hasSeg = pts.some(p => p.seg != null);
  const W = 360, H = 190, L = ticks ? 74 : 40, R = 14, T = 14, B = 26;
  const ys = pts.map(p => p.y); let lo = Math.min(...ys), hi = Math.max(...ys);
  if (ticks){ lo = 0; hi = Math.max(1, ticks.length - 1); } else { const pad = (hi - lo) * 0.15 || Math.max(1, Math.abs(hi) * 0.1); lo = lo < 0 ? lo - pad : Math.max(0, lo - pad); hi = hi + pad; }
  if (hi === lo) hi = lo + 1;
  const x = i => pts.length === 1 ? (L + (W - R)) / 2 : L + i * (W - L - R) / (pts.length - 1);
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const tickVals = ticks || (() => { const step = niceStep((hi - lo) / 4); const o = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) o.push({ v, t:fmt(v) }); return o; })();
  const font = { "font-size":11, fill:"var(--muted)", "font-family":"system-ui, sans-serif" };
  const svg = sv("svg", { class:"chart", viewBox:`0 0 ${W} ${H}`, role:"img", "aria-label":"Wykres postępu" },
    tickVals.map(t => sv("g", {}, sv("line", { x1:L, x2:W-R, y1:y(t.v), y2:y(t.v), stroke:"var(--line)", "stroke-width":1 }), sv("text", { x:L-6, y:y(t.v)+4, "text-anchor":"end", ...font }, t.t))),
    pts.length > 1 && !hasSeg ? sv("path", { d:`M${x(0)},${H-B} ` + pts.map((p,i) => `L${x(i)},${y(p.y)}`).join(" ") + ` L${x(pts.length-1)},${H-B} Z`, fill:"var(--accent)", "fill-opacity":0.1, stroke:"none" }) : null,
    pts.length > 1 ? sv("path", { d:pts.map((p,i) => `${i && (!hasSeg || pts[i-1].seg === p.seg) ? "L" : "M"}${x(i)},${y(p.y)}`).join(" "), fill:"none", stroke:"var(--accent)", "stroke-width":2, "stroke-linejoin":"round" }) : null,
    hasSeg ? pts.map((p,i) => i && pts[i-1].seg !== p.seg ? sv("line", { x1:(x(i-1) + x(i)) / 2, x2:(x(i-1) + x(i)) / 2, y1:T, y2:H-B, stroke:"var(--muted)", "stroke-width":1, "stroke-dasharray":"3 3", opacity:.6 }) : null) : null,
    hasSeg ? pts.map((p,i) => p.mark ? sv("text", { x:x(i), y:H - B - 4, "text-anchor": i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle", "font-size":9.5, "font-weight":700, fill: p.mark.startsWith("▼") ? "var(--muted)" : "var(--accent)", "font-family":"system-ui, sans-serif" }, p.mark) : null) : null,
    !ticks && pts.length <= 10 ? pts.map((p,i) => sv("text", { x:x(i), y:y(p.y) - 9, "text-anchor": i === 0 && pts.length > 1 ? "start" : i === pts.length - 1 && pts.length > 1 ? "end" : "middle", "font-size":11, "font-weight":600, fill:"var(--ink)", "font-family":"system-ui, sans-serif" }, fmt(p.y))) : null,
    pts.map((p,i) => sv("circle", { cx:x(i), cy:y(p.y), r: i === pts.length-1 ? 5 : 3.5, fill: i === pts.length-1 ? "var(--accent)" : "var(--surface)", stroke:"var(--accent)", "stroke-width":2 })),
    sv("text", { x:L, y:H-6, ...font }, HZ.fmtDate(pts[0].x)),
    pts.length > 1 ? sv("text", { x:W-R, y:H-6, "text-anchor":"end", ...font }, HZ.fmtDate(pts[pts.length-1].x)) : null);
  const tt = el("div", { class:"tt", hidden:true });
  const box = el("div", { class:"chartbox" }, svg, tt);
  const move = ev => { const r = svg.getBoundingClientRect(); const sx = (ev.clientX - r.left) * W / r.width; let bi = 0, bd = 1e9;
    pts.forEach((p,i) => { const dd = Math.abs(x(i) - sx); if (dd < bd){ bd = dd; bi = i; } });
    const p = pts[bi]; tt.textContent = p.label + (p.fatigue != null ? ` · zmęcz. ${p.fatigue}/10` : ""); tt.hidden = false;
    tt.style.left = (x(bi) * r.width / W) + "px"; tt.style.top = (y(p.y) * r.height / H) + "px"; };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", () => { tt.hidden = true; });
  return box;
};

/* ---------- stats & ranking ----------
   Two separate boards:
   - general (points): rewards showing up — 10 per group workout, +5 for each Friday that continues a streak. Weights don't matter.
   - strength: 5 per personal record + average % progress of top working weight. */
HZ.POINTS = { workout:10, streak:1, streakMax:10, pr:5 };
/* streak bonus grows with the run: 2nd class in a row +1, 3rd +2, 4th +3 … capped at +10 (from the 11th), a missed class starts again */
HZ.streakBonus = n => n >= 2 ? Math.min(n - 1, HZ.POINTS.streakMax) * HZ.POINTS.streak : 0;
/* Postęp points (balanced, so steady work counts even without a record every week):
   weight record 5 (only credible or trainer-approved), rep record at the best weight 2, training with the plan done 3, + progress % (max 30) */
HZ.PTS = { pr:5, repPr:2, plan:3, progressCap:30 };
HZ.PROG_FROM = "2027-01-01";   // from this day: Postęp counts reps in total (5/4/4 → 5/5/5) and plates rotate
HZ.CALIB = 1;   // the first session only sets the starting point
HZ.STEP_CAP = 5;   // Postęp: max +5% counted per further session with an exercise (finding the weight can't win the table)
/* estimated one-rep max (Epley); reps above 12 are capped because the estimate gets unreliable */
HZ.e1rm = (load, reps) => load > 0 && reps > 0 ? Math.round(load * (1 + Math.min(reps, 12) / 30) * 10) / 10 : 0;
/* a weight record is credible when the jump over the previous best is small; bigger jumps wait for the trainer */
HZ.recordLimit = (ex, prev) => Math.max(2 * HZ.incRange(ex || {})[1], prev * 0.1);
HZ.apprOpts = () => { const f = (S.config && S.config.features) || {}; return { approveSince: f.approve ? (f.approveSince || "0000") : null }; };
HZ.computeStats = (logs, appr = {}, opts = {}) => {
  const from = opts.from || null, to = opts.to || null, inRange = d => (!from || (d || "") >= from) && (!to || (d || "") < to);
  const sorted = [...logs].sort((a,b) => (a.date||"").localeCompare(b.date||"") || (a.saved_at||"").localeCompare(b.saved_at||""));
  const attendedAll = new Set(logs.filter(l => l.workout_id && !l.own).map(l => l.workout_id));
  const attended = new Set(logs.filter(l => l.workout_id && !l.own && inRange(l.date)).map(l => l.workout_id));
  /* a season starts from zero: the streak (and its bonus) only counts classes inside the season */
  const today = HZ.todayISO(); const pastAll = HZ.sortedWorkouts().filter(w => w.date <= today && (!opts.season || !from || w.date >= from)); const past = pastAll.filter(w => inRange(w.date));
  // general points: attendance + streak bonus (inside the period)
  let bonus = 0, firstIdx = -1, runB = 0;
  // the run counts across months (a December streak can start in November); points go to the period of each class
  pastAll.forEach(w => { if (attendedAll.has(w.id)){ runB++; if (inRange(w.date)) bonus += HZ.streakBonus(runB); } else if (w.date !== today) runB = 0; });
  past.forEach((w, i) => { if (firstIdx < 0 && attended.has(w.id)) firstIdx = i; });
  let run = 0, longest = 0;
  pastAll.forEach(w => { if (attendedAll.has(w.id)){ run++; longest = Math.max(longest, run); } else if (w.date !== today) run = 0; });
  let streak = 0;
  for (let i = pastAll.length - 1; i >= 0; i--){ if (attendedAll.has(pastAll[i].id)) streak++; else if (pastAll[i].date === today) continue; else break; }
  const pastAttended = past.filter(w => attended.has(w.id)).length;
  const possible = firstIdx < 0 ? 0 : past.length - firstIdx - (past.length && past[past.length-1].date === today && !attended.has(past[past.length-1].id) ? 1 : 0);
  const attendancePct = possible > 0 ? Math.round(pastAttended / possible * 100) : null;   // counted from the person's first training, not from the club's first
  /* records (working sets only)
     - calibration: the first HZ.CALIB sessions of an exercise are for finding the weight – no records, no progress; the best of them is the start
     - weight exercises: a record is a higher estimated max (1RM, Epley), so 60×10 beats 65×5 and more reps on the same weight count too
     - after calibration a big jump still waits for the trainer (or every record, if approval is on) */
  const best = {}, bestReps = {}, bestLoad = {}, first = {}, records = {}, bests = {}, pending = [], nSess = {}, bestsIn = {}, bandIn = {};
  const ref = opts.bw > 0 ? opts.bw : 75;   // body weight used for pull-ups/dips (75 kg if unknown – it's only compared with the same person)
  const pS = {}, pFirst = {}, pBest = {}, pBefore = {}, pIn = {}, pnIn = {}, pFirstIn = {};
  const bTop = {}, bReps = {}, bSets = {}, bCount = {};   // "pobicia": per exercise – heaviest effective load so far, best reps on each load, how many times the person beat themselves (in the period)
  let prs = 0, repPrs = 0, volume = 0, strength = 0;
  const since = opts.approveSince !== undefined ? opts.approveSince : HZ.apprOpts().approveSince;
  for (const l of sorted){
    const here = inRange(l.date); let hits = 0, planned = 0;
    for (const e0 of (l.entries || [])){
      const e = HZ.workEntry(e0); if (!e) continue;
      const done = e.sets.filter(x => (x.reps || 0) > 0); if (!done.length) continue;
      planned++; if (HZ.judge(e).hit) hits++;
      const t = e.type || "kg", k = e.exId + "|" + t, ex = HZ.exById(e.exId), bwEx = HZ.isBwExercise(ex);
      let v, reps, label, top = null;
      if (t === "kg"){ top = Math.max(...done.map(x => Number(x.load) || 0)); reps = Math.max(...done.filter(x => (Number(x.load) || 0) === top).map(x => x.reps || 0));
        label = (top === 0 ? "bez ciężaru" : `${HZ.fmtKg(top)} kg`) + ` × ${reps}`;
        if (bwEx) v = top;   // pull-ups / dips: added weight (reps on the same weight = rep record)
        else v = top;
        if (here) volume += done.reduce((a,x) => a + (Number(x.load) || 0) * (x.reps || 0), 0); }
      else if (t === "band"){ const ld = HZ.workLoad(e); v = ld === "none" ? S.config.bands.length : HZ.bandIdx(ld); if (v < 0) continue; reps = Math.max(...done.map(x => x.reps || 0)); label = (ld === "none" ? "bez gumy" : HZ.bandFull(ld)) + ` × ${reps}`; }
      else { v = done.reduce((a,x) => a + (x.reps || 0), 0); reps = 0; label = `${v} powt. łącznie`; }
      const rec = { exId:e.exId, type:t, name:e.exName, label, date:l.date };
      const n = nSess[k] = (nSess[k] || 0) + 1;
      let accepted = true;
      if (n <= HZ.CALIB){   // calibration: just remember the best
        if (!(k in best) || v > best[k] || (v === best[k] && reps > bestReps[k])){ best[k] = v; bestReps[k] = reps; bestLoad[k] = top; records[k] = rec; }
        if (n === HZ.CALIB) first[k] = best[k];
      }
      else if (v > best[k]){
        const a = ((appr[l.id] || {}).items || {})[e.stationId];
        const lim = HZ.recordLimit(ex, best[k]);
        const needs = t === "kg" && a !== "ok" && (a === "no" || (since && (l.date || "") >= since) || v - best[k] > lim);
        if (needs){ accepted = false; if (a !== "no") pending.push({ logId:l.id, stationId:e.stationId, exId:e.exId, name:e.exName, date:l.date, from:bestLoad[k] ?? 0, to:top ?? v, reps,
            reason: v - best[k] > lim ? "duży skok" : "do zatwierdzenia" }); }
        else { prs++; best[k] = v; bestReps[k] = reps; bestLoad[k] = top; records[k] = rec; if (here) strength += HZ.PTS.pr; }
      }
      else if (v === best[k] && reps > bestReps[k] && t !== "bw"){ bestReps[k] = reps; repPrs++; records[k] = rec; if (here) strength += HZ.PTS.repPr; }
      // comparable strength per exercise for the "Postęp" table (estimated max; pull-ups/dips: body weight ± added load or band help)
      { const a2 = ((appr[l.id] || {}).items || {})[e.stationId]; let cv = null;
        if (a2 !== "no" && accepted){
          if (t === "kg") cv = Math.max(...done.map(x => HZ.e1rm((bwEx ? ref : 0) + (Number(x.load) || 0), x.reps)));
          else if (t === "band" && bwEx){ const ld = HZ.workLoad(e), bs = S.config.bands, bb = bs.find(b => b.id === ld); const eff = Math.max(1, ref - (ld === "none" || !bb ? 0 : HZ.bandKgMid(bb)));
            cv = HZ.e1rm(eff, Math.max(...done.map(x => x.reps || 0))); } }
        /* Postęp = how many times you beat yourself: a heavier load (or weaker band) than ever, or more reps on your heaviest load.
           The size of the jump doesn't matter, so +2,5 kg at 140 kg counts like +10 kg at 40 kg. Jumps waiting for the trainer don't count yet. */
        if (cv > 0 && (t === "kg" || (t === "band" && bwEx))){ const id = e.exId; let eff, rp;
          if (t === "kg"){ eff = (bwEx ? ref : 0) + top; rp = reps; }
          else { const ld = HZ.workLoad(e), bb = S.config.bands.find(b => b.id === ld); eff = Math.max(1, ref - (ld === "none" || !bb ? 0 : HZ.bandKgMid(bb))); rp = reps; }
          eff = Math.round(eff * 10) / 10; const rk = id + "|" + eff;
          // reps of the sets done with that load (best first); compared on the planned number of sets, so extra sets don't give a point
          const ldW = t === "kg" ? top : HZ.workLoad(e), cur = { n:e.targetSets || e.sets.length, r:done.filter(x => t === "kg" ? (Number(x.load) || 0) === ldW : x.load === ldW).map(x => x.reps || 0).sort((a, b) => b - a) };
          const moreReps = (l.date || "") >= HZ.PROG_FROM ? (bSets[rk] || []).every(o => { const n = Math.min(cur.n, o.n), sum = r => r.slice(0, n).reduce((a, v) => a + v, 0); return sum(cur.r) > sum(o.r); }) : rp > (bReps[rk] || 0);
          (bSets[rk] = bSets[rk] || []).push(cur);
          if (bTop[id] != null && (eff > bTop[id] || (eff === bTop[id] && moreReps)) && here) bCount[id] = (bCount[id] || 0) + 1;
          bTop[id] = Math.max(bTop[id] ?? 0, eff); bReps[rk] = Math.max(bReps[rk] || 0, rp); }
        if (cv > 0){ const id = e.exId; pS[id] = (pS[id] || 0) + 1; if (pFirst[id] == null) pFirst[id] = cv; pBest[id] = Math.max(pBest[id] || 0, cv);
          if (from){ if ((l.date || "") >= from){ pnIn[id] = (pnIn[id] || 0) + 1; if (pFirstIn[id] == null) pFirstIn[id] = cv; pIn[id] = Math.max(pIn[id] || 0, cv); }
            else pBefore[id] = Math.max(pBefore[id] || 0, cv); } } }
      // heaviest working weight for the strength ranking; body-weight exercises count from 0 kg = body weight only
      if (accepted && t === "kg" && (top > 0 || (top === 0 && bwEx))){ bests[e.exId] = Math.max(bests[e.exId] ?? 0, top); if (here) bestsIn[e.exId] = Math.max(bestsIn[e.exId] ?? 0, top); }
      if (here && t === "band" && HZ.isBwExercise(ex)){ const ld = HZ.workLoad(e), bi = ld === "none" ? S.config.bands.length : HZ.bandIdx(ld); if (bi >= 0) bandIn[e.exId] = Math.max(bandIn[e.exId] ?? -1, bi); }
    }
    if (here && !l.own && planned && hits / planned >= 0.8) strength += HZ.PTS.plan;
  }
  const calibrating = Object.entries(nSess).filter(([, n]) => n < HZ.CALIB).map(([k, n]) => ({ exId:k.split("|")[0], name:(HZ.exById(k.split("|")[0]) || {}).name || "", n }));
  // band-assisted body-weight exercises: lightest band reached = least help in kg (for % of body weight)
  const assist = {};
  for (const k of Object.keys(best).filter(x => x.endsWith("|band"))){ const id = k.split("|")[0]; if (!HZ.isBwExercise(HZ.exById(id))) continue;
    const bs = S.config.bands, i = best[k]; assist[id] = i >= bs.length ? 0 : Math.round(HZ.bandKgMid(bs[i]) * 10) / 10; }
  const assistIn = {};
  for (const [id, i] of Object.entries(bandIn)){ const bs = S.config.bands; assistIn[id] = i >= bs.length ? 0 : Math.round(HZ.bandKgMid(bs[i]) * 10) / 10; }
  /* Postęp: each person compared only with themselves – average % gain of the estimated max (weight + reps) in the main lifts.
     All time: from the first session to the best one. Month: best this month vs best before this month (or the first session of the month).
     At most +10% counts per further session with an exercise, so a big jump while still finding the weight can't win the table. */
  const mainIds = new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId)));
  const ids = Object.keys(pS); const useIds = ids.some(id => mainIds.has(id)) ? ids.filter(id => mainIds.has(id)) : ids;
  const gains = useIds.map(id => {
    if (from){ if (!pnIn[id]) return null; const prev = pBefore[id], base = prev || (pnIn[id] >= 2 ? pFirstIn[id] : null); if (!base) return null;
      const steps = prev ? pnIn[id] : pnIn[id] - 1; return Math.max(0, Math.min((pIn[id] - base) / base * 100, HZ.STEP_CAP * steps)); }   // no record beaten this month = 0%, never minus
    if (pS[id] < 2) return null; return Math.min((pBest[id] - pFirst[id]) / pFirst[id] * 100, HZ.STEP_CAP * (pS[id] - 1)); }).filter(x => x != null);
  const progress = gains.length ? Math.round(gains.reduce((a, b) => a + b, 0) / gains.length * 10) / 10 : null;
  const beats = useIds.reduce((a, id) => a + (bCount[id] || 0), 0);
  if (!from) strength += Math.max(0, Math.min(HZ.PTS.progressCap, Math.round(progress || 0)));
  return {
    workouts:attended.size, streak, longest, prs, repPrs, progress, beats, volume: Math.round(volume),
    points: attended.size * HZ.POINTS.workout + bonus, strength,
    attendancePct, attendedN:pastAttended, possibleN:possible, records: Object.values(records), bests, assist, bestsIn, assistIn, pending, calibrating
  };
};
/* entries the trainer rejected don't drive the next suggestion */
HZ.dropRejected = (logs, appr = {}) => logs.map(l => { const it = (appr[l.id] || {}).items; if (!it) return l;
  const entries = (l.entries || []).filter(e => it[e.stationId] !== "no"); return entries.length === (l.entries || []).length ? l : { ...l, entries }; });
/* active trainer plan for an exercise (set after the client's last session with it) -> shown instead of the system tip */
HZ.trainerTip = (plan, logs, exId, mode) => {
  const it = plan && plan[exId]; if (!it || it.load == null || (it.type || "kg") !== mode) return null;
  const last = logs.filter(l => (l.entries || []).some(e => e.exId === exId)).map(l => l.saved_at || l.date || "").sort().pop() || "";
  if (!it.keep && last > (it.at || "")) return null;
  const what = HZ.fmtLoad(mode, it.load) + (it.reps ? ` × ${it.reps}` : "");
  return { kind:"plan", title:`Trener zaleca: ${what}`, text: it.keep ? "Serie ustalone przez trenera – obowiązują, dopóki trener ich nie zmieni." : it.src === "system" ? "Trener zatwierdził podpowiedź na ten trening." : "Ciężar i powtórzenia ustalone przez trenera na ten trening.",
    next:it.load, reps:it.reps || null, base:null };
};
/* individual progression set by the trainer (feature "custom"): faster = bigger jumps, slower = smallest jump only */
HZ.progEx = (ex, prog) => { if (!ex || !prog || prog === "std") return ex; const [lo, hi] = HZ.incRange(ex);
  return prog === "fast" ? { ...ex, incMin:hi, incMax:hi * 2 } : { ...ex, incMin:lo, incMax:lo }; };
HZ.monthKey = () => HZ.todayISO().slice(0, 7);
HZ.monthName = k => { const [y, m] = (k || HZ.monthKey()).split("-"); return ["styczeń","luty","marzec","kwiecień","maj","czerwiec","lipiec","sierpień","wrzesień","październik","listopad","grudzień"][Number(m) - 1] + " " + y; };
/* full ranking row: all-time + this month */
HZ.RANK_V = 13;
/* trainer: recalculate (and save) the ranking rows of everyone who agreed, from all their trainings; returns the fresh rows */
HZ.rebuildRanking = async ({ users, logs, appr }) => {
  const r = await HZ.api.ranking(); const rows = (r && r.data) || [];
  const admins = new Set(users.filter(u => u.is_admin).map(u => u.id));
  const clients = users.filter(u => !u.is_admin), consent = new Set(clients.filter(c => c.consent && c.consent.ranking).map(c => c.id));
  const drop = rows.filter(x => admins.has(x.id) || !consent.has(x.id));   // trainers and people without consent are not ranked
  for (const x of drop) await HZ.api.deleteRanking(x.id);
  const byId = new Map(rows.filter(x => !drop.includes(x)).map(x => [x.id, x])); let denied = false;
  for (const c of clients.filter(c => consent.has(c.id))){
    const mine = logs.filter(l => l.user_id === c.id); if (!mine.length) continue;
    const old = byId.get(c.id) || {};
    const row = { name:c.name || "", ...(c.photo ? { photo:c.photo } : {}), ...HZ.rankFull(mine, appr || {}, c.consent.health ? c.bodyweight : null, c.birthYear, c.sex), hidden: old.hidden === true };
    const { updatedAt, id, ...prev } = old;
    byId.set(c.id, { id:c.id, ...row });   // the trainer always sees freshly calculated results
    if (JSON.stringify(prev) === JSON.stringify(row)) continue;
    const w = await HZ.api.saveRanking(c.id, { ...row, updatedAt:new Date().toISOString() }); if (w.error) denied = true;
  }
  return { rows:[...byId.values()], denied, error: r && r.error };
};   // version of the ranking formula (rows from older app versions get recalculated by the trainer panel)
/* best set per exercise, as a short label for the profile others see ("+20 kg × 5", "fioletowa × 6", "bez gumy × 8", "45 s") */
HZ.topSets = (logs, appr) => { const best = {};
  for (const l of logs || []) for (const e of l.entries || []){ const ex = HZ.exById(e.exId); if (!ex) continue; const t = e.type || "kg", sec = HZ.isSec(e);
    for (const s of e.sets || []){ if (s.warmup || !(s.reps > 0)) continue; let score, label;
      if (t === "kg" && typeof s.load === "number"){ const bwEx = ex.bwBased || ex.type === "band"; score = 1e4 + s.load * 100 + s.reps;
        label = (bwEx ? (s.load > 0 ? `+${HZ.fmtKg(s.load)} kg` : "masa ciała") : `${HZ.fmtKg(s.load)} kg`) + ` × ${s.reps}${sec ? " s" : ""}`; }
      else if (t === "band"){ const rk = s.load === "none" ? S.config.bands.length : HZ.bandIdx(s.load); if (rk < 0) continue; score = rk * 1000 + s.reps;
        label = `${s.load === "none" ? "bez gumy" : "guma " + HZ.bandName(s.load).toLowerCase()} × ${s.reps}${sec ? " s" : ""}`; }
      else { score = s.reps; label = sec ? `${s.reps} s` : `${s.reps} powt.`; }
      const k = e.exId; if (!best[k] || score > best[k].score) best[k] = { score, label }; } }
  return Object.fromEntries(Object.entries(best).slice(0, 30).map(([k, v]) => [k, v.label.slice(0, 32)])); };
/* seasons: the table starts from zero each season, but every earlier result is remembered (no new calibration, records compared with the whole history) */
HZ.SEASONS = [{ n:1, from:"2026-10-02", to:"2026-12-04", podium:["Michał", "Przemek", "Łukasz S."], note:"3. miejsce: Łukasz S. – za start w zawodach na żywo." }];
HZ.SEASON = { n:2, start:"2026-12-18" };
HZ.seasonLabel = () => `Sezon ${HZ.SEASON.n}`;
HZ.rankFull = (logs, appr, bw, birthYear, sex, since = HZ.SEASON.start) => {
  // no body weight / sex entered: still ranked, with an estimate (average body weight, mean of both GL formulas), marked with *
  const est = !(bw > 0) || !HZ.GL[sex], bwUse = bw > 0 ? bw : sex === "K" ? 65 : sex === "M" ? 80 : 75;
  const all = HZ.computeStats(logs, appr, { bw:bwUse, from:since, season:true }), k = HZ.monthKey(), m = HZ.computeStats(logs, appr, { from:k + "-01", bw:bwUse });
  const row = HZ.rankRow(all, bw), af = HZ.ageFactor(HZ.ageOf(birthYear));
  const coef = HZ.GL[sex] ? HZ.glCoef(bwUse, sex) : (HZ.glCoef(bwUse, "M") + HZ.glCoef(bwUse, "K")) / 2;
  // points: lifted load (body weight included for pull-ups/dips) × GL(sex, body weight) × age; body weight itself is never stored here
  const relUse = HZ.relStrength(all.bestsIn, bwUse, all.assistIn);
  const sc = {}, mainIds = new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId))); let sum = 0, n = 0;
  for (const [id, pct] of Object.entries(relUse)){ const eff = pct * bwUse / 100; sc[id] = Math.round(eff * coef * af * 10); if (mainIds.has(id)){ sum += eff; n++; } }
  if (n) sc.main = Math.round(sum * coef * af * 10);
  if (est) sc.est = 1;
  return { ...row, af, sc, top:HZ.topSets(logs, appr), m:{ k, points:m.points, workouts:m.workouts, prs:m.beats || 0, progress:m.progress, rv:HZ.RANK_V, att:m.attendedN || 0, pos:m.possibleN || 0 } };
};
/* relative strength: best working weight as % of body weight; bodyweight exercises (pull-ups, dips) count body + added load */
HZ.isBwExercise = ex => ex ? (ex.bwBased ?? ex.type === "band") : false;
/* age multiplier (simplified, like masters weightlifting): up to 35 → ×1.00, 36–50 → +1%/year, over 50 → +1.5%/year (max ×1.70) */
HZ.ageOf = by => by ? new Date().getFullYear() - by : null;
HZ.ageFactor = age => { if (!(age > 35)) return 1; const f = age <= 50 ? 1 + (age - 35) * 0.01 : 1.15 + (age - 50) * 0.015; return Math.round(Math.min(1.7, f) * 1000) / 1000; };
/* sex + body weight: IPF GL coefficient (powerlifting "Goodlift" points, classic) – lets women and men of any weight compete in one table */
HZ.GL = { M:[1199.72839, 1025.18162, 0.00921], K:[610.32796, 1045.59282, 0.03048] };
HZ.glCoef = (bw, sex) => { const c = HZ.GL[sex]; if (!c || !(bw > 0)) return null; return 100 / (c[0] - c[1] * Math.exp(-c[2] * bw)); };
HZ.relStrength = (bests, bw, assist = {}) => { const out = {}; if (!(bw > 0)) return out;
  for (const [id, kg] of Object.entries(bests || {})){ const ex = HZ.exById(id); out[id] = Math.round((HZ.isBwExercise(ex) ? bw + kg : kg) / bw * 100); }
  // pull-ups / dips with a band: body weight minus the band's help (only if never done without/with added weight)
  for (const [id, a] of Object.entries(assist || {})) if (out[id] == null) out[id] = Math.max(1, Math.round((bw - a) / bw * 100));
  return out; };
/* what goes to the shared ranking: body weight itself never leaves the profile, only the percentages */
HZ.rankRow = (st, bw) => { const { records, attendancePct, attendedN, possibleN, bests, assist, bestsIn, assistIn, pending, repPrs, calibrating, beats, ...row } = st;
  const b = bestsIn || bests, a = assistIn || assist;
  return { ...row, prs: beats || 0, bests: b || {}, rel: HZ.relStrength(b, bw, a) }; };   // row.prs = "pobicia" (Postęp table); kept under the old field name so the database rules need no change

const fmtVol = v => v >= 1000 ? (v / 1000).toLocaleString("pl-PL", { maximumFractionDigits:1 }) + " t" : v + " kg";
const RANK_COLS = [
  ["points", "Punkty", r => r.points ?? 0],
  ["workouts", "Treningi", r => r.workouts ?? 0],
  ["freq", "Frekwencja", r => { const m = r.m && r.m.k === HZ.monthKey() ? r.m : null; return m && m.pos ? `${m.att} z ${m.pos}` : "–"; }],
  ["streak", "Seria 🔥", r => r.streak ? `🔥 ${r.streak}` : "0"],
  ["progress", "Postęp", r => !(r.prs > 0) && r.progress == null ? "–" : `${r.prs || 0} pkt` + (r.progress > 0 ? ` · +${String(r.progress).replace(".", ",")}%` : "")],
  ["volume", "Tonaż", r => fmtVol(r.volume || 0)]
];
const BOARDS = [
  { key:"points", label:"Regularność", desc:`Za regularność, nie za ciężar: ${HZ.POINTS.workout} pkt za każdy trening z grupą + bonus za serię 🔥: drugi trening z rzędu +1, trzeci +2, czwarty +3… aż do +${HZ.POINTS.streakMax} za każdy trening od ${HZ.POINTS.streakMax + 1}. z rzędu. Dzięki temu regularne chodzenie wygrywa z chodzeniem zrywami. Opuszczony trening zeruje serię. Frekwencja „X z Y” = ile treningów zaliczyłeś z tych, które były w tym miesiącu od Twojego pierwszego.` },
  { key:"rel", label:"Siła", desc:"Punkty siły = podniesiony ciężar × współczynnik masy ciała i płci (IPF GL, jak w trójboju) × mnożnik wieku. Przy podciąganiu i dipach liczy się masa ciała + dociążenie (na gumie: minus pomoc gumy). Dzięki temu lżejsi, cięższi, kobiety, mężczyźni i starsi rywalizują na równych zasadach. „Razem” to suma z bojów głównych, więc wygrywa najbardziej wszechstronny. Wagę, wiek i płeć widzi tylko zawodnik i trener." },
  { key:"progress", label:"Postęp", desc:"Punkt za każde pobicie samego siebie w boju głównym: większy ciężar (albo słabsza guma) niż kiedykolwiek wcześniej albo więcej powtórzeń na swoim najwyższym ciężarze (od stycznia 2027 liczą się powtórzenia łącznie, więc 5/4/4 → 5/5/5 to też punkt). Wielkość skoku nie ma znaczenia – +2,5 kg liczy się tak samo jak +10 kg – więc wygrywa ten, kto najczęściej robi krok do przodu, a nie ten, kto zaczynał najniżej. Przy remisie decyduje procent wzrostu siły (pokazany obok). Pierwszy trening z ćwiczeniem to punkt wyjścia. Miesięczny: pobicia z tego miesiąca. Duże skoki liczą się po zatwierdzeniu przez trenera." }
];
let rankSort = "points", relEx = null; const rankPeriod = "month";   // the ranking is monthly only; all-time lives in the Galeria sław
HZ.rankMonth = (key = "points") => { rankSort = key; if (key === "adj") relEx = "main"; };
const MONTH_KEYS = ["points", "workouts", "freq", "progress", "prs"];
/* motivating line for the participant (monthly general board) */
HZ.myRankMessage = (rows, meId) => {
  const k = HZ.monthKey(), pts = r => r.m && r.m.k === k ? (r.m.points || 0) : 0;
  const vis = rows.filter(r => !r.hidden); const me = vis.find(r => r.id === meId); if (!me) return null;
  const my = pts(me), mon = HZ.monthName(k).split(" ")[0];
  if (!my) return { kind:"start", text:`Nowy miesiąc, nowa tabela! Pierwszy trening w ${mon === "luty" ? "lutym" : "tym miesiącu"} to od razu ${HZ.POINTS.workout} pkt.` };
  const higher = [...new Set(vis.map(pts).filter(v => v > my))].sort((a,b) => a - b);
  const place = 1 + vis.filter(r => pts(r) > my).length, tied = vis.filter(r => r.id !== meId && pts(r) === my).length;
  if (place === 1) return { kind:"p1", text: tied ? `🏆 Dzielisz 1. miejsce w tym miesiącu! Jeden trening więcej i jesteś sam/-a na szczycie.` : `🏆 Jesteś nr 1 w tym miesiącu! Tak trzymaj – reszta goni.` };
  const gap = higher[0] - my;
  if (place <= 3) return { kind:"p" + place, text:`${place === 2 ? "🥈" : "🥉"} Jesteś na podium – ${place}. miejsce! Do miejsca wyżej brakuje Ci ${gap} pkt${gap <= HZ.POINTS.workout ? " – to jeden trening" : ""}.` };
  const podium = [...new Set(vis.map(pts))].sort((a,b) => b - a)[2]; const toPod = podium != null ? podium - my : gap;
  return { kind:"go", text:`💪 ${place}. miejsce w tym miesiącu. Do podium brakuje Ci ${toPod} pkt – każdy trening to ${HZ.POINTS.workout} pkt, a seria z rzędu daje bonus.` };
};
/* "who rules this month": small banner on the start screen – only the #1 in each category (all of them on a tie), tap → that ranking */
/* profile picture: photo if set, otherwise coloured initials */
const AV_HUES = [8, 28, 145, 175, 205, 230, 275, 320, 95, 350];
HZ.avatar = (r, cls = "av") => {
  const name = (r && r.name) || "?";
  if (r && typeof r.photo === "string" && r.photo.startsWith("data:image/jpeg;base64,")) return el("img", { class:cls + " av-img", src:r.photo, alt:"", title:name });
  const hue = AV_HUES[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % AV_HUES.length];
  return el("span", { class:cls, style:`--h:${hue}`, title:name, "aria-hidden":"true", text:name.trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase() });
};
/* chosen photo → small square JPEG (centre crop, ~160 px), stored as text in the profile */
HZ.photoFromFile = file => new Promise((res, rej) => {
  if (!file || !/^image\//.test(file.type)) return rej(new Error("To nie jest zdjęcie"));
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); const S = 160, c = document.createElement("canvas"); c.width = c.height = S;
    const s = Math.min(img.naturalWidth, img.naturalHeight), x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, S, S); x.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, S, S);
    let q = 0.82, out = c.toDataURL("image/jpeg", q); while (out.length > 30000 && q > 0.4){ q -= 0.1; out = c.toDataURL("image/jpeg", q); } res(out); };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Nie udało się wczytać zdjęcia")); };
  img.src = url;
});
HZ.monthCrown = (rows, meId, onOpen, o = {}) => { const CATS_L = { points:"Regularność", adj:"Siła", progress:"Postęp" };
  const k = HZ.monthKey(), mine = r => r.m && r.m.k === k ? r.m : {};
  const vis = (rows || []).filter(r => !r.hidden);
  const cats = [
    { key:"points", ico:"📅", label:"Regularność", val:r => mine(r).points || 0, txt:v => `${v} pkt` },
    { key:"adj", ico:"💪", label:"Siła", val:r => (r.sc && r.sc.main) || 0, txt:v => `${HZ.fmtKg(v)} pkt` },
    { key:"progress", ico:"📈", label:"Postęp", val:r => mine(r).prs > 0 ? mine(r).prs * 1000 + Math.max(0, Math.min(999, mine(r).progress || 0)) : 0, txt:v => `${Math.floor(v / 1000)} pkt` }
  ].map(c => { const race = HZ.plateRace(vis, c.key, c.val), best = Math.max(0, ...race.map(c.val)); return { ...c, best, kings: best > 0 ? race.filter(r => c.val(r) === best).sort((a, b) => (a.name || "").localeCompare(b.name || "", "pl")) : [] }; });
  const mon = HZ.monthName(k).split(" ")[0], Mon = mon[0].toUpperCase() + mon.slice(1);
  const open = key => onOpen ? e => { e.stopPropagation(); onOpen(key); } : null;
  const live = cats.filter(c => c.kings.length);
  if (!live.length) return el("div", { class:"crown", role:"button", tabindex:"0", onclick: open("points") }, el("span", { class:"crown-ico" }, HZ.plate("points", 22)),
    el("div", { class:"crown-txt" }, el("span", { class:"eyebrow", text:`${Mon} · talerze do wzięcia` }), el("span", { class:"small", text:`Pierwszy trening w tym miesiącu daje ${HZ.POINTS.workout} pkt.` })));
  const who = ks => ks.length === 1 ? ks[0].name : ks.length === 2 ? `${ks[0].name} & ${ks[1].name}` : `${ks[0].name} +${ks.length - 1}`;
  return el("div", { class:"crown pod-crown" + (o.cls ? " " + o.cls : "") },
    el("span", { class:"eyebrow crown-head", text: o.head ? o.head(Mon) : k >= HZ.PROG_FROM.slice(0, 7) ? `${Mon} · walka o talerze` : `${Mon} · prowadzą` }),
    el("div", { class:"cpods" }, cats.map(c => { const ks = c.kings, shown = ks.slice(0, 3);
      const label = (CATS_L[c.key] || c.label), tap = ks.length ? e => { e.stopPropagation(); HZ.profileSheet(ks[0], { plate:c.key, caption:`${Mon} · prowadzi · ${label} · ${c.txt(c.best)}` }); } : open(c.key);
      return el("button", { type:"button", class:"cpod" + (ks.length ? "" : " empty"), onclick: tap,
          "aria-label": ks.length ? `${c.label}: ${ks.map(r => r.name).join(", ")} – pokaż profil` : `${c.label}: jeszcze nikt – otwórz ranking` },
        el("span", { class:"cpod-avs" }, ks.length ? shown.map(r => HZ.avatar(r, "cpod-av" + (r.id === meId ? " me" : "")))
          : el("span", { class:"cpod-av none", text:"?" })),
        el("span", { class:"cpod-who" + (ks.some(r => r.id === meId) ? " me" : ""), text: ks.length ? who(ks) : "wolne" }),
        el("span", { class:"cpod-step" }, el("span", { class:"cpod-val", text: ks.length ? c.txt(c.best) : "–" }), el("span", { class:"cpod-cat" }, HZ.plate(c.key, 16), " " + c.label))); })));
};
HZ.personalMessage = logs => {
  const st = HZ.computeStats(logs); if (!logs.length) return null;
  if (st.streak >= 3) return { kind:"go", text:`🔥 ${st.streak} treningi z rzędu – tak trzymaj!` };
  if (st.prs + st.repPrs > 0 && st.progress > 0) return { kind:"go", text:`💪 Od startu średnio +${st.progress}% w Twoich ćwiczeniach. Dobra robota!` };
  return { kind:"go", text: logs.length === 1 ? "👏 Dobry start! Każdy kolejny trening widać w Postępach." : `👏 Masz już ${logs.length} treningów. Regularność robi robotę!` };
};
HZ.motivationBox = msg => msg ? el("div", { class:"motiv " + msg.kind }, el("span", { text:msg.text })) : null;
/* gold / silver / bronze sticker; holographic shine is pure CSS (.holo) and can be switched off by the trainer */
HZ.medal = (place, small) => el("span", { class:`medal m${place}${small ? " sm" : ""}`, title:["","Złoto","Srebro","Brąz"][place], text:String(place) });
HZ.applyHolo = () => document.documentElement.classList.toggle("no-holo", !(S.config && S.config.features && S.config.features.holo !== false));
HZ.rankingView = (rows, meId, rerender, opts = {}) => { HZ.profileRows = rows || HZ.profileRows || []; 
  const vis = rows.filter(r => !r.hidden || opts.showHidden);
  if (!vis.length) return [el("div", { class:"empty" }, el("h3", { text:"Ranking jest jeszcze pusty" }), el("p", { class:"small", text:"Pojawi się, gdy uczestnicy zapiszą pierwsze treningi." }))];
  // exercises available for relative strength
  const relIds = [...new Set(vis.flatMap(r => [...Object.keys(r.rel || {}), ...Object.keys(r.bests || {})]))].filter(id => HZ.exById(id))
    .sort((a,b) => vis.filter(r => r.rel && r.rel[b] != null).length - vis.filter(r => r.rel && r.rel[a] != null).length);
  // main lifts = exercises the trainer puts in the "Trening główny" section
  const mainIds = new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId)));
  const relAvg = r => { const v = Object.entries(r.rel || {}).filter(([id]) => mainIds.has(id)).map(([, p]) => p); return v.length ? Math.round(v.reduce((a,b) => a + b, 0) / v.length) : null; };
  if (relEx !== "main" && !relIds.includes(relEx) && !mainIds.has(relEx)) relEx = mainIds.size ? "main" : (relIds[0] || null);
  const relOf = r => relEx === "main" ? relAvg(r) : (r.rel && r.rel[relEx] != null ? r.rel[relEx] : null);
  const kgOf = r => { const b = r.bests || {};
    if (relEx === "main"){ const v = [...mainIds].map(id => b[id]).filter(x => x > 0); return v.length ? Math.round(v.reduce((a,c) => a + c, 0) * 100) / 100 : null; }
    return b[relEx] > 0 ? b[relEx] : null; };
  // pull-ups / dips: shown as body weight + extra (127% → "MC +27%"), sorting stays on the full %
  const bwEx = relEx !== "main" && HZ.isBwExercise(HZ.exById(relEx));
  const relTxt = v => v == null ? "–" : bwEx ? (v >= 100 ? `MC +${v - 100}%` : `MC −${100 - v}%`) : v + "%";
  const relCol = ["rel", bwEx ? "MC + dociąż." : "% MC", r => relTxt(relOf(r))];
  const kgCol = ["kg", relEx === "main" ? "Suma kg" : "Ciężar", r => kgOf(r) != null ? HZ.fmtKg(kgOf(r)) + " kg" : "–"];
  const strengthView = rankSort === "rel" || rankSort === "kg" || rankSort === "adj";
  const coef75 = (HZ.glCoef(75, "M") + HZ.glCoef(75, "K")) / 2;
  const scOld = r => { const sc = {}; let sum = 0, n = 0;   // older row without points: estimate from best weights (75 kg, both sexes), marked *
    for (const [id, kg] of Object.entries(r.bests || {})){ const ex = HZ.exById(id); if (!ex) continue; const eff = HZ.isBwExercise(ex) ? 75 + kg : kg; sc[id] = Math.round(eff * coef75 * 10); if (mainIds.has(id)){ sum += eff; n++; } }
    if (n) sc.main = Math.round(sum * coef75 * 10); sc.est = 1; return sc; };
  const scOf = r => r.sc || (r._sc = r._sc || scOld(r));
  const adjOf = r => { const sc = scOf(r); return (relEx === "main" ? sc.main : sc[relEx]) ?? null; };
  const adjCol = ["adj", "Punkty siły", r => adjOf(r) != null ? HZ.fmtKg(adjOf(r)) + " pkt" + (scOf(r).est ? "*" : "") : "–"];
  const monthMode = (opts.period || rankPeriod) === "month" && !strengthView, mk = HZ.monthKey();
  const field = (r, k) => k === "freq" ? (r.m && r.m.k === mk && r.m.pos ? Math.round(r.m.att / r.m.pos * 1000) + Math.min(r.m.att, 999) / 1000 : null) : monthMode && MONTH_KEYS.includes(k) ? (r.m && r.m.k === mk ? (k === "progress" ? (r.m.progress == null ? null : Math.max(0, r.m.progress)) : (r.m[k] || 0)) : (k === "progress" ? null : 0)) : r[k];
  const baseCols = monthMode ? RANK_COLS.filter(c => MONTH_KEYS.includes(c[0])).map(([k, l, f]) => [k, l, r => f({ ...r, [k]: field(r, k), prs: field(r, "prs") })]) : RANK_COLS;
  const progVal = r => { const bt = field(r, "prs") || 0, pc = field(r, "progress"); return !bt && pc == null ? -Infinity : bt * 1000 + Math.max(0, Math.min(999, pc || 0)); };   // beats first, % breaks ties
  // the sorted column comes right after the name, so it is visible on a phone
  const ordered = c => { const i = c.findIndex(x => x[0] === rankSort); return i > 0 ? [c[i], ...c.slice(0, i), ...c.slice(i + 1)] : c; };
  const cols = strengthView ? [adjCol, relCol, kgCol] : ordered(baseCols);
  const val = r => rankSort === "rel" ? (relOf(r) ?? -Infinity) : rankSort === "adj" ? (adjOf(r) ?? -Infinity) : rankSort === "kg" ? (kgOf(r) ?? -Infinity) : rankSort === "progress" ? progVal(r) : (field(r, rankSort) == null ? -Infinity : field(r, rankSort));
  const sorted = [...vis].sort((a,b) => val(b) - val(a) || ((field(b, "points")||0) - (field(a, "points")||0)) || (a.name || "").localeCompare(b.name || "", "pl"));
  let place = 0, prev;
  const placed = sorted.map((r, i) => { if (val(r) !== prev){ place = i + 1; prev = val(r); } return { r, place: val(r) === -Infinity ? "–" : place }; });
  if (!cols.some(c => c[0] === rankSort)) rankSort = "points";
  const col = cols.find(c => c[0] === rankSort) || cols[0];
  const board = BOARDS.find(b => b.key === (rankSort === "kg" || rankSort === "adj" ? "rel" : rankSort));
  const podiumRows = placed.filter(x => x.place !== "–").slice(0, 3);
  const podium = podiumRows.length ? el("div", { class:"podium" }, podiumRows.map(({ r, place }) => el("div", { class:"pod tap p" + place + (r.id === meId ? " me" : ""), role:"button", tabindex:"0", title:"Pokaż profil", onclick(){ HZ.profileSheet(r); }, onkeydown(e){ if (e.key === "Enter") HZ.profileSheet(r); } },
    el("span", { class:"pod-av" }, HZ.avatar(r, "av av-lg")), el("b", { text:r.name || "Uczestnik" }), el("span", { class:"pv" }, el("span", { text: col[2](r) + (rankSort === "points" ? " pkt" : "") }),
      el("span", { class:"pv2", text: rankSort === "kg" && relOf(r) != null ? relTxt(relOf(r)) : rankSort === "rel" && kgOf(r) != null ? HZ.fmtKg(kgOf(r)) + " kg" : rankSort === "adj" && relOf(r) != null ? relTxt(relOf(r)) : "\u00a0" })))))
    : el("p", { class:"small muted", text: rankSort === "rel" ? "Nikt jeszcze nie ma wyniku w tym ćwiczeniu z wpisaną masą ciała." : "Brak wyników." });
  const me = placed.find(x => x.r.id === meId);
  // one strength ranking with tabs: Razem + each main lift (e.g. Przysiad, Podciąganie, Dip)
  const tabIds = mainIds.size ? [...mainIds].filter(id => HZ.exById(id)) : relIds;
  const exSel = strengthView && (tabIds.length || mainIds.size) ? el("div", { class:"modes ex-tabs", role:"group", "aria-label":"Ćwiczenie" },
    [...(mainIds.size ? [["main", "Razem"]] : []), ...tabIds.map(id => [id, HZ.exById(id).name])].map(([id, t]) => el("button", { type:"button", "data-ex":id, "aria-pressed":String(relEx === id),
      onclick(){ relEx = id; rerender(); }, text:t }))) : null;
  return [opts.message ? HZ.motivationBox(opts.message) : null, el("div", { class:"card" },
      opts.plain || strengthView ? null : el("span", { class:"small muted", text: monthMode ? `📅 Ranking ${HZ.monthName().split(" ")[0]} – od 1. dnia miesiąca każdy zaczyna od zera. Tabela całego sezonu jest w zakładce Sezon.` : "♾️ Ranking ogólny – wszystkie treningi od początku." }),
      el("div", { class:"modes big", role:"group", "aria-label":"Rodzaj rankingu" },
        BOARDS.map(b => el("button", { type:"button", "aria-pressed":String(rankSort === b.key || (b.key === "rel" && (rankSort === "kg" || rankSort === "adj"))), onclick(){ rankSort = b.key === "rel" ? "adj" : b.key; rerender(); }, text:b.label }))),
      opts.relPrompt && strengthView ? opts.relPrompt : null,
      exSel, podium,
      me && me.place !== "–" ? el("p", { class:"small", text:`Twoje miejsce: ${me.place} z ${placed.filter(x => x.place !== "–").length}` }) : null,
      (() => { const cat = strengthView ? "adj" : rankSort; if (!monthMode || !["points", "adj", "progress"].includes(cat) || (strengthView && relEx && relEx !== "main")) return null;
        const h = HZ.plateHolders(cat, mk), names = vis.filter(r => h.includes(r.id)).map(r => r.name); return names.length ? el("p", { class:"small muted", text:`🔄 ${names.join(", ")} ${names.length > 1 ? "mają" : "ma"} ten talerz z zeszłego miesiąca, więc teraz powalczą o niego pozostali.` }) : null; })()),
    opts.afterPodium || null,
    el("div", { class:"card" }, el("h3", { text: strengthView ? "Tabela" : monthMode ? `Tabela – ${HZ.monthName(mk)}` : "Tabela – cały czas" }),
      el("div", { class:"tablewrap" }, el("table", { class:"rank" },
        el("thead", {}, el("tr", {}, el("th", { text:"#" }), el("th", { text:"Imię" }),
          cols.map(([k, label]) => el("th", { class: k === rankSort ? "on" : null }, el("button", { type:"button", class:"thsort", onclick(){ rankSort = k; rerender(); }, text: label + (k === rankSort ? " ↓" : "") }))))),
        el("tbody", {}, placed.map(({ r, place }) => el("tr", { class:"tap" + (r.id === meId ? " me" : ""), tabindex:"0", title:"Pokaż profil", onclick(){ HZ.profileSheet(r); }, onkeydown(e){ if (e.key === "Enter") HZ.profileSheet(r); } },
          el("td", {}, typeof place === "number" && place <= 3 ? HZ.medal(place, true) : String(place)), el("td", {}, el("span", { class:"rk-name" }, HZ.avatar(r, "av av-sm"), el("span", { text:(r.name || "Uczestnik") + (r.hidden ? " (ukryty)" : "") }))),
          cols.map(([k,, f]) => el("td", { class: k === rankSort ? "on" : null, text:f(r) }))))))),
      null),
    el("details", { class:"card how" }, el("summary", {}, el("span", { class:"how-ic", "aria-hidden":"true", text:"💡" }), el("b", { text:"Jak liczone są punkty?" })),
      el("p", { class:"small muted", text: board ? board.desc + (rankSort === "kg" ? " Teraz posortowane po samym ciężarze." : "") : `Posortowano według: ${col[1]}. Kliknij nagłówek tabeli, aby zmienić.` }),
      strengthView ? el("p", { class:"small muted", text:"„Razem” = suma z: " + [...mainIds].map(id => (HZ.exById(id) || {}).name).filter(Boolean).join(", ") + ". Kto nie robił któregoś boju, ma za niego 0. Gwiazdka (*) = wynik szacunkowy, bo brakuje masy ciała lub płci (uzupełnisz w Konto). „MC +27%” = masa ciała + 27% dociążenia." }) : null,
      el("p", { class:"small muted", text:"Stuknij nagłówek kolumny, żeby posortować tabelę inaczej. Stuknij osobę, żeby zobaczyć jej profil." }))];
};

/* individual stats card (client: Postępy; trainer: client history) */
/* "Boje": how much more someone lifts now than at the start (top working weight per exercise) */
HZ.liftsCard = (logs, title = "Ile więcej podnosisz") => {
  const sorted = [...logs].sort((a,b) => (a.date||"").localeCompare(b.date||""));
  const mainIds = new Set(S.workouts.flatMap(w => (w.stations || []).filter(st => HZ.secOf(st) === "main").map(st => st.exId)));
  const rows = new Map();
  for (const l of sorted) for (const e0 of (l.entries || [])){
    const e = HZ.workEntry(e0); if (!e || (e.type || "kg") !== "kg") continue;
    const done = e.sets.filter(x => (x.reps || 0) > 0); if (!done.length) continue;
    const v = Math.max(...done.map(x => Number(x.load) || 0)); const reps = Math.max(...done.filter(x => (Number(x.load) || 0) === v).map(x => x.reps || 0));
    const r = rows.get(e.exId) || { exId:e.exId, name:(HZ.exById(e.exId) || {}).name || e.exName || "Ćwiczenie", n:0 };
    if (!r.first){ r.first = v; r.firstReps = reps; r.firstDate = l.date; }
    if (r.best == null || v > r.best || (v === r.best && reps > r.bestReps)){ r.best = v; r.bestReps = reps; r.bestDate = l.date; }
    r.last = v; r.n++; rows.set(e.exId, r);
  }
  const all = [...rows.values()];
  if (!all.length) return null;
  const main = all.filter(r => mainIds.has(r.exId)), acc = all.filter(r => !mainIds.has(r.exId));
  const line = r => { const d = Math.round((r.best - r.first) * 100) / 100, pct = r.first > 0 ? Math.round(d / r.first * 100) : null;
    const bw = HZ.isBwExercise(HZ.exById(r.exId));
    const kg = v => bw ? (v > 0 ? "+" + HZ.fmtKg(v) : "0") + " kg" : HZ.fmtKg(v) + " kg";
    return el("div", { class:"lift" },
      el("div", { class:"stack", style:"gap:2px;min-width:0" }, el("b", { text:r.name }),
        el("span", { class:"small muted", text: r.n > 1 ? `start ${kg(r.first)} × ${r.firstReps} (${HZ.fmtDate(r.firstDate)}) → rekord ${kg(r.best)} × ${r.bestReps} (${HZ.fmtDate(r.bestDate)})` : `pierwszy wynik: ${kg(r.best)} × ${r.bestReps}` })),
      el("span", { class:"gain" + (d > 0 ? " up" : ""), text: r.n < 2 ? "start" : d > 0 ? `+${HZ.fmtKg(d)} kg` + (pct != null && !bw ? ` · +${pct}%` : "") : "bez zmian" })); };
  return el("div", { class:"card" }, el("h2", { text:title }),
    el("p", { class:"small muted", text:"Najcięższa seria: pierwszy trening → najlepszy." }),
    main.length ? el("div", { class:"list" }, main.map(line)) : null,
    acc.length ? el("details", { open: main.length ? null : true }, el("summary", { text:`Akcesoria (${acc.length})` }), el("div", { class:"list", style:"margin-top:6px" }, acc.map(line))) : null);
};
HZ.personalStats = (logs, title, appr = {}, rerender = () => {}, key = "me") => {
  const st = HZ.computeStats(logs, appr);
  const tile = (label, value, sub) => el("div", { class:"stat" }, el("span", { class:"eyebrow", text:label }), el("span", { class:"v", text:value }), sub ? el("span", { class:"small muted", text:sub }) : null);
  const row = (label, value) => el("div", { class:"row between" }, el("span", { text:label }), el("b", { class:"num", style:"font-size:1.1rem", text:value }));
  const recs = [...st.records].sort((a,b) => (a.name || "").localeCompare(b.name || "", "pl"));
  const fat = logs.filter(l => l.fatigue != null), own = logs.filter(l => l.own).length;
  return [el("div", { class:"card" },
    el("h2", { text:title }),
    el("div", { class:"grid3" },
      tile("Treningi", st.workouts, st.attendancePct == null ? null : `obecność ${st.attendancePct}%`),
      tile("Z rzędu 🔥", st.streak, `najwięcej: ${st.longest}`),
      tile("Rekordy", st.prs, st.progress > 0 ? `siła +${String(st.progress).replace(".", ",")}%` : null)),
    st.calibrating.length ? el("p", { class:"small muted", text:`🎯 Szukasz jeszcze ciężaru: ${st.calibrating.map(x => x.name).join(", ")}. Pierwszy trening z ćwiczeniem to punkt startu.` }) : null,
    st.pending.length ? el("p", { class:"small muted", text:`⏳ ${st.pending.length} ${HZ.plural(st.pending.length, "wynik czeka", "wyniki czekają", "wyników czeka")} na zatwierdzenie trenera. Potem wejdą do rekordów i rankingu.` }) : null),
    recs.length ? HZ.fold("recs-" + key, "Rekordy osobiste", `${recs.length} ${HZ.plural(recs.length, "ćwiczenie", "ćwiczenia", "ćwiczeń")}`, () => el("div", { class:"list" }, recs.map(r => el("div", { class:"rec-row" },
        el("span", { text: r.name + (st.records.filter(x => x.exId === r.exId).length > 1 ? ` (${HZ.MODE_LABEL[r.type].toLowerCase()})` : "") }),
        el("b", { class:"num", text:r.label }),
        el("span", { class:"small muted", text:HZ.fmtDate(r.date) })))), rerender) : null,
    HZ.fold("more-" + key, "Więcej liczb", "tonaż, zmęczenie, punkty", () => el("div", { class:"list" },
      st.attendancePct == null ? null : row("Obecność od pierwszego treningu", `${st.attendedN} z ${st.possibleN}`),
      own ? row("Treningi własne", String(own)) : null,
      row("Tonaż (ciężar × powtórzenia)", fmtVol(st.volume)),
      row("Średnie zmęczenie", fat.length ? (fat.reduce((a, l) => a + l.fatigue, 0) / fat.length).toLocaleString("pl-PL", { maximumFractionDigits:1 }) + " / 10" : "–"),
      row("Punkty za obecność", String(st.points)), row("Punkty za plan i siłę", String(st.strength)),
      st.repPrs ? row("Rekordy w powtórzeniach", String(st.repPrs)) : null), rerender)];
};

/* ---------- auth screens ---------- */
function authMsg(err){
  const c = (err && err.code) || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "Nieprawidłowy e-mail lub hasło.";
  if (c === "auth/email-already-in-use") return "To konto już istnieje. Zaloguj się.";
  if (c === "auth/weak-password" || c === "auth/password-does-not-meet-requirements") return `Hasło jest za słabe: min. ${HZ.MIN_PASSWORD} znaków, litera i cyfra.`;
  if (c === "auth/requires-recent-login") return "Ze względów bezpieczeństwa zaloguj się ponownie i powtórz operację.";
  if (c === "auth/invalid-email") return "Wpisz poprawny adres e-mail.";
  if (c === "auth/too-many-requests") return "Za dużo prób. Odczekaj chwilę i spróbuj ponownie.";
  if (c === "auth/network-request-failed") return "Brak połączenia z internetem.";
  if (c === "auth/operation-not-allowed") return "Logowanie e-mailem nie jest włączone w Firebase (Authentication → Sign-in method).";
  if (c === "auth/admin-restricted-operation") return "Wejście jako gość nie jest jeszcze włączone. Trener musi włączyć „Anonymous” w Firebase → Authentication → Sign-in method.";
  if (c === "auth/credential-already-in-use" || c === "auth/provider-already-linked") return "Ten e-mail ma już konto. Użyj innego adresu albo poproś trenera o pomoc.";
  if (c === "auth/popup-closed-by-user" || c === "auth/cancelled-popup-request" || c === "auth/user-cancelled") return "";
  if (c === "auth/account-exists-with-different-credential") return "Ten e-mail ma już konto z hasłem. Zaloguj się e-mailem i hasłem.";
  if (c === "hz/google-off") return "Logowanie przez Google nie jest jeszcze włączone. Trener musi je włączyć w Firebase (Authentication → Sign-in method → Google).";
  if (c === "auth/unauthorized-domain") return "Ta strona nie jest jeszcze dopuszczona do logowania Google. Trener: uruchom skrypt u.py.";
  if (c === "auth/popup-blocked") return "Przeglądarka zablokowała okno Google. Zezwól na wyskakujące okna i spróbuj ponownie.";
  if (c === "hz/join-code") return "Nieprawidłowy kod klubu. Zapytaj trenera o aktualny kod.";
  return "Coś poszło nie tak. Spróbuj ponownie.";
}
HZ.authMsg = authMsg;
HZ.googleIcon = () => { const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", "0 0 48 48"); s.setAttribute("width", "20"); s.setAttribute("height", "20"); s.setAttribute("aria-hidden", "true");
  [["#EA4335","M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"],
   ["#4285F4","M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"],
   ["#FBBC05","M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"],
   ["#34A853","M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z"]]
   .forEach(([f, d]) => { const p = document.createElementNS(NS, "path"); p.setAttribute("fill", f); p.setAttribute("d", d); s.append(p); }); return s; };
/* password policy for new passwords */
const COMMON = ["password","haslo","hasło","qwerty","12345678","123456789","1234567890","11111111","zaq12wsx","polska","iloveyou","admin123","password1","qwerty123","abc12345","hubzone","trening1"];
HZ.passwordProblem = (pass, email) => {
  if (pass.length < HZ.MIN_PASSWORD) return `Hasło musi mieć co najmniej ${HZ.MIN_PASSWORD} znaków.`;
  if (!/[A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(pass) || !/\d/.test(pass)) return "Hasło musi zawierać literę i cyfrę.";
  const low = pass.toLowerCase(); const local = (email || "").split("@")[0].toLowerCase();
  if (COMMON.some(w => low.includes(w)) || (local.length >= 4 && low.includes(local))) return "To hasło jest zbyt łatwe do odgadnięcia. Wybierz inne.";
  return null;
};
/* invite link: index.html?kod=XXXX prefills the club code (kept for this tab only, removed from the address bar) */
HZ.inviteCode = (() => { try {
  const u = new URL(location.href), k = (u.searchParams.get("kod") || "").trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ_-]/g, "").slice(0, 40);
  if (k){ sessionStorage.setItem("hz-kod", k); u.searchParams.delete("kod"); history.replaceState(null, "", u.pathname + u.search + u.hash); }
  return sessionStorage.getItem("hz-kod") || "";
} catch(e){ return ""; } })();
HZ.inviteUrl = code => { const u = new URL("./", location.href); if (code) u.searchParams.set("kod", code); return u.href; };
HZ.policyUrl = "polityka-prywatnosci.html";
HZ.policyLink = (text = "Polityka prywatności") => el("a", { href:HZ.policyUrl, target:"_blank", rel:"noopener", text });
HZ.footer = () => el("footer", { class:"foot small muted" }, HZ.policyLink(), el("span", { text:" · Hubzone Weightlifting e-Dziennik" }));
HZ.registering = null;
/* mode: "login" | "register" | "forgot"; allowRegister=false on admin page */
HZ.authView = ({ mode, allowRegister, onMode, title, sub }) => {
  const msg = el("p", { class:"small", role:"alert", style:"color:var(--bad)" });
  const info = el("p", { class:"notice", hidden:true });
  const form = el("form", { class:"card", novalidate:true });
  const heading = { login:"Zaloguj się", register:"Załóż konto", forgot:"Nie pamiętasz hasła?" }[mode];
  form.append(el("div", { class:"stack", style:"gap:4px" }, el("h2", { text: title || heading }), sub ? el("p", { class:"small muted", text:sub }) : null));
  const emailIn = el("input", { id:"au-email", type:"email", autocomplete:"email", required:true, value:HZ.LS.get("hz-email") || "" });
  const passIn = el("input", { id:"au-pass", type:"password", autocomplete: mode === "login" ? "current-password" : "new-password", minlength: mode === "register" ? String(HZ.MIN_PASSWORD) : "6", required:true });
  const ageIn = el("input", { id:"au-age", type:"checkbox", style:"width:auto;margin-top:3px" });
  const rankIn = el("input", { id:"au-rank", type:"checkbox", style:"width:auto;margin-top:3px" });
  const nameIn = el("input", { id:"au-name", autocomplete:"given-name", maxlength:"60", placeholder:"np. Kasia" });
  const codeIn = el("input", { id:"au-code", autocomplete:"off", placeholder:"kod od trenera", style:"text-transform:uppercase", value:HZ.inviteCode });
  if (mode !== "forgot" && HZ.googleOk()){
    const g = el("button", { type:"button", class:"google-btn", async onclick(){ msg.textContent = ""; g.disabled = true;
      try { await HZ.api.googleSignIn(); } catch(e){ msg.textContent = authMsg(e); } g.disabled = false; } },
      HZ.googleIcon(), el("span", { text:"Kontynuuj z Google" }));
    form.append(g, el("div", { class:"or-line" }, el("span", { text:"albo e-mailem" })));
  }
  if (mode === "register") form.append(el("label", { class:"f" }, "Imię", nameIn));
  form.append(el("label", { class:"f" }, "E-mail", emailIn));
  if (mode !== "forgot") form.append(el("label", { class:"f" }, mode === "register" ? `Hasło (min. ${HZ.MIN_PASSWORD} znaków, litera i cyfra)` : "Hasło", passIn));
  if (mode === "register"){
    form.append(el("label", { class:"f" }, "Kod klubu", codeIn),
      el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, ageIn,
        el("span", {}, "Mam ukończone 16 lat i zapoznałem/-am się z ", HZ.policyLink("polityką prywatności"), ". (wymagane)")),
      el("label", { class:"row small consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:8px;cursor:pointer" }, rankIn,
        el("span", { text:"Chcę być widoczny/-a w rankingu grupy (imię i wyniki). Mogę to zmienić w każdej chwili w zakładce Konto. (dobrowolne)" })));
  }
  const submit = el("button", { type:"submit", class:"primary", text:{ login:"Zaloguj", register:"Załóż konto", forgot:"Wyślij link" }[mode] });
  form.append(msg, info, submit);
  const links = el("div", { class:"row between small" });
  if (mode === "login"){ if (allowRegister) links.append(el("button", { type:"button", class:"link", onclick(){ onMode("register"); }, text:"Nie masz konta? Załóż je" }));
    links.append(el("button", { type:"button", class:"link", onclick(){ onMode("forgot"); }, text:"Nie pamiętam hasła" })); }
  else links.append(el("button", { type:"button", class:"link", onclick(){ onMode("login"); }, text:"Wróć do logowania" }));
  form.append(links); if (mode !== "register") form.append(el("p", { class:"small muted" }, HZ.policyLink()));
  form.addEventListener("submit", async ev => {
    ev.preventDefault(); msg.textContent = ""; info.hidden = true;
    const email = emailIn.value.trim().toLowerCase(), pass = passIn.value;
    if (!/^\S+@\S+\.\S+$/.test(email)){ msg.textContent = "Wpisz poprawny adres e-mail."; return; }
    if (mode === "login" && !pass){ msg.textContent = "Wpisz hasło."; return; }
    if (mode === "register"){ const pp = HZ.passwordProblem(pass, email); if (pp){ msg.textContent = pp; return; } }
    if (mode === "register" && !ageIn.checked){ msg.textContent = "Zaznacz, że masz ukończone 16 lat i znasz politykę prywatności."; return; }
    if (mode === "register" && !nameIn.value.trim()){ msg.textContent = "Wpisz imię."; return; }
    if (mode === "register" && !codeIn.value.trim()){ msg.textContent = "Wpisz kod klubu."; return; }
    HZ.LS.set("hz-email", email); submit.disabled = true;
    try {
      if (mode === "login") await auth.signInWithEmailAndPassword(email, pass);
      if (mode === "register"){
        const name = nameIn.value.trim().slice(0, 60), joinCode = codeIn.value.trim().toUpperCase();
        HZ.registering = (async () => {
          const cred = await auth.createUserWithEmailAndPassword(email, pass);
          const consent = HZ.makeConsent(null, { age16:true, ranking:rankIn.checked, health:false });
          const r = await HZ.api.createProfile(cred.user.uid, { name, email, joinCode, consent });
          if (!r.error) cred.user.sendEmailVerification().catch(() => {});
          if (r.error){
            await cred.user.delete().catch(() => auth.signOut());
            const e = new Error("profile"); e.code = r.error.code === "permission-denied" ? "hz/join-code" : r.error.code; throw e;
          }
        })();
        try { await HZ.registering; } finally { HZ.registering = null; }
      }
      if (mode === "forgot"){ await auth.sendPasswordResetEmail(email);
        info.textContent = "Jeśli konto istnieje, wysłaliśmy link do zmiany hasła. Sprawdź skrzynkę (także spam)."; info.hidden = false; }
    } catch(e){ msg.textContent = authMsg(e); if (mode === "register") HZ.toast(authMsg(e)); }
    submit.disabled = false;
  });
  return form;
};
HZ.resetPassword = email => auth.sendPasswordResetEmail(email);

HZ.setupNeeded = () => [el("div", { class:"card" }, el("h2", { text:"Aplikacja nie jest jeszcze podłączona" }),
  el("p", { text:"Uzupełnij dane projektu Firebase w pliku config.js. Instrukcja jest w README." }))];
})();

/* =====================================================================
   Nov 2026 features: badges, goals, records, calendar, comfort settings
   ===================================================================== */
(function(){
const { el } = HZ, S = HZ.S;
/* comfort: bigger text / simple mode (per phone) */
HZ.ux = () => HZ.LS.get("hz-ux") || {};
HZ.applyUx = () => { const u = HZ.ux(), r = document.documentElement; r.classList.toggle("ux-big", !!u.big); r.classList.toggle("ux-simple", !!u.simple); };
HZ.applyUx();
HZ.uxCard = rerender => { const u = HZ.ux();
  const tog = (k, title, sub) => el("label", { class:"row consent", style:"flex-wrap:nowrap;align-items:flex-start;gap:10px" },
    el("input", { id:"ux-" + k, type:"checkbox", checked: u[k] || null, onchange(e){ HZ.LS.set("hz-ux", { ...HZ.ux(), [k]: e.target.checked }); HZ.applyUx(); rerender(); } }),
    el("span", { class:"stack", style:"gap:2px" }, el("b", { text:title }), el("span", { class:"small muted", text:sub })));
  return el("div", { class:"stack", style:"gap:12px" },
    tog("big", "Większy tekst", "Wszystko w aplikacji jest większe i łatwiejsze do przeczytania."),
    tog("simple", "Tryb prosty", "Tylko to, co potrzebne na treningu: ciężar, powtórzenia i wysyłanie. Bez opisów podpowiedzi, kalkulatora rozgrzewki i dodatków.")); };

/* when the person typed the best set: work sets in a given mode */
const workSets = (logs, exId, mode) => { const out = [];
  for (const l of [...logs].sort((a, b) => (a.date || "").localeCompare(b.date || ""))) for (const e of l.entries || [])
    if (e.exId === exId && (!mode || (e.type || "kg") === mode)) for (const s of e.sets || []) if (!s.warmup && s.reps > 0) out.push({ ...s, date:l.date, type:e.type || "kg" });
  return out; };
const bandRank = v => v === "none" ? S.config.bands.length : HZ.bandIdx(v);   // higher = weaker band = better

/* ---------- badges ---------- */
HZ.badgeList = logs => {
  const club = logs.filter(l => !l.own && l.workout_id), n = club.length, today = HZ.todayISO();
  const mine = new Set(club.map(l => l.workout_id)), past = HZ.sortedWorkouts().filter(w => w.date < today || mine.has(w.id));   // today's class counts once you were there
  let run = 0, best = 0; for (const w of past){ if (mine.has(w.id)){ run++; best = Math.max(best, run); } else run = 0; }
  const months = {}; for (const w of past){ const k = w.date.slice(0, 7); (months[k] = months[k] || { all:0, me:0 }).all++; if (mine.has(w.id)) months[k].me++; }
  const fullMonth = Object.entries(months).some(([k, m]) => k < today.slice(0, 7) && m.all >= 3 && m.me === m.all);
  let pr = false, noBand = false;
  for (const ex of S.config.exercises){ const kg = workSets(logs, ex.id, "kg").filter(s => typeof s.load === "number");
    let top = -1; kg.forEach((s, i) => { if (i && s.load > top && top > 0) pr = true; top = Math.max(top, s.load); });
    if (workSets(logs, ex.id, "band").some(s => s.load === "none")) noBand = true; }
  return [
    { ic:"🎯", name:"Pierwszy trening", got:n >= 1, hint:"Wyślij wyniki z pierwszego treningu" },
    { ic:"🔥", name:"5 treningów", got:n >= 5, hint:`${Math.min(n, 5)}/5 treningów` },
    { ic:"💪", name:"10 treningów", got:n >= 10, hint:`${Math.min(n, 10)}/10 treningów` },
    { ic:"🏅", name:"25 treningów", got:n >= 25, hint:`${Math.min(n, 25)}/25 treningów` },
    { ic:"👑", name:"50 treningów", got:n >= 50, hint:`${Math.min(n, 50)}/50 treningów` },
    { ic:"📅", name:"4 zajęcia z rzędu", got:best >= 4, hint:`Najdłuższa seria: ${best} z rzędu` },
    { ic:"✅", name:"Cały miesiąc", got:fullMonth, hint:"Bądź na wszystkich zajęciach w miesiącu" },
    { ic:"📈", name:"Pierwszy rekord", got:pr, hint:"Podnieś więcej niż kiedykolwiek wcześniej" },
    { ic:"🦅", name:"Bez gumy", got:noBand, hint:"Zrób serię bez gumy w ćwiczeniu z gumą" }];
};
HZ.badgesCard = logs => { const list = HZ.badgeList(logs), got = list.filter(b => b.got).length;
  return el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text:"Odznaki" }), el("span", { class:"small muted", text:`${got} z ${list.length}` })),
    el("div", { class:"badges" }, list.map(b => el("div", { class:"bdg" + (b.got ? " got" : ""), title:b.hint },
      el("span", { class:"bdg-ic", "aria-hidden":"true", text:b.ic }), el("b", { text:b.name }), el("span", { class:"small muted", text: b.got ? "zdobyta" : b.hint }))))); };

/* ---------- goals ---------- */
HZ.goalProgress = (g, logs) => {
  const ex = HZ.exById(g.exId); if (!ex) return null;
  if (g.kind === "band"){ const sets = workSets(logs, g.exId, "band"); if (!sets.length) return { pct:0, now:"jeszcze brak wpisów", done:false };
    const first = bandRank(sets[0].load), bestS = sets.reduce((a, s) => bandRank(s.load) > bandRank(a.load) ? s : a, sets[0]), tgt = bandRank(g.target);
    const pct = bandRank(bestS.load) >= tgt ? 1 : tgt > first ? (bandRank(bestS.load) - first) / (tgt - first) : 0;
    return { pct:Math.max(0, Math.min(1, pct)), now:`teraz: ${HZ.loadName({ type:"band" }, bestS.load)}`, done: bandRank(bestS.load) >= tgt }; }
  if (g.kind === "reps"){ const sets = workSets(logs, g.exId); const best = sets.reduce((a, s) => Math.max(a, s.reps || 0), 0);
    return { pct:Math.min(1, best / (g.target || 1)), now:`najwięcej: ${best} powt.`, done: best >= g.target }; }
  const sets = workSets(logs, g.exId, "kg").filter(s => typeof s.load === "number"); if (!sets.length) return { pct:0, now:"jeszcze brak wpisów", done:false };
  const start = sets[0].load, best = Math.max(...sets.map(s => s.load)), t = Number(g.target) || 0;
  return { pct: best >= t ? 1 : t > start ? Math.max(0, (best - start) / (t - start)) : 0, now:`najwięcej: ${HZ.fmtKg(best)} kg`, done: best >= t };
};
HZ.goalText = g => { const ex = HZ.exById(g.exId) || {}; return `${ex.name || "Ćwiczenie"}: ` + (g.kind === "band" ? (g.target === "none" ? "bez gumy" : HZ.bandFull(g.target)) : g.kind === "reps" ? `${g.target} powtórzeń w serii` : `${HZ.fmtKg(g.target)} kg`); };
/* goals card: list with progress bars + (optional) add form. onSave(newList) persists. */
HZ.goalsCard = (goals, logs, onSave, opts = {}) => {
  const st = HZ.goalsCard.st = HZ.goalsCard.st || {}; const key = opts.key || "me"; const f = st[key] = st[key] || { open:false };
  const rows = (goals || []).map((g, i) => { const p = HZ.goalProgress(g, logs) || { pct:0, now:"" };
    return el("div", { class:"goal" + (p.done ? " done" : "") },
      el("div", { class:"row between", style:"flex-wrap:nowrap;gap:8px" }, el("b", { text:(p.done ? "✓ " : "") + HZ.goalText(g) }),
        onSave ? el("button", { type:"button", class:"ghost small", "aria-label":"Usuń cel", onclick(){ onSave(goals.filter((_, j) => j !== i)); }, text:"✕" }) : null),
      el("div", { class:"gbar", role:"progressbar", "aria-valuemin":"0", "aria-valuemax":"100", "aria-valuenow":String(Math.round(p.pct * 100)) }, el("span", { style:`width:${Math.round(p.pct * 100)}%` })),
      el("span", { class:"small muted", text:`${p.now}${g.by === "coach" ? " · cel od trenera" : ""}${p.done ? " · cel osiągnięty!" : ` · ${Math.round(p.pct * 100)}%`}` })); });
  const exs = S.config.exercises.filter(e => e.name && e.name.trim());
  let form = null;
  if (onSave && f.open){ const ex = HZ.exById(f.exId) || exs[0]; if (ex && !f.exId) f.exId = ex.id;
    const kinds = ex ? HZ.modesOf(ex).map(m => m === "band" ? ["band", "Guma"] : ["kg", "Ciężar (kg)"]).concat([["reps", "Powtórzenia"]]) : [];
    if (!f.kind || !kinds.some(k => k[0] === f.kind)) f.kind = kinds[0] ? kinds[0][0] : "kg";
    const tgt = f.kind === "band" ? el("select", { id:`goal-t-${key}`, value:f.target || "none", onchange(e){ f.target = e.target.value; } }, el("option", { value:"none", text:"Bez gumy" }), S.config.bands.map(b => el("option", { value:b.id, text:b.name })))
      : el("input", { id:`goal-t-${key}`, inputmode:"decimal", placeholder: f.kind === "reps" ? "np. 10" : "np. 60", value:f.target || "", oninput(e){ f.target = e.target.value; } });
    form = el("div", { class:"stack goal-form" },
      el("label", { class:"f" }, "Ćwiczenie", el("select", { id:`goal-ex-${key}`, value:f.exId, onchange(e){ f.exId = e.target.value; f.kind = null; f.target = ""; opts.rerender(); } }, exs.map(e => el("option", { value:e.id, text:e.name })))),
      el("div", { class:"grid2" }, el("label", { class:"f" }, "Rodzaj celu", el("select", { id:`goal-k-${key}`, value:f.kind, onchange(e){ f.kind = e.target.value; f.target = ""; opts.rerender(); } }, kinds.map(([v, t]) => el("option", { value:v, text:t })))),
        el("label", { class:"f" }, f.kind === "band" ? "Cel" : f.kind === "reps" ? "Powtórzeń w serii" : "Ciężar (kg)", tgt)),
      el("div", { class:"row" }, el("button", { class:"primary", onclick(){ const t = f.kind === "band" ? (f.target || "none") : HZ.parseNum(f.target);
          if (f.kind !== "band" && !(t > 0)){ HZ.toast("Wpisz wartość celu"); return; }
          onSave([...(goals || []), { id:HZ.uuid().slice(0, 8), exId:f.exId, kind:f.kind, target:t, by:opts.by || "me", at:HZ.todayISO() }].slice(-8)); st[key] = { open:false }; }, text:"Dodaj cel" }),
        el("button", { class:"ghost", onclick(){ f.open = false; opts.rerender(); }, text:"Anuluj" }))); }
  return el("div", { class:"card" }, el("h3", { text: opts.title || "Cele" }),
    rows.length ? el("div", { class:"stack", style:"gap:12px" }, rows) : el("p", { class:"small muted", text: opts.empty || "Ustaw cel, np. podciąganie bez gumy albo 60 kg w przysiadzie – zobaczysz, ile już masz." }),
    form || (onSave && (goals || []).length < 8 ? el("button", { style:"align-self:flex-start", onclick(){ f.open = true; opts.rerender(); }, text:"+ Dodaj cel" }) : null));
};

/* ---------- records from the trainer ---------- */
HZ.recordsCard = (list, opts = {}) => (list && list.length) || opts.edit ? el("div", { class:"card" }, el("h3", { text: opts.title || "Rekordy (wpisane przez trenera)" }),
  list && list.length ? el("div", { class:"list" }, [...list].sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(r => el("div", { class:"row between rec", style:"flex-wrap:nowrap" },
    el("span", {}, el("b", { text:(HZ.exById(r.exId) || {}).name || r.exName || "Ćwiczenie" }), el("span", { text:" · " + r.value })),
    el("span", { class:"row", style:"gap:6px;flex-wrap:nowrap" }, el("span", { class:"small muted", text:HZ.fmtDate(r.date) }), opts.onDelete ? el("button", { class:"ghost small", "aria-label":"Usuń rekord", onclick(){ opts.onDelete(r); }, text:"✕" }) : null)))) : el("p", { class:"small muted", text:"Brak rekordów." }),
  opts.edit || null) : null;

/* ---------- calendar (.ics): weekly class with a reminder 2 h before ---------- */
HZ.icsDownload = sch => {
  const DAY = ["SU","MO","TU","WE","TH","FR","SA"], [hh, mm] = String(sch.time || "18:00").split(":").map(Number), dur = Number(sch.dur) || 60;
  const d = new Date(); d.setDate(d.getDate() + ((Number(sch.day) - d.getDay() + 7) % 7)); const p = n => String(n).padStart(2, "0");
  const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`, end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm + dur);
  const ics = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Hubzone//e-Dziennik//PL","CALSCALE:GREGORIAN","BEGIN:VEVENT",`UID:hubzone-${ymd}-${hh}${mm}@hubzone`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;TZID=Europe/Warsaw:${ymd}T${p(hh)}${p(mm)}00`, `DTEND;TZID=Europe/Warsaw:${end.getFullYear()}${p(end.getMonth() + 1)}${p(end.getDate())}T${p(end.getHours())}${p(end.getMinutes())}00`,
    `RRULE:FREQ=WEEKLY;BYDAY=${DAY[Number(sch.day) || 5]}`, "SUMMARY:Trening Hubzone Weightlifting", sch.place ? `LOCATION:${String(sch.place).replace(/[,;\n]/g, " ")}` : null,
    `DESCRIPTION:Wpisz wyniki w e-Dzienniku: ${location.origin}${location.pathname.replace(/admin\.html$/, "")}`,
    "BEGIN:VALARM","ACTION:DISPLAY","DESCRIPTION:Trening za 2 godziny","TRIGGER:-PT2H","END:VALARM","END:VEVENT","END:VCALENDAR"].filter(Boolean).join("\r\n");
  const a = el("a", { href:URL.createObjectURL(new Blob([ics], { type:"text/calendar" })), download:"trening-hubzone.ics" }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
HZ.DAY_NAMES = ["niedziela","poniedziałek","wtorek","środa","czwartek","piątek","sobota"];
HZ.reminderCard = () => { const s = S.config.schedule; if (!s) return null;
  return el("div", { class:"card" }, el("h3", { text:"Przypomnienie o zajęciach" }),
    el("p", { class:"small muted", text:`Zajęcia: ${HZ.DAY_NAMES[Number(s.day)]}, ${s.time}${s.place ? " · " + s.place : ""}. Dodaj je do kalendarza w telefonie – przypomni Ci 2 godziny przed treningiem.` }),
    el("button", { style:"align-self:flex-start", onclick(){ HZ.icsDownload(s); }, text:"📅 Dodaj do kalendarza" })); };

/* ---------- announcement from the trainer ---------- */
HZ.announceBar = (closable = true) => { const a = S.config.announce; if (!a || !a.text) return null;
  if (a.until && a.until < HZ.todayISO()) return null;
  const k = "hz-ann-" + (a.at || a.text).slice(0, 40); if (closable && HZ.LS.get(k)) return null;
  return el("div", { class:"announce", role:"status" }, el("span", { class:"ann-ic", "aria-hidden":"true", text:"📢" }), el("div", { class:"stack", style:"gap:2px;flex:1;min-width:0" }, el("b", { text:"Od trenera" }), el("span", { style:"white-space:pre-wrap", text:a.text })),
    closable ? el("button", { type:"button", class:"ghost", "aria-label":"Zamknij ogłoszenie", onclick(e){ HZ.LS.set(k, true); e.currentTarget.closest(".announce").remove(); }, text:"✕" }) : null); };

/* ---------- CSV export (opens in Excel; ; separated, with BOM for Polish letters) ---------- */
HZ.csvDownload = (name, rows) => { const esc = v => { const s = v == null ? "" : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = "﻿" + rows.map(r => r.map(esc).join(";")).join("\r\n");
  const a = el("a", { href:URL.createObjectURL(new Blob([csv], { type:"text/csv;charset=utf-8" })), download:name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
HZ.logsCsvRows = (logs, nameOf) => { const rows = [["Data", "Osoba", "Trening", "Ćwiczenie", "Tryb", "Seria", "Ciężar / guma", "Powtórzenia", "RIR", "Zmęczenie", "Notatka"]];
  for (const l of [...logs].sort((a, b) => (a.date || "").localeCompare(b.date || ""))) for (const e of l.entries || []){ let wn = 0, rn = 0;
    for (const s of e.sets || []) rows.push([l.date, nameOf(l.user_id), l.own ? "własny" : (l.title || ""), e.exName || (HZ.exById(e.exId) || {}).name || "", e.type === "band" ? "guma" : "kg", s.warmup ? "W" + (++wn) : String(++rn),
      typeof s.load === "number" ? String(s.load).replace(".", ",") : s.load ? HZ.loadName({ type:e.type }, s.load) : "", s.reps ?? "", s.rir ?? "", l.fatigue ?? "", (l.note || "").replace(/\s+/g, " ")]); }
  return rows; };
})();


/* =====================================================================
   Champions of the month: frozen winners, crowns next to names,
   hall of fame, winners card on the first class of the month, badges
   ===================================================================== */
(function(){
const { el } = HZ, S = HZ.S;
const CATS = [["points", "📅", "Regularność", "Niebieski talerz – regularność"], ["adj", "💪", "Siła", "Czerwony talerz – siła"], ["progress", "📈", "Postęp", "Żółty talerz – postęp"]];
HZ.CHAMP_CATS = CATS;
/* shiny barbell plates instead of crowns: blue 20 kg = regularność, red 25 kg = siła, yellow 15 kg = postęp */
HZ.PLATE = { points:["#60a5fa", "#1d4ed8", "#0b2a6b", "20"], adj:["#f87171", "#c81e1e", "#5c0b0b", "25"], progress:["#fde047", "#d4a106", "#6b4f02", "15"] };
let plateN = 0;
HZ.plate = (cat = "points", size = 22, o = {}) => { const [c1, c2, c3, kg] = HZ.PLATE[cat] || HZ.PLATE.points, id = "pl" + (++plateN), big = size >= 40;
  const span = document.createElement("span"); span.className = "plate" + (o.cls ? " " + o.cls : ""); span.style.width = span.style.height = size + "px"; span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 120 120" width="${size}" height="${size}"><defs>
<radialGradient id="b${id}" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="${c1}"/><stop offset=".55" stop-color="${c2}"/><stop offset="1" stop-color="${c3}"/></radialGradient>
<linearGradient id="r${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient>
<radialGradient id="h${id}" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".5" stop-color="#b8c0c8"/><stop offset="1" stop-color="#5b646e"/></radialGradient>
<linearGradient id="s${id}" x1="0" y1="0" x2="1" y2="1"><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset=".56" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="k${id}"><circle cx="60" cy="60" r="56"/></clipPath></defs>
<circle cx="60" cy="60" r="56" fill="url(#b${id})"/><circle cx="60" cy="60" r="55" fill="none" stroke="url(#r${id})" stroke-width="3"/>
<circle cx="60" cy="60" r="47" fill="none" stroke="#000" stroke-opacity=".28" stroke-width="2.5"/><circle cx="60" cy="60" r="45.5" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="1"/>
<circle cx="60" cy="60" r="31" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/><circle cx="60" cy="60" r="29.8" fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="1"/>
${big ? `<text x="60" y="31" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="800" font-size="11" fill="#fff" fill-opacity=".92">${kg} KG</text><text x="60" y="97" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="7.5" letter-spacing="1.2" fill="#fff" fill-opacity=".75">HUBZONE</text>` : ""}
<circle cx="60" cy="60" r="15" fill="url(#h${id})"/><circle cx="60" cy="60" r="15" fill="none" stroke="#2b3138" stroke-width="1"/>
<circle cx="60" cy="60" r="7.5" fill="#0d1116"/><circle cx="60" cy="60" r="7.5" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".8"/>
<g clip-path="url(#k${id})"><rect class="plate-shine" x="-40" y="-40" width="200" height="200" fill="url(#s${id})"><animateTransform attributeName="transform" type="translate" values="-90 -90;90 90;90 90" keyTimes="0;.5;1" dur="${3 + (plateN % 5) * .4}s" repeatCount="indefinite"/></rect></g>
<path d="M24 38 A44 44 0 0 1 58 16" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/></svg>`;
  return span; };
/* small overlapping stack (one plate per category won, or all three as a generic icon) */
HZ.plates = (cats = ["points", "adj", "progress"], size = 18, cls) => { const w = document.createElement("span"); w.className = "plates" + (cls ? " " + cls : ""); cats.forEach(c => w.append(HZ.plate(c, size))); return w; };
HZ.platesTxt = n => HZ.plural(n, "talerz", "talerze", "talerzy");
const nextMonth = k => { const [y, m] = k.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };
const prevMonth = k => { const [y, m] = k.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
HZ.prevMonthKey = () => prevMonth(HZ.monthKey());
S.champs = S.champs || [];
/* rotating plates: last month's holder can't win the same plate again (from HZ.PROG_FROM); the table itself stays as it is */
HZ.plateHolders = (cat, k = HZ.monthKey()) => { if (k < HZ.PROG_FROM.slice(0, 7)) return []; const d = S.champs.find(c => c.id === prevMonth(k)); return ((d && (d.w || {})[cat]) || []).map(x => x.id); };
HZ.plateRace = (rows, cat, val, k) => { const h = HZ.plateHolders(cat, k), free = rows.filter(r => !h.includes(r.id)); return free.some(r => val(r) > 0) ? free : rows; };
/* the month that is "crowned" right now = last month (crowns stay for the whole next month) */
HZ.crownsNow = () => { const d = S.champs.find(c => c.id === HZ.prevMonthKey()); return d || null; };
HZ.champKeys = id => { const d = HZ.crownsNow(); if (!d || !id) return []; return CATS.filter(([k]) => ((d.w || {})[k] || []).some(x => x.id === id)).map(c => c[0]); };
HZ.champCats = id => { const d = HZ.crownsNow(); if (!d || !id) return []; return CATS.filter(([k]) => ((d.w || {})[k] || []).some(x => x.id === id)).map(c => c[3]); };
HZ.crownCount = id => S.champs.reduce((n, d) => n + CATS.filter(([k]) => ((d.w || {})[k] || []).some(x => x.id === id)).length, 0);
/* trainer panel: compute and save the winners of every finished month that has no record yet */
HZ.freezeChampions = async ({ users, logs, appr, hidden }) => {
  const done = new Set(S.champs.map(c => c.id)), first = HZ.sortedWorkouts()[0]; if (!first) return 0;
  const cur = HZ.monthKey(); let k = first.date.slice(0, 7), saved = 0;
  const clients = users.filter(u => !u.is_admin && u.consent && u.consent.ranking && !(hidden || new Set()).has(u.id));
  while (k < cur){
    if (!done.has(k) && HZ.sortedWorkouts().some(w => w.date.startsWith(k))){
      const end = nextMonth(k) + "-01", rows = [];
      for (const c of clients){ const mine = logs.filter(l => l.user_id === c.id && (l.date || "") < end); if (!mine.some(l => (l.date || "").startsWith(k))) continue;
        const bw = c.consent.health ? c.bodyweight : null, bwUse = bw > 0 ? bw : c.sex === "K" ? 65 : c.sex === "M" ? 80 : 75;
        const m = HZ.computeStats(mine, appr || {}, { from:k + "-01", to:end, bw:bwUse }), full = HZ.rankFull(mine, appr || {}, bw, c.birthYear, c.sex, end > HZ.SEASON.start ? HZ.SEASON.start : null);   // months before the current season: whole history up to that month
        rows.push({ id:c.id, name:c.name || "", points:m.points || 0, adj:(full.sc && full.sc.main) || 0, beats:m.beats || 0, pct:Math.max(0, m.progress || 0) }); }
      const top = (cat, val, fmt, raw) => { const race = HZ.plateRace(rows, cat, val, k), best = Math.max(0, ...race.map(val)); return best > 0 ? race.filter(r => val(r) === best).slice(0, 3).map(r => ({ id:r.id, name:r.name, v:fmt(r), n:raw(r) })) : []; };
      const w = { points: top("points", r => r.points, r => `${r.points} pkt`, r => r.points), adj: top("adj", r => r.adj, r => `${r.adj} pkt siły`, r => r.adj),
        progress: top("progress", r => r.beats * 1000 + Math.min(999, r.pct), r => `${r.beats} ${HZ.plural(r.beats, "pobicie", "pobicia", "pobić")}` + (r.pct ? ` · +${String(r.pct).replace(".", ",")}%` : ""), r => r.beats) };
      const doc = { k, w, at:new Date().toISOString() }; const r = await HZ.api.saveChampions(k, doc);
      if (!r.error){ S.champs.push({ id:k, ...doc }); saved++; } else { HZ.champErr = r.error; break; } }
    k = nextMonth(k); }
  S.champs.sort((a, b) => a.id.localeCompare(b.id)); return saved;
};
HZ.loadChampions = async () => { const r = await HZ.api.champions(); if (!r.error) S.champs = r.data || []; return S.champs; };
/* avatar with a crown for last month's winners */
const baseAvatar = HZ.avatar;
HZ.avatar = (r, cls) => { const a = baseAvatar(r, cls), cats = r ? HZ.champCats(r.id) : [];
  if (!cats.length || /cpod-av|av-xl/.test(cls || "")) return a;
  return el("span", { class:"av-crowned", title:cats.join(" · ") + ` – ${HZ.monthName(HZ.prevMonthKey()).split(" ")[0]}` }, a, HZ.plates(HZ.champKeys(r.id), 18, "av-crown")); };
/* winners card: everyone sees it on the first class of the month */
HZ.firstClassOfMonth = () => { const t = HZ.todayISO(), k = t.slice(0, 7); const first = HZ.sortedWorkouts().find(w => w.date.startsWith(k)); return !!first && first.date === t; };
HZ.winnersCard = (opts = {}) => {
  const d = opts.doc || HZ.crownsNow(); if (!d) return null; const any = CATS.some(([k]) => ((d.w || {})[k] || []).length); if (!any) return null;
  if (!opts.force && !HZ.firstClassOfMonth()) return null;
  const key = "hz-wincard-" + d.id; if (!opts.force && HZ.LS.get(key)) return null;
  const live = !!opts.live;
  const users = opts.users || {}; const mon = HZ.monthName(d.id).split(" ")[0];
  const card = el("section", { class:"wincard" + (live ? " live" : ""), "aria-label":opts.title || `Zwycięzcy – ${mon}` },
    el("div", { class:"wc-head" }, el("span", { class:"wc-trophy", "aria-hidden":"true", text:"🏆" }),
      el("div", { class:"stack", style:"gap:0" }, el("b", { class:"wc-title", text:opts.title || `Zwycięzcy – ${mon}` }), el("span", { class:"small", text: live ? "Tak wygląda walka o talerze – zwycięzcy zapiszą się po ostatnim dniu miesiąca." : "Brawo! Talerz zostaje przy zdjęciu przez cały miesiąc." })),
      opts.force || opts.noClose ? null : el("button", { type:"button", class:"ghost wc-x", "aria-label":"Zamknij", onclick(e){ HZ.LS.set(key, true); e.currentTarget.closest(".wincard").remove(); }, text:"✕" })),
    el("div", { class:"wc-cols" }, CATS.map(([k, ico, label]) => { const ws = (d.w || {})[k] || [];
      return el("div", { class:"wc-col" + (ws.length ? "" : " empty") }, el("span", { class:"wc-cat" }, HZ.plate(k, 18), " " + label),
        el("div", { class:"wc-avs" }, ws.length ? ws.map(x => el("span", { class:"wc-av tap", role:"button", tabindex:"0", title:"Pokaż profil", onclick(){ HZ.profileSheet({ ...(users[x.id] || {}), ...x }, { plate:k, caption:`${label} · ${mon}${x.v ? " · " + x.v : ""}` }); } }, baseAvatar({ ...(users[x.id] || {}), ...x, photo:(users[x.id] || {}).photo || x.photo }, "av av-lg"), HZ.plate(k, 22, { cls:"wc-cr" }))) : el("span", { class:"muted", text:"–" })),
        el("b", { class:"wc-name", text: ws.map(x => x.name).join(" & ") || "nikt" }), el("span", { class:"small wc-val", text: ws[0] ? ws[0].v : "" })); })));
  return card;
};
/* hall of fame (ranking tab) */
HZ.hallOfFame = (users = {}) => {
  const months = [...S.champs].filter(d => CATS.some(([k]) => ((d.w || {})[k] || []).length)).reverse(); if (!months.length) return null;
  const tally = {}; for (const d of months) for (const [k] of CATS) for (const x of (d.w || {})[k] || []){ const t = tally[x.id] = tally[x.id] || { id:x.id, name:x.name, n:0 }; t.n++; t.name = x.name; }
  const leaders = Object.values(tally).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "pl")).slice(0, 5);
  return el("div", { class:"card hof" }, el("div", { class:"row between" }, el("h3", { text:"🏛️ Zwycięzcy miesięcy" }), null),
    leaders.length ? el("div", { class:"hof-lead" }, leaders.map((t, i) => el("span", { class:"hof-chip" + (i === 0 ? " top" : "") }, baseAvatar({ ...(users[t.id] || {}), ...t }, "av av-sm"), el("b", { text:t.name }), el("span", { class:"hof-n", text:`${t.n} ${HZ.platesTxt(t.n)}` })))) : null,
    el("div", { class:"hof-months" }, months.map(d => el("div", { class:"hof-m" + (d.id === HZ.prevMonthKey() ? " now" : "") },
      el("span", { class:"hof-mn", text: HZ.monthName(d.id) }),
      CATS.map(([k, ico, label]) => { const ws = (d.w || {})[k] || []; return el("div", { class:"hof-row" }, el("span", { class:"hof-cat", title:label, text:ico }),
        ws.length ? el("span", { class:"hof-w" }, ws.map(x => el("span", { class:"hof-p" }, baseAvatar({ ...(users[x.id] || {}), ...x }, "av av-sm"), el("b", { text:x.name })))) : el("span", { class:"muted small", text:"–" }),
        el("span", { class:"small muted hof-v", text: ws[0] ? ws[0].v : "" })); })))));
};
/* badges for crowns */
const baseBadges = HZ.badgeList;
HZ.badgeList = logs => { const list = baseBadges(logs), uid = (logs.find(l => l.user_id) || {}).user_id; if (!uid) return list;
  const mine = CATS.filter(([k]) => S.champs.some(d => ((d.w || {})[k] || []).some(x => x.id === uid))).length, n = HZ.crownCount(uid);
  return [...list,
    { ic:"🏋️", name:"Pierwszy talerz", got:n >= 1, hint:"Wygraj miesiąc w dowolnej tabeli" },
    { ic:"🎖️", name:"3 talerze", got:n >= 3, hint:`${Math.min(n, 3)}/3 talerzy` },
    { ic:"💎", name:"Talerz w każdej tabeli", got:mine >= 3, hint:`${mine}/3 tabel: regularność, siła, postęp` }]; };
})();

/* ---------- Galeria sław: its own section ---------- */
(function(){
const { el } = HZ, S = HZ.S, CATS = HZ.CHAMP_CATS;
/* current month, live: who would get the crowns if the month ended today (from the ranking rows) */
HZ.liveChampDoc = rows => { const k = HZ.monthKey(), mm = r => r.m && r.m.k === k ? r.m : {}, vis = (rows || []).filter(r => !r.hidden);
  const top = (cat, val, fmt) => { const race = HZ.plateRace(vis, cat, val, k), best = Math.max(0, ...race.map(val)); return best > 0 ? race.filter(r => val(r) === best).slice(0, 3).map(r => ({ id:r.id, name:r.name || "", v:fmt(r) })) : []; };
  return { id:k, live:true, w:{ points: top("points", r => mm(r).points || 0, r => `${mm(r).points} pkt`),
    adj: top("adj", r => (r.sc && r.sc.main) || 0, r => `${r.sc.main} pkt siły`),
    progress: top("progress", r => (mm(r).prs || 0) * 1000 + Math.max(0, Math.min(999, mm(r).progress || 0)), r => `${mm(r).prs || 0} ${HZ.plural(mm(r).prs || 0, "pobicie", "pobicia", "pobić")}` + (mm(r).progress > 0 ? ` · +${String(mm(r).progress).replace(".", ",")}%` : "")) } }; };
/* finished season: podium card (1–2–3 on coloured steps) */
HZ.seasonCard = (rows = [], o = {}) => { const S1 = HZ.SEASONS[HZ.SEASONS.length - 1]; if (!S1) return null;
  const f = d => d.split("-").reverse().slice(0, 2).join(".");
  const find = name => (rows || []).find(r => (r.name || "").trim() === name) || { id:"", name };
  const order = [1, 0, 2].filter(i => S1.podium[i]);
  return el("div", { class:"card season-end" },
    el("span", { class:"eyebrow", text:`🏁 Sezon ${S1.n} zakończony · ${f(S1.from)}–${f(S1.to)}.${S1.to.slice(0, 4)}` }),
    el("h2", { text:"Zwycięzcy sezonu" }),
    el("div", { class:"podium season-pod" }, order.map(i => { const r = find(S1.podium[i]);
      return el("button", { type:"button", class:`pod p${i + 1}`, onclick(){ if (r.id) HZ.profileSheet(r); } },
        el("span", { class:"pod-av" }, HZ.avatar(r, "av av-lg")), el("b", { class:"pod-name", text:S1.podium[i] }),
        el("span", { class:"small muted", text:["Karnet open", "Trening personalny", "Kreatyna"][i] })); })),
    S1.note ? el("p", { class:"small muted", text:S1.note }) : null,
    el("p", { class:"small", text:`Sezon ${HZ.SEASON.n} trwa od ${f(HZ.SEASON.start)}: tabele liczą się od zera, ale Twoje rekordy zostają – nie ma ponownej kalibracji, a pobicia liczą się względem całej historii.` }));
};
HZ.hallPage = (users = {}, meId = null, rows = null, rerender = null) => { if (rows) HZ.profileRows = rows;
  const board0 = HZ.allTimeBoard(rows, meId, users, { switchable:true, rerender });
  const open = x => ({ role:"button", tabindex:"0", title:"Pokaż profil", onclick(e){ e.stopPropagation(); HZ.profileSheet({ ...(users[x.id] || {}), ...x, name:(users[x.id] || {}).name || x.name }); }, onkeydown(e){ if (e.key === "Enter") HZ.profileSheet({ ...(users[x.id] || {}), ...x }); } });
  const months = [...S.champs].filter(d => CATS.some(([k]) => ((d.w || {})[k] || []).length)).reverse();
  const av = (x, cls = "av av-sm") => HZ.avatar({ ...(users[x.id] || {}), ...x, photo:(users[x.id] || {}).photo || x.photo }, cls);
  const tally = {}; for (const d of months) for (const [k] of CATS) for (const x of (d.w || {})[k] || []){ const t = tally[x.id] = tally[x.id] || { id:x.id, name:x.name, n:0, cats:{} }; t.n++; t.cats[k] = (t.cats[k] || 0) + 1; t.name = x.name; }
  const leaders = Object.values(tally).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "pl"));
  const mine = meId ? (tally[meId] || { n:0 }).n : null;
  const nxt = (() => { const [y, m] = HZ.monthKey().split("-").map(Number); return new Date(y, m, 1); })();
  const daysLeft = Math.max(0, Math.ceil((nxt - new Date()) / 864e5));
  const hero = el("section", { class:"fame-hero" },
    el("h2", { text:"Tabela" }),
    el("p", { text:"Tabela sezonu i zwycięzcy miesięcy." }),
    el("div", { class:"fame-stats" },
      el("span", {}, el("b", { text:String(months.length) }), el("small", { text: HZ.plural(months.length, "miesiąc", "miesiące", "miesięcy") })),
      el("span", {}, el("b", { text:String(leaders.length) }), el("small", { text: HZ.plural(leaders.length, "zwycięzca", "zwycięzców", "zwycięzców") })),
      mine != null ? el("span", { class:"me" }, el("b", { text:String(mine) }), el("small", { text:"Twoje talerze" })) : null),
    el("span", { class:"fame-next", text:`Do końca ${["stycznia","lutego","marca","kwietnia","maja","czerwca","lipca","sierpnia","września","października","listopada","grudnia"][Number(HZ.monthKey().slice(5)) - 1]} ${HZ.plural(daysLeft, "został", "zostały", "zostało")} ${daysLeft} ${HZ.plural(daysLeft, "dzień", "dni", "dni")} – walcz o talerz!` }));
  const liveDoc = rows ? HZ.liveChampDoc(rows) : null, mon = HZ.monthName().split(" ")[0];
  /* same mini podium as "królują" in the ranking, in blue: the fight for this month's crowns */
  const liveCard = liveDoc ? HZ.monthCrown(rows, meId, null, { cls:"fight", head: Mon => `${Mon} · walcz o talerze` }) : null;
  const sc = null;   // season winners card hidden (everyone knows them)
  if (!months.length) return [el("div", { class:"card fame-empty" }, el("span", { class:"fame-big", "aria-hidden":"true" }, HZ.plates(undefined, 34)),
    el("b", { text:"Pierwsi zwycięzcy pojawią się po zakończeniu miesiąca" }), el("span", { class:"small muted", text:"Lista uzupełnia się sama na początku nowego miesiąca." }))];
  const now = months[0];
  const kings = HZ.winnersCard({ force:true, users, noClose:true, title: now.id === HZ.prevMonthKey() ? `Zwycięzcy – ${HZ.monthName(now.id).split(" ")[0]}` : `Ostatni zwycięzcy – ${HZ.monthName(now.id)}` });
  const medal = i => i < 3 ? HZ.medal(i + 1, true) : el("span", { class:"fame-pl", text:String(i + 1) });
  const board = el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text:"Najwięcej talerzy" }), el("span", { class:"small muted", text:"od początku" })),
    el("div", { class:"fame-board" }, leaders.slice(0, 10).map((t, i) => { const place = 1 + leaders.filter(x => x.n > t.n).length - 1;
      return el("div", { class:"fame-row tap" + (t.id === meId ? " me" : "") + (i === 0 ? " first" : ""), ...open(t) }, medal(place), av(t, "av"),
        el("div", { class:"stack", style:"gap:1px;min-width:0" }, el("b", { text:t.name }), el("span", { class:"small muted", class:"small muted plate-cnt" }, CATS.filter(([k]) => t.cats[k]).map(([k]) => el("span", {}, HZ.plate(k, 14), `×${t.cats[k]}`)))),
        el("span", { class:"fame-crowns", text:`${t.n} ${HZ.platesTxt(t.n)}` })); })));
  const timeline = el("div", { class:"card" }, el("h3", { text:"Miesiąc po miesiącu" }),
    el("div", { class:"fame-tl" }, months.map(d => el("div", { class:"fame-m" + (d.id === HZ.prevMonthKey() ? " now" : "") },
      el("div", { class:"fame-dot", "aria-hidden":"true" }),
      el("div", { class:"stack", style:"gap:6px;min-width:0;flex:1" }, el("span", { class:"fame-mn", text:HZ.monthName(d.id) }),
        CATS.map(([k, ico, label]) => { const ws = (d.w || {})[k] || []; return el("div", { class:"hof-row" }, el("span", { class:"hof-cat", title:label, text:ico }),
          ws.length ? el("span", { class:"hof-w" }, ws.map(x => el("span", { class:"hof-p tap" + (x.id === meId ? " me" : ""), ...open(x) }, av(x), el("b", { text:x.name })))) : el("span", { class:"muted small", text:"–" }),
          el("span", { class:"small muted hof-v", text: ws[0] ? ws[0].v : "" })); }))))));
  return [kings, board];
};
})();

/* ---------- one ranking page: this month / season / winners (+ the trainer's own tab) ---------- */
(function(){
const { el } = HZ, S = HZ.S; let tab = "month";
HZ.rankTab = k => { tab = k; };
HZ.rankPage = (o) => { const { rows, users, meId, rerender } = o, mon = HZ.monthName().split(" ")[0];
  const tabs = [["month", mon[0].toUpperCase() + mon.slice(1)], ["season", HZ.seasonLabel()], ["winners", "Zwycięzcy"], ...(o.trainer ? [["trainer", "Dla trenera"]] : [])];
  if (!tabs.some(t => t[0] === tab)) tab = "month";
  const sw = el("div", { class:"subtabs", role:"group", "aria-label":"Który ranking" }, tabs.map(([k, t]) => el("button", { type:"button", "aria-pressed":String(tab === k), onclick(){ tab = k; rerender(); }, text:t })));
  if (tab === "season"){ const [y, m, d] = HZ.SEASON.start.split("-"); return [sw, el("p", { class:"small muted sub-lead", text:`Wszystkie treningi od ${d}.${m}.${y}.` }), HZ.allTimeBoard(rows, meId, users, { switchable:true, rerender })]; }
  if (tab === "winners") return [sw, el("p", { class:"small muted sub-lead", text:"Najlepsi w każdym miesiącu dostają talerz przy zdjęciu: niebieski za regularność, czerwony za siłę, żółty za postęp. Od stycznia 2027 nie można obronić tego samego talerza miesiąc po miesiącu." }), ...HZ.hallPage(users, meId, rows, rerender), meId && !o.noCase ? HZ.trophyCase(meId) : null];
  if (tab === "trainer") return [sw, ...o.trainer()];
  return [sw, el("p", { class:"small muted sub-lead", text:"Od 1. dnia miesiąca każdy zaczyna od zera." }), ...HZ.rankingView(rows, meId, rerender, { ...o.view, plain:true })]; };
})();

/* ---------- streak (🔥 classes in a row) – visible chip ---------- */
HZ.streakChip = (logs, opts = {}) => {
  const st = HZ.computeStats(logs || [], {}, {}), n = st.streak || 0, next = HZ.streakBonus(n + 1);
  const today = HZ.todayISO(), todayW = HZ.sortedWorkouts().find(w => w.date === today), doneToday = todayW && (logs || []).some(l => l.workout_id === todayW.id);
  const txt = n === 0 ? `Zacznij serię: drugi trening z rzędu da +${HZ.streakBonus(2)} pkt bonusu` : doneToday ? `Dzisiejszy trening zaliczony – bonus +${HZ.streakBonus(n)} pkt` : `Następny trening z rzędu: +${next} pkt bonusu`;
  return HZ.el("div", { class:"streak" + (n >= 3 ? " hot" : "") + (n === 0 ? " zero" : ""), role:"status" },
    HZ.el("span", { class:"st-fire", "aria-hidden":"true", text:"🔥" }),
    HZ.el("div", { class:"stack", style:"gap:0;min-width:0" }, HZ.el("b", { text: n ? `${n} ${HZ.plural(n, "trening", "treningi", "treningów")} z rzędu` : "Brak serii" }), HZ.el("span", { class:"small", text:txt })),
    st.longest > n ? HZ.el("span", { class:"st-best small", text:`rekord: ${st.longest}` }) : null);
};

HZ.streakPill = logs => { const st = HZ.computeStats(logs || []), n = st.streak || 0;
  return HZ.el("span", { class:"st-pill" + (n ? "" : " zero"), role:"status", title:`Najdłużej: ${st.longest || 0}`, "aria-label":`${n} ${HZ.plural(n, "trening", "treningi", "treningów")} z rzędu` }, HZ.el("b", { text:`🔥 ${n}` }), HZ.el("span", { text:"z rzędu" })); };

/* ---------- participant profile (tap a name): short stats others can see ---------- */
(function(){
const { el } = HZ, S = HZ.S;
const ORDER = [/^\s*podci[aą]g/i, /^\s*dip/i, /^\s*przysiad/i];   // profile shows only the 3 main lifts: Podciąganie, Dip, Przysiad (not variants like "Negatyw podciągnięcie")
HZ.profileSheet = (r, po = {}) => {
  if (!r) return; const row = (HZ.profileRows || []).find(x => x.id === r.id) || r;
  document.querySelectorAll(".psheet-wrap").forEach(n => n.remove());
  const crowns = HZ.crownCount(row.id), cats = HZ.champCats(row.id), k = HZ.monthKey(), mm = row.m && row.m.k === k ? row.m : {};
  const tops = Object.entries(row.top || {}).map(([id, label]) => ({ ex:HZ.exById(id), label })).filter(x => x.ex && x.ex.name && ORDER.some(re => re.test(x.ex.name)))
    .sort((a, b) => { const ia = ORDER.findIndex(re => re.test(a.ex.name)), ib = ORDER.findIndex(re => re.test(b.ex.name)); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.ex.name.localeCompare(b.ex.name, "pl"); }).filter((x, i, arr) => arr.findIndex(y => ORDER.findIndex(re => re.test(y.ex.name)) === ORDER.findIndex(re => re.test(x.ex.name))) === i).slice(0, 3);   // one per lift
  const titles = S.champs.flatMap(d => HZ.CHAMP_CATS.filter(([c]) => ((d.w || {})[c] || []).some(x => x.id === row.id)).map(([, ico, , t]) => `${ico} ${t} – ${HZ.monthName(d.id)}`)).reverse().slice(0, 4);
  const stat = (v, l, cls) => el("div", { class:"ps-stat" + (cls ? " " + cls : "") }, el("b", { text:String(v) }), el("span", { text:l }));
  const close = () => { wrap.classList.add("out"); setTimeout(() => wrap.remove(), 180); document.removeEventListener("keydown", esc); };
  const esc = e => { if (e.key === "Escape") close(); };
  const sheet = el("div", { class:"psheet", role:"dialog", "aria-modal":"true", "aria-label":`Profil: ${row.name || "Uczestnik"}` },
    el("button", { type:"button", class:"ghost ps-x", "aria-label":"Zamknij", onclick:close, text:"✕" }),
    po.plate ? el("div", { class:"ps-plate" }, HZ.plate(po.plate, 112, { cls:"ps-plate-big" }), po.caption ? el("span", { class:"ps-plate-cap", text:po.caption }) : null)
      : HZ.champKeys(row.id).length ? (() => { const ks = HZ.champKeys(row.id), L = { points:"Regularność", adj:"Siła", progress:"Postęp" }, sz = ks.length === 1 ? 112 : ks.length === 2 ? 92 : 78;
        return el("div", { class:"ps-plate" }, el("span", { class:"ps-plates" }, ks.map(k => HZ.plate(k, sz, { cls:"ps-plate-big" }))),
          el("span", { class:"ps-plate-cap", text:`Talerz za ${HZ.monthName(HZ.prevMonthKey()).split(" ")[0]}: ${ks.map(k => L[k]).join(", ")}` })); })() : null,
    el("div", { class:"ps-head" }, el("span", { class:"ps-av" }, HZ.avatar(row, "av av-xl"), crowns && HZ.champKeys(row.id).length ? HZ.plates(HZ.champKeys(row.id), 30, "ps-crown") : null),
      el("h2", { text:row.name || "Uczestnik" }),
      cats.length ? el("span", { class:"ps-title", text:cats.join(" · ") }) : null,
      null),
    el("div", { class:"ps-stats" },
      stat(String(crowns), HZ.platesTxt(crowns), crowns ? "gold" : ""),
      stat(`🔥 ${row.streak || 0}`, `z rzędu · rekord ${row.longest || row.streak || 0}`),
      stat(row.workouts || 0, HZ.plural(row.workouts || 0, "trening", "treningi", "treningów")),
      stat(`${row.prs || 0}`, `${HZ.plural(row.prs || 0, "pobicie", "pobicia", "pobić")} siebie` + (row.progress > 0 ? ` · +${String(row.progress).replace(".", ",")}%` : "")),
      row.sc && row.sc.main ? stat(row.sc.main + (row.sc.est ? "*" : ""), "pkt siły") : null,
      mm.points ? stat(mm.points, `pkt w ${["styczniu","lutym","marcu","kwietniu","maju","czerwcu","lipcu","sierpniu","wrześniu","październiku","listopadzie","grudniu"][Number(k.slice(5)) - 1]}`) : null),
    tops.length ? el("div", { class:"ps-sec" }, el("b", { class:"ps-h", text:"Najlepsze wyniki" }),
      el("div", { class:"ps-tops" }, tops.map(t => el("div", { class:"ps-top" }, el("span", { text:t.ex.name }), el("b", { text:t.label }))))) : null,
    titles.length ? el("div", { class:"ps-sec" }, el("b", { class:"ps-h", text:"Trofea" }), el("div", { class:"stack", style:"gap:4px" }, titles.map(t => el("span", { class:"ps-trophy", text:t })))) : null);
  const wrap = el("div", { class:"psheet-wrap", onclick(e){ if (e.target === wrap) close(); } }, sheet);
  document.body.append(wrap); document.addEventListener("keydown", esc); setTimeout(() => { const b = sheet.querySelector(".ps-x"); if (b) b.focus(); }, 30);
};
})();

/* ---------- legends: all-time regularity, club records, dynasties, trophy case ---------- */
(function(){
const { el } = HZ, S = HZ.S, CATS = HZ.CHAMP_CATS;
const prof = (users, x) => ({ role:"button", tabindex:"0", onclick(e){ e.stopPropagation(); HZ.profileSheet({ ...(users[x.id] || {}), ...x }); } });
const avOf = (users, x, cls = "av") => HZ.avatar({ ...(users[x.id] || {}), ...x, photo:(users[x.id] || {}).photo || x.photo }, cls);
/* all-time regularity: the "legend" table, always visible */
let atSort = "points";   // all-time board metric (Sława): points = regularność, adj = siła, progress = postęp
HZ.allTimeBoard = (rows, meId, users = {}, opts = {}) => {
  const k = opts.switchable ? atSort : "points";
  const M = { points:{ t:`Regularność · ${HZ.seasonLabel()}`, sub:"Punkty za każdy trening i bonus za treningi z rzędu 🔥", val:r => r.points || 0, show:r => String(r.points || 0), meta:r => `${r.workouts || 0} tr. · 🔥 ${r.longest || r.streak || 0}` },
    adj:{ t:`Siła · ${HZ.seasonLabel()}`, sub:"Najlepsze wyniki z bojów głównych, wyrównane o masę ciała, płeć i wiek", val:r => (r.sc && r.sc.main) || 0, show:r => `${r.sc.main}${r.sc.est ? "*" : ""}`, meta:r => `${r.workouts || 0} tr.` },
    progress:{ t:`Postęp · ${HZ.seasonLabel()}`, sub:"Ile razy pobiłeś/-aś swój rekord. Przy remisie decyduje % wzrostu", val:r => (r.prs || 0) * 1000 + Math.max(0, Math.min(999, r.progress || 0)), show:r => `${r.prs || 0}`, meta:r => r.progress > 0 ? `+${String(r.progress).replace(".", ",")}%` : "" } }[k];
  const vis = (rows || []).filter(r => !r.hidden && M.val(r) > 0).sort((a, b) => M.val(b) - M.val(a) || (b.workouts || 0) - (a.workouts || 0));
  if (!vis.length && !opts.switchable) return null; const lim = opts.limit || 10, place = r => 1 + vis.filter(x => M.val(x) > M.val(r)).length;
  const me = meId ? vis.find(r => r.id === meId) : null, list = vis.slice(0, lim);
  return el("section", { class:"legend-board" + (opts.compact ? " compact" : "") },
    el("div", { class:"lb-head" }, el("span", { class:"lb-ic", "aria-hidden":"true", text:"🏆" }),
      el("div", { class:"stack", style:"gap:1px" }, el("b", { class:"lb-title", text:M.t }), el("span", { class:"small", text:M.sub })),
      opts.onMore ? el("button", { type:"button", class:"lb-more", onclick:opts.onMore, text:"Tabela ›" }) : null),
    opts.switchable ? el("div", { class:"modes big lb-sw", role:"group", "aria-label":"Tabela sezonu" }, [["points", "Regularność"], ["adj", "Siła"], ["progress", "Postęp"]].map(([key, label]) =>
      el("button", { type:"button", "aria-pressed":String(k === key), onclick(){ atSort = key; opts.rerender && opts.rerender(); }, text:label }))) : null,
    list.length ? el("div", { class:"lb-list" }, list.map(r => { const p = place(r);
      return el("div", { class:"lb-row tap p" + Math.min(p, 4) + (r.id === meId ? " me" : ""), ...prof(users, r) },
        p <= 3 ? HZ.medal(p, true) : el("span", { class:"lb-pl", text:String(p) }), avOf(users, r, "av av-sm"),
        el("b", { class:"lb-name", text:r.name || "Uczestnik" }),
        el("span", { class:"lb-meta small", text:M.meta(r) }),
        el("span", { class:"lb-fire" + ((r.streak || 0) >= 3 ? " hot" : ""), title:"Treningi z rzędu", text:`🔥 ${r.streak || 0}` }),
        el("span", { class:"lb-pts", text:M.show(r) })); })) : el("p", { class:"small muted", text:"Jeszcze brak wyników w tej tabeli." }),
    me && place(me) > lim ? el("div", { class:"lb-row tap me", ...prof(users, me) }, el("span", { class:"lb-pl", text:String(place(me)) }), avOf(users, me, "av av-sm"), el("b", { class:"lb-name", text:"Ty" }),
      el("span", { class:"lb-meta small", text:M.meta(me) }), el("span", { class:"lb-fire", text:`🔥 ${me.streak || 0}` }), el("span", { class:"lb-pts", text:M.show(me) })) : null,
    k === "adj" && vis.some(r => r.sc && r.sc.est) ? el("span", { class:"small muted", text:"* wynik szacunkowy – brak wpisanej masy ciała lub płci" }) : null);
};
/* club records (all time) */
HZ.clubRecords = (rows, users = {}) => {
  const vis = (rows || []).filter(r => !r.hidden), out = [];
  const best = (val, ic, title, fmt) => { const top = Math.max(0, ...vis.map(val)); if (!(top > 0)) return; const ws = vis.filter(r => val(r) === top).slice(0, 2); out.push({ ic, title, ws:ws.map(r => ({ id:r.id, name:r.name })), v:fmt(top) }); };
  best(r => r.longest || r.streak || 0, "🔥", "Najdłuższa seria", n => `${n} ${HZ.plural(n, "trening", "treningi", "treningów")} z rzędu`);
  best(r => r.workouts || 0, "📅", "Najwięcej treningów", n => `${n} ${HZ.plural(n, "trening", "treningi", "treningów")}`);
  best(r => (r.sc && r.sc.main) || 0, "💪", "Najwięcej punktów siły", n => `${n} pkt`);
  best(r => r.prs || 0, "📈", "Najwięcej pobić siebie", n => `${n} ${HZ.plural(n, "pobicie", "pobicia", "pobić")}`);
  const monthBest = (cat, ic, title, fmt) => { let top = 0, ws = [], when = ""; for (const d of S.champs) for (const x of (d.w || {})[cat] || []){ const n = x.n || parseInt(x.v, 10) || 0; if (n > top){ top = n; ws = [x]; when = d.id; } else if (n === top && n){ ws.push(x); } }
    if (top > 0) out.push({ ic, title, ws:ws.slice(0, 2), v:`${fmt(top)} – ${HZ.monthName(when)}` }); };
  monthBest("progress", "🚀", "Najwięcej pobić w miesiącu", n => `${n} ${HZ.plural(n, "pobicie", "pobicia", "pobić")}`);
  monthBest("points", "⭐", "Najlepszy miesiąc regularności", n => `${n} pkt`);
  const crowns = {}; for (const d of S.champs) for (const [k] of CATS) for (const x of (d.w || {})[k] || []){ crowns[x.id] = crowns[x.id] || { id:x.id, name:x.name, n:0 }; crowns[x.id].n++; }
  const cTop = Math.max(0, ...Object.values(crowns).map(c => c.n)); if (cTop > 0) out.push({ ic:"👑", title:"Najwięcej koron", ws:Object.values(crowns).filter(c => c.n === cTop).slice(0, 2), v:`${cTop}× 👑` });
  if (!out.length) return null;
  return el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text:"📜 Rekordy klubu" }), el("span", { class:"small muted", text:"wszech czasów" })),
    el("div", { class:"rec-grid" }, out.map(o => el("div", { class:"crec" }, el("span", { class:"crec-ic", "aria-hidden":"true", text:o.ic }),
      el("div", { class:"stack", style:"gap:2px;min-width:0" }, el("span", { class:"small muted", text:o.title }),
        el("span", { class:"crec-who" }, o.ws.map(x => el("span", { class:"hof-p tap", ...prof(users, x) }, avOf(users, x, "av av-sm"), el("b", { text:x.name || "" })))),
        el("b", { class:"crec-v", text:o.v }))))));
};
/* dynasties: the same person winning the same table several months in a row */
HZ.dynasties = () => { const out = [], months = [...S.champs].sort((a, b) => a.id.localeCompare(b.id));
  for (const [k, ico, label] of CATS){ const runs = {};
    months.forEach((d, i) => { const ids = ((d.w || {})[k] || []).map(x => x.id); for (const id of Object.keys(runs)) if (!ids.includes(id)){ if (runs[id].len >= 2) out.push({ ...runs[id], cat:k, ico, label, current:false }); delete runs[id]; }
      for (const x of (d.w || {})[k] || []) runs[x.id] = runs[x.id] ? { ...runs[x.id], len:runs[x.id].len + 1, to:d.id, name:x.name } : { id:x.id, name:x.name, len:1, from:d.id, to:d.id }; });
    for (const r of Object.values(runs)) if (r.len >= 2) out.push({ ...r, cat:k, ico, label, current: r.to === HZ.prevMonthKey() }); }
  return out.sort((a, b) => (b.current - a.current) || b.len - a.len); };
const dynName = d => `Dynastia ${d.cat === "points" ? "regularności" : d.cat === "adj" ? "siły" : "postępu"}`;
HZ.dynastyTitles = id => HZ.dynasties().filter(d => d.id === id).map(d => `${d.ico} ${dynName(d)} ${"👑".repeat(Math.min(d.len, 5))} (${d.len} mies.${d.current ? ", trwa" : ""})`);
HZ.dynastyCard = (users = {}) => { const ds = HZ.dynasties(); 
  return el("div", { class:"card" }, el("div", { class:"row between" }, el("h3", { text:"🏰 Dynastie" }), el("span", { class:"small muted", text:"ta sama korona kilka miesięcy z rzędu" })),
    ds.length ? el("div", { class:"stack", style:"gap:8px" }, ds.slice(0, 6).map(d => el("div", { class:"dyn tap" + (d.current ? " now" : ""), ...prof(users, d) }, avOf(users, d, "av"),
      el("div", { class:"stack", style:"gap:1px;min-width:0;flex:1" }, el("b", { text:`${d.name} – ${dynName(d)}` }), el("span", { class:"small muted", text:`${HZ.monthName(d.from)} – ${HZ.monthName(d.to)}${d.current ? " · trwa – kto zrzuci z tronu?" : ""}` })),
      el("span", { class:"dyn-c", text:"👑".repeat(Math.min(d.len, 5)) })))) :
      el("p", { class:"small muted", text:"Wygraj tę samą tabelę 2 miesiące z rzędu, a powstanie dynastia 👑👑. Kto pierwszy?" }));
};
/* trophy case (client's own "Postępy") */
HZ.trophyCase = uid => { const cups = []; for (const d of [...S.champs].reverse()) for (const [k, ico, , t] of CATS) if (((d.w || {})[k] || []).some(x => x.id === uid)) cups.push({ k, ico, t, m:d.id, v:(((d.w || {})[k] || []).find(x => x.id === uid) || {}).v });
  const dyn = [];
  return el("div", { class:"card trophies" }, el("div", { class:"row between" }, el("h3", { text:"Gablota talerzy" }), el("span", { class:"small muted", text: cups.length ? `${cups.length} ${HZ.platesTxt(cups.length)}` : "" })),
    dyn.length ? el("div", { class:"stack", style:"gap:4px" }, dyn.map(t => el("span", { class:"ps-title", text:t }))) : null,
    cups.length ? el("div", { class:"shelf" }, cups.map(c => el("div", { class:"cup" }, HZ.plate(c.k, 46, { cls:"cup-ic" }),
      el("b", { text:c.t }), el("span", { class:"small muted", text:HZ.monthName(c.m) }), c.v ? el("span", { class:"small", text:c.v }) : null))) :
      el("div", { class:"shelf empty" }, el("span", { class:"cup ghost-cup", "aria-hidden":"true" }, HZ.plates(undefined, 28)), el("span", { class:"small muted", text:"Twoja gablota czeka na pierwszy talerz. Wygraj miesiąc w regularności, sile albo postępie!" })));
};
})();

/* ---------- drawn trophy (gold gradient, crisp at any size) ---------- */
HZ.trophy = (size = 40, cls = "trophy-svg") => { const NS = "http://www.w3.org/2000/svg", sv = document.createElementNS(NS, "svg"), id = "tg" + Math.random().toString(36).slice(2, 7);
  sv.setAttribute("viewBox", "0 0 64 64"); sv.setAttribute("width", size); sv.setAttribute("height", size); sv.setAttribute("aria-hidden", "true"); sv.setAttribute("class", cls);
  sv.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF3B0"/><stop offset=".35" stop-color="#FFD43B"/><stop offset=".7" stop-color="#F59F00"/><stop offset="1" stop-color="#B86B00"/></linearGradient>
    <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5C3D1E"/><stop offset="1" stop-color="#2E1E0F"/></linearGradient></defs>
    <path d="M18 8h28v14c0 9-6.3 16-14 16s-14-7-14-16z" fill="url(#${id})" stroke="#8A5A00" stroke-width="1.5"/>
    <path d="M18 12H9.5c0 8 3.6 13.5 10.8 14.6M46 12h8.5c0 8-3.6 13.5-10.8 14.6" fill="none" stroke="url(#${id})" stroke-width="4" stroke-linecap="round"/>
    <path d="M28.5 38h7l1.5 9h-10z" fill="url(#${id})" stroke="#8A5A00" stroke-width="1.2"/>
    <rect x="19" y="47" width="26" height="9" rx="2.5" fill="url(#${id}b)"/><rect x="24" y="50" width="16" height="3" rx="1.5" fill="url(#${id})"/>
    <path d="M24 13c0 6 1.5 11 5 14" fill="none" stroke="#FFFBE6" stroke-width="2.5" stroke-linecap="round" opacity=".75"/>
    <path d="M32 14.5l1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#FFFBE6" opacity=".9"/>`;
  return sv; };
