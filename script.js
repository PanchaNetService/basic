import { db, auth, firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut, getAuth, createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { collection, doc, getDoc, setDoc, deleteDoc, onSnapshot, writeBatch, serverTimestamp, query, limit } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

window.__appReady = true;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- Helpers ---------- */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) e.append(c instanceof Node ? c : document.createTextNode(c ?? ""));
  return e;
}
let toastTimer;
function toast(msg, bad = false) {
  const t = $("#toast");
  t.textContent = msg; t.classList.toggle("bad", bad); t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}
const sid = (v) => String(v ?? "").trim().replace(/[\/\s]+/g, "_");
const toNum = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
const fmt = (n) => (n == null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(1));
const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const pad = (n) => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function fmtDate(iso) {
  if (!iso) return "";
  try { return new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; }
}
function normMobile(m) {
  let d = String(m ?? "").replace(/\D/g, "");
  if (d.length >= 11) d = d.slice(-11); else if (d.length === 10) d = "0" + d;
  return d;
}

/* ---------- Beep ---------- */
let actx = null;
function ensureAudio() {
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch {}
}
function beep(ok = true) {
  if (!actx) return;
  try {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = "square"; o.frequency.value = ok ? 1100 : 280; g.gain.value = 0.09;
    o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + (ok ? 0.16 : 0.4));
  } catch {}
}

/* ---------- Subjects ---------- */
const SUBJ = [{ k: "mcq", label: "MCQ", icon: "📝" }, { k: "practical", label: "Practical", icon: "🧪" }, { k: "viva", label: "Viva", icon: "🎤" }];
const PARTS = [{ k: "pWord", label: "Word", mk: "word" }, { k: "pExcel", label: "Excel", mk: "excel" }, { k: "pPpt", label: "PPT", mk: "ppt" }];
const isNum = (x) => typeof x === "number";
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
function practicalOf(s) {
  const p = PARTS.map((x) => s[x.k]).filter(isNum);
  return p.length ? sum(p) : isNum(s.practical) ? s.practical : null;
}
const valsOf = (s) => ({ mcq: isNum(s.mcq) ? s.mcq : null, practical: practicalOf(s), viva: isNum(s.viva) ? s.viva : null });
function totalOf(s) {
  const v = Object.values(valsOf(s)).filter(isNum);
  return v.length ? sum(v) : null;
}
const fullOf = (k) => (k === "practical" ? Number(max.word) + Number(max.excel) + Number(max.ppt) : Number(max[k]));
const fullTotal = () => SUBJ.reduce((a, x) => a + fullOf(x.k), 0);

/* ---------- State ---------- */
let students = [], byKey = new Map();
let batchList = [], batchMap = new Map();
let max = { mcq: 30, word: 10, excel: 5, ppt: 5, viva: 10 };
let rule = { pass: { mcq: 0, practical: 0, viva: 0 }, req: { mcq: false, practical: false, viva: false }, total: 0 };
let admitCfg = { inst: "", exam: "", date: "", venue: "", note: "Bring this card to the exam hall. Mobile phones are not allowed." };
let unsubs = [];
let current = null, editing = null, scanFlow = false;
let role = null, usersList = [], selectMode = false, shownList = [];
const selected = new Set();
let secApp = null;

const batchNames = () => [...new Set([...batchList.map((b) => b.name), ...students.map((s) => s.batch).filter(Boolean)])].sort(nat);
const membersOf = (name) => students.filter((s) => s.batch === name);
const inBatch = (s, v) => (!v ? true : v === "__none" ? !s.batch : s.batch === v);
function isAbsent(s) {
  const b = batchMap.get(s.batch);
  return !!(b && b.examDate && todayStr() >= b.examDate && !s.present);
}
function judge(v) {
  if (!SUBJ.some((x) => isNum(v[x.k]))) return { state: "pending", failed: [] };
  const failed = [];
  let incomplete = false;
  for (const { k } of SUBJ) {
    if (!rule.req[k]) continue;
    if (!isNum(v[k])) incomplete = true;
    else if (v[k] < Number(rule.pass[k] || 0)) failed.push(k);
  }
  const allIn = SUBJ.every((x) => isNum(v[x.k]));
  const t = sum(SUBJ.map((x) => v[x.k]).filter(isNum));
  const needTotal = Number(rule.total) > 0;
  if (failed.length || (needTotal && allIn && t < Number(rule.total))) return { state: "fail", failed };
  if (incomplete || (needTotal && !allIn)) return { state: "pending", failed: [] };
  return { state: "pass", failed: [] };
}
function resultOf(s) {
  if (totalOf(s) == null && isAbsent(s)) return { state: "absent", failed: [] };
  return judge(valsOf(s));
}
const STATE_TXT = { pass: "Pass", fail: "Fail", absent: "Absent", pending: "Pending" };
const STATE_CLS = { pass: "done", fail: "bad", absent: "warn", pending: "" };
function marksPayload(p) {
  // p: { mcq, pWord, pExcel, pPpt, viva } -> adds practical and total
  const d = { ...p };
  d.practical = practicalOf(d);
  d.total = totalOf(d);
  return d;
}

/* ---------- Theme & PWA ---------- */
const root = document.documentElement;
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch {}
$("#themeBtn").addEventListener("click", () => {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !window.__reloaded) { window.__reloaded = true; location.reload(); }
  });
}
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("#installBtn").hidden = true;
});
window.addEventListener("appinstalled", () => { $("#installBtn").hidden = true; });

/* ---------- Login ---------- */
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginBtn");
  btn.disabled = true; $("#loginErr").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value);
  } catch (err) {
    const c = err.code || "";
    const why = c.includes("network") ? "No internet connection."
      : c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-login") ? "Wrong email or password, or this user was not created in Firebase."
      : c.includes("operation-not-allowed") || c.includes("configuration-not-found") ? "Email/Password sign-in is not enabled in Firebase Authentication."
      : c.includes("unauthorized-domain") ? "Add this site's domain in Firebase → Authentication → Settings → Authorized domains."
      : c.includes("api-key") ? "The Firebase API key is invalid."
      : c.includes("too-many") ? "Too many attempts. Try again later."
      : "Could not log in.";
    $("#loginErr").textContent = why + (c ? " (" + c + ")" : "");
  } finally { btn.disabled = false; }
});
$("#logoutBtn").addEventListener("click", () => signOut(auth));
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    unsubscribe(); stopScan(); role = null; delete document.body.dataset.role;
    students = []; byKey = new Map(); batchList = []; batchMap = new Map(); usersList = [];
    $("#loginView").hidden = false; $("#noRole").hidden = true; $("#appView").hidden = true;
    $("#bottomNav").hidden = true; $("#logoutBtn").hidden = true; $("#roleChip").hidden = true;
    return;
  }
  $("#loginView").hidden = true; $("#logoutBtn").hidden = false;
  let r = null;
  try { const snap = await getDoc(doc(db, "users", user.uid)); r = snap.exists() ? snap.data().role : null; } catch { r = null; }
  if (r !== "admin" && r !== "editor") {
    role = null; unsubscribe();
    $("#appView").hidden = true; $("#bottomNav").hidden = true; $("#roleChip").hidden = true;
    $("#myUid").textContent = user.uid; $("#noRole").hidden = false;
    let ownerExists = false;
    try { ownerExists = (await getDoc(doc(db, "meta", "owner"))).exists(); } catch { ownerExists = false; }
    $("#claimBox").hidden = ownerExists; $("#needRole").hidden = !ownerExists;
    return;
  }
  role = r; document.body.dataset.role = r;
  $("#roleChip").textContent = r === "admin" ? "Admin" : "Editor"; $("#roleChip").hidden = false;
  $("#noRole").hidden = true; $("#appView").hidden = false; $("#bottomNav").hidden = false;
  showTab("scan");
  subscribe();
});
$("#claimBtn").addEventListener("click", async () => {
  const u = auth.currentUser, btn = $("#claimBtn");
  if (!u) return;
  btn.disabled = true; $("#claimErr").textContent = "";
  try {
    const wb = writeBatch(db);
    wb.set(doc(db, "users", u.uid), { email: u.email || "", role: "admin", createdAt: serverTimestamp() });
    wb.set(doc(db, "meta", "owner"), { uid: u.uid, email: u.email || "", createdAt: serverTimestamp() });
    await wb.commit();
    location.reload();
  } catch {
    $("#claimErr").textContent = "Could not set up the admin. First publish the latest firestore.rules in Firebase → Firestore → Rules, then try again.";
    btn.disabled = false;
  }
});
$("#copyUid").addEventListener("click", () => { navigator.clipboard?.writeText($("#myUid").textContent).then(() => toast("ID copied")).catch(() => {}); });
function subscribe() {
  unsubscribe();
  const warn = () => toast("Could not load data (permission or network problem).", true);
  unsubs.push(onSnapshot(query(collection(db, "students"), limit(3000)), (snap) => {
    students = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    students.sort((a, b) => (!a.batch !== !b.batch ? (a.batch ? -1 : 1) : nat(a.batch || "", b.batch || "") || nat(a.roll, b.roll)));
    byKey = new Map(students.map((s) => [s.id.toLowerCase(), s]));
    for (const id of [...selected]) if (!students.some((s) => s.id === id)) selected.delete(id);
    renderAll();
  }, warn));
  unsubs.push(onSnapshot(collection(db, "batches"), (snap) => {
    batchList = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => nat(a.name, b.name));
    batchMap = new Map(batchList.map((b) => [b.name, b]));
    renderAll();
  }, warn));
  unsubs.push(onSnapshot(doc(db, "settings", "marks"), (s) => {
    if (s.exists()) {
      const d = s.data();
      max = { mcq: d.mcq ?? max.mcq, word: d.word ?? max.word, excel: d.excel ?? max.excel, ppt: d.ppt ?? max.ppt, viva: d.viva ?? max.viva };
      rule = { pass: { ...rule.pass, ...(d.pass || {}) }, req: { ...rule.req, ...(d.req || {}) }, total: d.passTotal ?? rule.total };
    }
    fillRuleInputs(); renderAll();
  }, () => {}));
  if (role === "admin") {
    unsubs.push(onSnapshot(doc(db, "settings", "admit"), (s) => {
      if (s.exists()) { admitCfg = { ...admitCfg, ...s.data() }; fillAdmitInputs(); }
    }, () => {}));
    unsubs.push(onSnapshot(collection(db, "users"), (snap) => {
      usersList = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.email).localeCompare(String(b.email)));
      renderUsers();
    }, () => {}));
  }
}
function unsubscribe() { unsubs.forEach((u) => u()); unsubs = []; }
function renderAll() { fillBatchSelects(); renderStudents(); renderBatches(); renderResults(); if (attDlg.open) renderAtt(); }

function fillBatchSelects() {
  const names = batchNames();
  for (const sel of [$("#batchFilter"), $("#resBatch"), $("#aBatch"), $("#xBatch")]) {
    const old = sel.value;
    sel.replaceChildren(el("option", { value: "" }, `All batches (${students.length})`),
      ...names.map((b) => el("option", { value: b }, `Batch ${b} (${membersOf(b).length})`)),
      ...(students.some((s) => !s.batch) ? [el("option", { value: "__none" }, "No batch")] : []));
    sel.value = [...sel.options].some((o) => o.value === old) ? old : "";
  }
  const fb = $("#fBatch"), oldF = fb.value;
  fb.replaceChildren(el("option", { value: "" }, "— No batch —"),
    ...batchList.map((b) => el("option", { value: b.name }, `Batch ${b.name} (${membersOf(b.name).length}/${b.capacity})`)));
  if ([...fb.options].some((o) => o.value === oldF)) fb.value = oldF;
}

/* ---------- Tabs ---------- */
$$("#bottomNav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
function showTab(name) {
  $$(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + name));
  $$("#bottomNav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name !== "scan") stopScan();
  window.scrollTo({ top: 0 });
}

/* ---------- Scan ---------- */
const video = $("#video");
let stream = null, scanning = false, detector = null, lastBad = { t: "", at: 0 }, lastOk = { id: "", at: 0 }, bannerTimer;
const cv = document.createElement("canvas");
const cx = cv.getContext("2d", { willReadFrequently: true });
$("#scanBtn").addEventListener("click", () => { ensureAudio(); startScan(); });
$("#stopBtn").addEventListener("click", stopScan);
function banner(kind, text, sub = "") {
  const b = $("#attBanner");
  b.className = "banner " + kind; b.hidden = false;
  b.replaceChildren(text, sub ? el("small", {}, sub) : "");
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => (b.hidden = true), 4000);
}
async function startScan() {
  if (scanning) return;
  if (!navigator.mediaDevices?.getUserMedia) { toast("This browser has no camera support (HTTPS is required).", true); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch { $("#scanMsg").textContent = "Allow camera access, then try again."; return; }
  video.srcObject = stream;
  await video.play().catch(() => {});
  scanning = true;
  detector = "BarcodeDetector" in window ? new BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] }) : null;
  $("#scanBtn").hidden = true; $("#stopBtn").hidden = false;
  $("#scanHint").textContent = "Hold the admit card QR inside the frame";
  $("#scanMsg").textContent = "";
  loop();
}
function stopScan() {
  scanning = false;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  $("#scanBtn").hidden = false; $("#stopBtn").hidden = true;
  $("#scanHint").textContent = "Camera is off";
}
async function loop() {
  if (!scanning) return;
  let text = null;
  try {
    if (detector) { const r = await detector.detect(video); text = r[0]?.rawValue || null; }
    else if (window.jsQR && video.videoWidth) {
      const w = 480, h = Math.round((video.videoHeight / video.videoWidth) * w);
      cv.width = w; cv.height = h; cx.drawImage(video, 0, 0, w, h);
      const img = cx.getImageData(0, 0, w, h);
      text = jsQR(img.data, w, h)?.data || null;
    }
  } catch {}
  if (text && onCode(text)) return;
  setTimeout(loop, 150);
}
function findByCode(text) {
  const c = new Set(), t = String(text).trim();
  c.add(t);
  try { const j = JSON.parse(t); for (const k of ["roll", "id", "Roll", "ID"]) if (j && j[k]) c.add(String(j[k])); } catch {}
  try {
    const u = new URL(t);
    for (const k of ["roll", "id"]) if (u.searchParams.get(k)) c.add(u.searchParams.get(k));
    const last = u.pathname.split("/").filter(Boolean).pop();
    if (last) c.add(last);
  } catch {}
  t.split(/[\s,;|:]+/).forEach((p) => p && c.add(p));
  for (const x of c) { const s = byKey.get(sid(x).toLowerCase()); if (s) return s; }
  return null;
}
async function markPresent(s) {
  if (s.present) return "already";
  s.present = true;
  try { await setDoc(doc(db, "students", s.id), { present: true, presentAt: serverTimestamp() }, { merge: true }); return "ok"; }
  catch { s.present = false; return "err"; }
}
async function attendanceOnly(s) {
  const r = await markPresent(s);
  const mem = s.batch ? membersOf(s.batch) : [];
  const sub = s.batch ? `Batch ${s.batch}: ${mem.filter((x) => x.present).length}/${mem.length} present` : "";
  if (r === "ok") banner("ok", `✅ ${s.name} (Roll ${s.roll}) — Present`, sub);
  else if (r === "already") banner("info", `ℹ️ ${s.name} was already marked present`, sub);
  else banner("bad", "Could not save attendance", "Check your connection and login");
}
function onCode(text) {
  const s = findByCode(text);
  if (s) {
    const now = Date.now();
    if (lastOk.id === s.id && now - lastOk.at < 2500) return false;
    lastOk = { id: s.id, at: now };
    beep(true); navigator.vibrate?.(80);
    if ($("#openForm").checked) { stopScan(); openMarks(s, true, true); return true; }
    attendanceOnly(s);
    return false;
  }
  const now = Date.now();
  if (lastBad.t !== text || now - lastBad.at > 3000) {
    lastBad = { t: text, at: now };
    beep(false);
    $("#scanMsg").textContent = "No student found for this code: " + String(text).slice(0, 40);
  }
  return false;
}
$("#manualBtn").addEventListener("click", () => {
  ensureAudio();
  const s = findByCode($("#manualRoll").value);
  if (!s) { beep(false); toast("No student found with this roll.", true); return; }
  $("#manualRoll").value = ""; beep(true);
  if ($("#openForm").checked) { stopScan(); openMarks(s, false, true); } else attendanceOnly(s);
});
$("#manualRoll").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#manualBtn").click(); } });

/* ---------- Marks form ---------- */
const markDlg = $("#markDialog");
const mkIn = {};
function numInput(key, label) {
  const inp = el("input", { type: "number", step: "0.5", min: "0", inputmode: "decimal", "aria-label": label });
  inp.value = isNum(current[key]) ? current[key] : "";
  inp.addEventListener("input", updMark);
  mkIn[key] = inp;
  return inp;
}
function openMarks(s, fromScan, autoPresent) {
  current = s; scanFlow = fromScan;
  $("#mkAv").textContent = (s.name || "?").trim().charAt(0).toUpperCase();
  $("#mkName").textContent = s.name;
  $("#mkInfo").textContent = `Roll ${s.roll}${s.batch ? " • Batch " + s.batch : ""}${s.class ? " • " + s.class : ""}`;
  if (autoPresent) markPresent(s).then((r) => { if (r === "err") toast("Could not save attendance.", true); updPresence(); });
  updPresence();
  const box = $("#mkSubjects");
  box.replaceChildren();
  const single = (k, icon, label) => el("div", { class: "subj mini", id: "sj-" + k },
    el("div", { class: "sj-top" }, icon + " " + label, el("span", { class: "st", id: "st-" + k })),
    el("div", { class: "sj-in" }, numInput(k, label), el("span", {}, "/ " + max[k])));
  box.append(el("div", { class: "mk-two" }, single("mcq", "📝", "MCQ"), single("viva", "🎤", "Viva")));
  box.append(el("div", { class: "subj mini", id: "sj-practical" },
    el("div", { class: "sj-top" }, "🧪 Practical", el("span", { class: "psub", id: "psub" }), el("span", { class: "st", id: "st-practical" })),
    el("div", { class: "pgrid" }, ...PARTS.map((p) => el("label", {}, `${p.label} /${max[p.mk]}`, numInput(p.k, p.label))))));
  $("#mkFull").textContent = " / " + fullTotal();
  $("#mkErr").textContent = "";
  updMark();
  markDlg.showModal();
  setTimeout(() => mkIn.mcq.focus(), 60);
}
function updPresence() {
  if (!current) return;
  const b = $("#mkPresent"), s = current;
  b.textContent = s.present ? "✔ Present" : isAbsent(s) ? "✖ Absent" : "Mark present";
  b.className = "pbadge " + (s.present ? "yes" : isAbsent(s) ? "no" : "");
  b.title = s.present ? "Tap to mark absent" : "Tap to mark present";
}
$("#mkPresent").addEventListener("click", async () => {
  const s = current, to = !s.present;
  s.present = to; updPresence();
  try { await setDoc(doc(db, "students", s.id), { present: to, presentAt: to ? serverTimestamp() : null }, { merge: true }); }
  catch { s.present = !to; updPresence(); toast("Could not update attendance.", true); }
});
function curRaw() {
  const v = {};
  ["mcq", "pWord", "pExcel", "pPpt", "viva"].forEach((k) => (v[k] = toNum(mkIn[k].value)));
  return v;
}
function updMark() {
  const raw = curRaw(), v = valsOf(raw);
  const set = (k, n, over) => {
    let cls = "", txt = "";
    if (over) { cls = "no"; txt = "Too high"; }
    else if (rule.req[k]) {
      if (n == null) txt = `min ${rule.pass[k] || 0}`;
      else { const okk = n >= Number(rule.pass[k] || 0); cls = okk ? "ok" : "no"; txt = okk ? "✓ Pass" : "✕ Fail"; }
    }
    $("#st-" + k).textContent = txt; $("#st-" + k).className = "st " + cls; $("#sj-" + k).className = "subj mini " + cls;
  };
  set("mcq", v.mcq, v.mcq != null && v.mcq > Number(max.mcq));
  set("viva", v.viva, v.viva != null && v.viva > Number(max.viva));
  set("practical", v.practical, PARTS.some((p) => raw[p.k] != null && raw[p.k] > Number(max[p.mk])));
  $("#psub").textContent = `${fmt(v.practical)} / ${fullOf("practical")}`;
  $("#mkTotal").textContent = fmt(totalOf(raw));
  const j = judge(v), badge = $("#mkResult");
  badge.textContent = j.state === "pending" ? "—" : STATE_TXT[j.state];
  badge.className = "badge " + (j.state === "pass" || j.state === "fail" ? j.state : "");
  const why = j.failed.map((k) => SUBJ.find((x) => x.k === k).label);
  $("#mkNote").textContent = j.state === "fail" ? (why.length ? "Failed in: " + why.join(", ") : `Below the pass total of ${rule.total}.`) : "";
}
$("#mkCancel").addEventListener("click", () => { markDlg.close(); if (scanFlow) startScan(); });
markDlg.addEventListener("cancel", () => { if (scanFlow) setTimeout(startScan, 0); });
$("#mkSave").addEventListener("click", async () => {
  const raw = curRaw();
  if (raw.mcq != null && (raw.mcq < 0 || raw.mcq > Number(max.mcq))) { $("#mkErr").textContent = `MCQ must be between 0 and ${max.mcq}.`; return; }
  if (raw.viva != null && (raw.viva < 0 || raw.viva > Number(max.viva))) { $("#mkErr").textContent = `Viva must be between 0 and ${max.viva}.`; return; }
  for (const p of PARTS) {
    if (raw[p.k] != null && (raw[p.k] < 0 || raw[p.k] > Number(max[p.mk]))) { $("#mkErr").textContent = `${p.label} must be between 0 and ${max[p.mk]}.`; return; }
  }
  const btn = $("#mkSave"); btn.disabled = true;
  try {
    await setDoc(doc(db, "students", current.id), { ...marksPayload(raw), updatedAt: serverTimestamp() }, { merge: true });
    markDlg.close();
    toast("✅ Marks saved for " + current.name);
    if (scanFlow) startScan();
  } catch { $("#mkErr").textContent = "Could not save. Check your login and connection."; }
  finally { btn.disabled = false; }
});

/* ---------- Student list ---------- */
$("#search").addEventListener("input", renderStudents);
$("#batchFilter").addEventListener("change", renderStudents);
$("#resBatch").addEventListener("change", renderResults);
function resultChip(s) {
  const r = resultOf(s), t = totalOf(s);
  const txt = r.state === "pass" || r.state === "fail" ? `${STATE_TXT[r.state]} • Total ${fmt(t)}` : STATE_TXT[r.state];
  return el("span", { class: "chip " + STATE_CLS[r.state] }, txt);
}
function updSel() {
  $("#selBar").hidden = !selectMode;
  $("#selCount").textContent = `${selected.size} selected`;
  $("#selToggle").textContent = selectMode ? "✕ Cancel" : "☑ Select";
}
function renderStudents() {
  const q = $("#search").value.trim().toLowerCase(), bf = $("#batchFilter").value;
  const list = students.filter((s) => inBatch(s, bf) && (!q || [s.roll, s.name, s.class, s.batch].join(" ").toLowerCase().includes(q)));
  shownList = list;
  const cnt = new Map(); list.forEach((s) => cnt.set(s.batch || "", (cnt.get(s.batch || "") || 0) + 1));
  $("#stuCount").textContent = `${students.length} students${q || bf ? " • " + list.length + " shown" : ""}`;
  const box = $("#stuList"); box.replaceChildren();
  let lastB = null;
  const admin = role === "admin";
  list.slice(0, 300).forEach((s) => {
    if ((s.batch || "") !== lastB) {
      lastB = s.batch || "";
      box.append(el("div", { class: "bhead" }, lastB ? "Batch " + lastB : "No batch", el("small", {}, cnt.get(lastB) + " students")));
    }
    const pick = selectMode && admin
      ? el("input", { type: "checkbox", "aria-label": "Select " + s.name, ...(selected.has(s.id) ? { checked: "" } : {}),
          onchange: (e) => { if (e.target.checked) selected.add(s.id); else selected.delete(s.id); updSel(); } })
      : "";
    const acts = selectMode ? "" : el("div", { class: "acts" },
      el("button", { class: "btn small primary", onclick: () => openMarks(s, false, false) }, "Marks"),
      admin ? el("button", { class: "btn small ghost", "aria-label": "Edit student", onclick: () => openStudent(s) }, "✎") : "");
    box.append(el("div", { class: "stu" }, pick,
      el("div", { class: "info" }, el("b", {}, s.name),
        el("small", {}, `Roll ${s.roll}${s.class ? " • " + s.class : ""} `),
        s.present ? el("span", { class: "chip done" }, "Present ") : "", resultChip(s)),
      acts));
  });
  if (list.length > 300) box.append(el("p", { class: "muted" }, "Showing the first 300. Use search to find a student."));
  if (!list.length) box.append(el("p", { class: "muted" }, "No students yet. Create a batch first, then add students or import an Excel file."));
  updSel();
}

/* ---------- Selection, bulk delete (admin) ---------- */
async function runBatches(items, build, size = 400) {
  for (let i = 0; i < items.length; i += size) {
    const wb = writeBatch(db);
    items.slice(i, i + size).forEach((x) => build(wb, x));
    await wb.commit();
  }
}
const CLEAR = { mcq: null, pWord: null, pExcel: null, pPpt: null, practical: null, viva: null, total: null };
const clearMarks = (list) => runBatches(list, (wb, s) => wb.set(doc(db, "students", s.id), { ...CLEAR, updatedAt: serverTimestamp() }, { merge: true }));
const deleteStudents = (list) => runBatches(list, (wb, s) => {
  wb.delete(doc(db, "students", s.id));
  if (normMobile(s.mobile).length === 11) wb.delete(doc(db, "admitCards", cardId(s)));
}, 200);
const dz = $("#dzDialog");
function confirmTyped(title, text) {
  return new Promise((resolve) => {
    $("#dzTitle").textContent = title; $("#dzText").textContent = text;
    const inp = $("#dzInput"), ok = $("#dzOk");
    inp.value = ""; ok.disabled = true;
    inp.oninput = () => { ok.disabled = inp.value.trim() !== "DELETE"; };
    ok.onclick = () => { dz.close(); resolve(true); };
    $("#dzCancel").onclick = () => { dz.close(); resolve(false); };
    dz.oncancel = () => resolve(false);
    dz.showModal();
  });
}
const picked = () => students.filter((s) => selected.has(s.id));
$("#selToggle").addEventListener("click", () => { selectMode = !selectMode; selected.clear(); renderStudents(); });
$("#selAll").addEventListener("click", () => { shownList.forEach((s) => selected.add(s.id)); renderStudents(); });
$("#selNone").addEventListener("click", () => { selected.clear(); renderStudents(); });
$("#selDelMarks").addEventListener("click", async () => {
  const list = picked();
  if (!list.length) { toast("Select at least one student.", true); return; }
  if (!confirm(`Delete the marks of ${list.length} selected students? Attendance is kept.`)) return;
  try { await clearMarks(list); toast(`🧹 Marks deleted for ${list.length} students`); selected.clear(); renderStudents(); }
  catch { toast("Could not delete marks.", true); }
});
$("#selDelStu").addEventListener("click", async () => {
  const list = picked();
  if (!list.length) { toast("Select at least one student.", true); return; }
  if (!(await confirmTyped(`Delete ${list.length} students?`, "The students, their marks and their issued admit cards will be removed permanently."))) return;
  try { await deleteStudents(list); toast(`🗑 ${list.length} students deleted`); selected.clear(); selectMode = false; renderStudents(); }
  catch { toast("Could not delete students.", true); }
});

/* ---------- Admin: danger zone & team ---------- */
$("#dzMarks").addEventListener("click", async () => {
  if (!(await confirmTyped("Delete ALL marks?", `Marks of all ${students.length} students will be cleared. Students and attendance stay.`))) return;
  try { await clearMarks(students); toast("All marks deleted"); } catch { toast("Could not delete marks.", true); }
});
$("#dzAtt").addEventListener("click", async () => {
  if (!(await confirmTyped("Reset ALL attendance?", "Everyone will go back to not-marked. Marks stay."))) return;
  try {
    await runBatches(students.filter((s) => s.present), (wb, s) => wb.set(doc(db, "students", s.id), { present: false, presentAt: null }, { merge: true }));
    toast("Attendance reset");
  } catch { toast("Could not reset attendance.", true); }
});
$("#dzStudents").addEventListener("click", async () => {
  if (!(await confirmTyped("Delete ALL students?", `All ${students.length} students with their marks, attendance and issued admit cards will be removed. Batches stay.`))) return;
  try { await deleteStudents(students); toast("All students deleted"); } catch { toast("Could not delete students.", true); }
});
$("#dzAll").addEventListener("click", async () => {
  if (!(await confirmTyped("Delete EVERYTHING?", "All students, marks, attendance, batches and issued admit cards will be removed. Team accounts and settings stay."))) return;
  try {
    await deleteStudents(students);
    await runBatches(batchList, (wb, b) => wb.delete(doc(db, "batches", sid(b.name))));
    toast("Everything deleted");
  } catch { toast("Could not delete everything.", true); }
});
function renderUsers() {
  const box = $("#userList"); box.replaceChildren();
  const me = auth.currentUser?.uid;
  usersList.forEach((u) => box.append(el("div", { class: "urow" },
    el("div", { class: "info" }, el("b", {}, u.email || u.id), el("small", { class: "muted" }, u.id === me ? "You" : "")),
    el("span", { class: "chip " + (u.role === "admin" ? "done" : "") }, u.role === "admin" ? "Admin" : "Editor"),
    u.id === me ? "" : el("button", { class: "btn small danger", onclick: async () => {
      if (!confirm(`Remove ${u.email || "this user"}'s access?`)) return;
      try { await deleteDoc(doc(db, "users", u.id)); toast("Access removed"); } catch { toast("Could not remove.", true); }
    } }, "Remove"))));
  if (!usersList.length) box.append(el("p", { class: "muted" }, "No team members yet."));
}
$("#uAdd").addEventListener("click", async () => {
  const email = $("#uEmail").value.trim(), pw = $("#uPass").value, r = $("#uRole").value, msg = $("#uMsg"), btn = $("#uAdd");
  msg.textContent = "";
  if (!email || pw.length < 6) { msg.textContent = "Enter an email and a password of at least 6 characters."; return; }
  btn.disabled = true;
  try {
    secApp = secApp || initializeApp(firebaseConfig, "secondary");
    const sa = getAuth(secApp);
    const cred = await createUserWithEmailAndPassword(sa, email, pw);
    await setDoc(doc(db, "users", cred.user.uid), { email, role: r, createdAt: serverTimestamp() });
    await signOut(sa);
    $("#uEmail").value = ""; $("#uPass").value = "";
    toast(`✅ ${r === "admin" ? "Admin" : "Editor"} account created`);
  } catch (err) {
    const c = err.code || "";
    msg.textContent = c.includes("email-already-in-use") ? "This email already has an account. Use a different email."
      : c.includes("weak-password") ? "Password is too weak."
      : c.includes("invalid-email") ? "Invalid email address."
      : c.includes("operation-not-allowed") ? "Sign-up is disabled in Firebase. Enable 'Create (sign-up)' under Authentication → Settings → User actions."
      : "Could not create the account. " + (c ? "(" + c + ")" : "");
  } finally { btn.disabled = false; }
});

/* ---------- Add / edit student (respects seat limit) ---------- */
const stuDlg = $("#stuDialog");
$("#addStuBtn").addEventListener("click", () => openStudent(null));
function openStudent(s) {
  editing = s;
  $("#stuTitle").textContent = s ? "Edit student" : "New student";
  $("#fRoll").value = s?.roll ?? ""; $("#fRoll").disabled = !!s;
  $("#fName").value = s?.name ?? ""; $("#fBatch").value = s?.batch ?? "";
  $("#fClass").value = s?.class ?? ""; $("#fFather").value = s?.father ?? ""; $("#fMobile").value = s?.mobile ?? "";
  $("#stuDelete").hidden = !s; $("#stuErr").textContent = "";
  stuDlg.showModal();
}
$("#stuCancel").addEventListener("click", () => stuDlg.close());
$("#stuSave").addEventListener("click", async () => {
  const roll = $("#fRoll").value.trim(), name = $("#fName").value.trim(), batch = $("#fBatch").value;
  if (!roll || !name) { $("#stuErr").textContent = "Roll and name are required."; return; }
  const id = editing ? editing.id : sid(roll);
  if (!editing && byKey.has(id.toLowerCase())) { $("#stuErr").textContent = "This roll already exists."; return; }
  if (batch && batch !== editing?.batch) {
    const b = batchMap.get(batch);
    if (!b) { $("#stuErr").textContent = "This batch does not exist."; return; }
    if (membersOf(batch).length >= Number(b.capacity)) { $("#stuErr").textContent = `Batch ${batch} is full (${b.capacity} seats).`; return; }
  }
  const btn = $("#stuSave"); btn.disabled = true;
  try {
    await setDoc(doc(db, "students", id), { roll, name, batch, class: $("#fClass").value.trim(), father: $("#fFather").value.trim(),
      mobile: $("#fMobile").value.trim(), updatedAt: serverTimestamp() }, { merge: true });
    stuDlg.close(); toast("Student saved");
  } catch { $("#stuErr").textContent = "Could not save."; }
  finally { btn.disabled = false; }
});
$("#stuDelete").addEventListener("click", async () => {
  if (!editing || !confirm(`Delete "${editing.name}"?`)) return;
  try { await deleteDoc(doc(db, "students", editing.id)); stuDlg.close(); toast("Student deleted"); }
  catch { $("#stuErr").textContent = "Could not delete."; }
});

/* ---------- Batches ---------- */
const batchDlg = $("#batchDialog");
let editingBatch = null;
$("#addBatchBtn").addEventListener("click", () => openBatch(null));
function openBatch(b) {
  editingBatch = b;
  $("#bTitle").textContent = b ? "Edit batch" : "New batch";
  $("#bName").value = b?.name ?? ""; $("#bName").disabled = !!b;
  $("#bCap").value = b?.capacity ?? ""; $("#bDate").value = b?.examDate ?? ""; $("#bTime").value = b?.examTime ?? "";
  $("#bDelete").hidden = !b; $("#bErr").textContent = "";
  batchDlg.showModal();
}
$("#bCancel").addEventListener("click", () => batchDlg.close());
$("#bSave").addEventListener("click", async () => {
  const name = $("#bName").value.trim(), cap = toNum($("#bCap").value);
  if (!name) { $("#bErr").textContent = "Enter a batch name."; return; }
  if (cap == null || cap < 1 || !Number.isInteger(cap)) { $("#bErr").textContent = "Seats must be a whole number of 1 or more."; return; }
  if (!editingBatch && batchMap.has(name)) { $("#bErr").textContent = "A batch with this name already exists."; return; }
  const have = membersOf(name).length;
  if (cap < have) { $("#bErr").textContent = `This batch already has ${have} students, so seats cannot be fewer.`; return; }
  try {
    await setDoc(doc(db, "batches", sid(name)), { name, capacity: cap, examDate: $("#bDate").value, examTime: $("#bTime").value.trim() }, { merge: true });
    batchDlg.close(); toast("Batch saved");
  } catch { $("#bErr").textContent = "Could not save."; }
});
$("#bDelete").addEventListener("click", async () => {
  if (!editingBatch) return;
  if (membersOf(editingBatch.name).length) { $("#bErr").textContent = "This batch still has students. Move or delete them first."; return; }
  if (!confirm(`Delete batch ${editingBatch.name}?`)) return;
  try { await deleteDoc(doc(db, "batches", sid(editingBatch.name))); batchDlg.close(); toast("Batch deleted"); }
  catch { $("#bErr").textContent = "Could not delete."; }
});
function renderBatches() {
  const box = $("#batchCards"); box.replaceChildren();
  batchList.forEach((b) => {
    const mem = membersOf(b.name), pres = mem.filter((s) => s.present).length, cap = Number(b.capacity) || 1;
    const reached = b.examDate && todayStr() >= b.examDate;
    box.append(el("div", { class: "bcard" },
      el("div", { class: "bc-h" }, el("b", {}, "Batch " + b.name),
        el("span", { class: "chip " + (b.issued ? "done" : "") }, b.issued ? "Admit issued" : "Not issued")),
      el("p", {}, `Seats: ${mem.length}/${cap} • ${Math.max(0, cap - mem.length)} free`),
      el("div", { class: "bar" + (mem.length >= cap ? " full" : "") }, el("i", { style: `width:${Math.min(100, (mem.length / cap) * 100)}%` })),
      el("p", {}, b.examDate ? `Exam: ${fmtDate(b.examDate)}${b.examTime ? ", " + b.examTime : ""}` : "No exam date set"),
      el("p", {}, reached ? `Present ${pres} • Absent ${mem.length - pres}` : `Present ${pres} (absentees are counted from the exam date)`),
      el("div", { class: "row" },
        el("button", { class: "btn small", onclick: () => openBatch(b) }, "✎ Edit"),
        el("button", { class: "btn small", onclick: () => openAtt(b.name) }, "📋 Attendance"),
        b.issued
          ? el("button", { class: "btn small danger", onclick: () => revokeBatch(b) }, "↩ Revoke admit")
          : el("button", { class: "btn small primary", onclick: () => issueBatch(b) }, "📢 Issue admit"))));
  });
  if (!batchList.length) box.append(el("p", { class: "muted" }, "No batches yet. Press “New batch” to start."));
}

/* ---------- Issue / revoke admit cards (student portal) ---------- */
const cardId = (s) => `${sid(s.roll)}-${normMobile(s.mobile)}`;
function cardDate(s) {
  const b = batchMap.get(s.batch);
  return b?.examDate ? fmtDate(b.examDate) + (b.examTime ? ", " + b.examTime : "") : admitCfg.date;
}
async function issueBatch(b) {
  const cfg = { ...admitCfg, ...readAdmitInputs() };
  if (!cfg.inst) { toast("First enter and save the institution name on the Admit tab.", true); showTab("admit"); return; }
  const mem = membersOf(b.name);
  if (!mem.length) { toast("This batch has no students.", true); return; }
  const ok = mem.filter((s) => normMobile(s.mobile).length === 11), skipped = mem.filter((s) => normMobile(s.mobile).length !== 11);
  if (!ok.length) { toast("No student has a mobile number. A mobile number is required to issue a card.", true); return; }
  if (!confirm(`Issue admit cards to ${ok.length} students of batch ${b.name}?${skipped.length ? `\n(${skipped.length} students without a mobile number will be skipped)` : ""}`)) return;
  try {
    for (let i = 0; i < ok.length; i += 400) {
      const wb = writeBatch(db);
      ok.slice(i, i + 400).forEach((s) => wb.set(doc(db, "admitCards", cardId(s)), {
        roll: s.roll, name: s.name, batch: s.batch || "", class: s.class || "", father: s.father || "",
        inst: cfg.inst, exam: cfg.exam, date: cardDate(s), venue: cfg.venue, note: cfg.note, issuedAt: serverTimestamp() }));
      await wb.commit();
    }
    await setDoc(doc(db, "batches", sid(b.name)), { issued: true, issuedAt: serverTimestamp() }, { merge: true });
    toast(`✅ Admit cards issued to ${ok.length} students` + (skipped.length ? ` • Skipped rolls: ${skipped.slice(0, 5).map((s) => s.roll).join(", ")}` : ""));
  } catch { toast("Could not issue. Check your connection and Firestore rules.", true); }
}
async function revokeBatch(b) {
  if (!confirm(`Revoke admit cards of batch ${b.name}? Students will no longer be able to download them.`)) return;
  try {
    const mem = membersOf(b.name).filter((s) => normMobile(s.mobile).length === 11);
    for (let i = 0; i < mem.length; i += 400) {
      const wb = writeBatch(db);
      mem.slice(i, i + 400).forEach((s) => wb.delete(doc(db, "admitCards", cardId(s))));
      await wb.commit();
    }
    await setDoc(doc(db, "batches", sid(b.name)), { issued: false }, { merge: true });
    toast("Admit cards revoked");
  } catch { toast("Could not revoke.", true); }
}

/* ---------- Attendance list ---------- */
const attDlg = $("#attDialog");
let attBatch = null;
function openAtt(name) { attBatch = name; renderAtt(); attDlg.showModal(); }
$("#attClose").addEventListener("click", () => attDlg.close());
function renderAtt() {
  if (!attBatch) return;
  const mem = membersOf(attBatch), pres = mem.filter((s) => s.present), abs = mem.filter((s) => !s.present);
  $("#attTitle").textContent = "Batch " + attBatch + " — Attendance";
  $("#attSum").textContent = `Present ${pres.length} • Absent ${abs.length} • Total ${mem.length}`;
  const box = $("#attList"); box.replaceChildren();
  const sec = (title, arr, present) => {
    box.append(el("p", { class: "attsec" }, `${title} (${arr.length})`));
    arr.forEach((s) => box.append(el("div", { class: "stu" },
      el("div", { class: "info" }, el("b", {}, s.name), el("small", {}, "Roll " + s.roll)),
      el("button", { type: "button", class: "btn small " + (present ? "ghost" : "primary"), onclick: async () => {
        try { await setDoc(doc(db, "students", s.id), { present: !present, presentAt: present ? null : serverTimestamp() }, { merge: true }); }
        catch { toast("Could not update.", true); }
      } }, present ? "Mark absent" : "Mark present"))));
  };
  sec("❌ Absent", abs, false); sec("✅ Present", pres, true);
}
$("#attReset").addEventListener("click", async () => {
  if (!attBatch || !confirm("Clear attendance for everyone in this batch and start fresh?")) return;
  try {
    const mem = membersOf(attBatch).filter((s) => s.present);
    for (let i = 0; i < mem.length; i += 400) {
      const wb = writeBatch(db);
      mem.slice(i, i + 400).forEach((s) => wb.set(doc(db, "students", s.id), { present: false, presentAt: null }, { merge: true }));
      await wb.commit();
    }
    toast("Attendance reset");
  } catch { toast("Could not reset.", true); }
});

/* ---------- Excel import ---------- */
let pending = [];
$("#xlsFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (!window.XLSX) { toast("Excel library not loaded — connect to the internet and retry.", true); return; }
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    parseRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false }));
  } catch { toast("Could not read the file. Use an .xlsx file.", true); }
  e.target.value = "";
});
const ALIAS = { roll: "roll", id: "roll", name: "name", studentname: "name", batch: "batch", batchno: "batch", batchnumber: "batch",
  class: "class", father: "father", fathername: "father", mobile: "mobile", phone: "mobile",
  mcq: "mcq", word: "word", msword: "word", excel: "excel", msexcel: "excel", ppt: "ppt", powerpoint: "ppt", mspowerpoint: "ppt", viva: "viva" };
const MARK_FIELD = { mcq: "mcq", word: "pWord", excel: "pExcel", ppt: "pPpt", viva: "viva" };
function parseRows(rows) {
  const ok = [], errs = [], seen = new Set();
  const assign = new Map(students.map((s) => [s.id.toLowerCase(), s.batch || ""]));
  const counts = new Map();
  assign.forEach((b) => b && counts.set(b, (counts.get(b) || 0) + 1));
  rows.forEach((raw, i) => {
    const r = {};
    for (const [k, v] of Object.entries(raw)) { const key = ALIAS[k.toLowerCase().replace(/[^a-z]/g, "")]; if (key) r[key] = String(v).trim(); }
    const line = i + 2;
    if (!r.roll || !r.name) { if (Object.values(r).some(Boolean)) errs.push(`Row ${line}: Roll or Name is missing`); return; }
    const key = sid(r.roll).toLowerCase();
    if (seen.has(key)) { errs.push(`Row ${line}: roll ${r.roll} appears twice in the file`); return; }
    const batch = r.batch || "";
    if (batch) {
      const b = batchMap.get(batch);
      if (!b) { errs.push(`Row ${line}: batch "${batch}" does not exist (create it on the Batches tab first)`); return; }
      const old = assign.get(key) || "";
      if (old !== batch && (counts.get(batch) || 0) >= Number(b.capacity)) { errs.push(`Row ${line}: batch ${batch} is full (${b.capacity} seats)`); return; }
    }
    const d = { id: sid(r.roll), roll: r.roll, name: r.name, batch, class: r.class || "", father: r.father || "", mobile: r.mobile || "" };
    for (const k of Object.keys(MARK_FIELD)) {
      if (r[k]) {
        const n = toNum(r[k]);
        if (n == null || n < 0 || n > Number(max[k])) { errs.push(`Row ${line}: invalid ${k.toUpperCase()} mark`); return; }
        d[MARK_FIELD[k]] = n;
      }
    }
    const old = assign.get(key) || "";
    if (old) counts.set(old, (counts.get(old) || 1) - 1);
    if (batch) counts.set(batch, (counts.get(batch) || 0) + 1);
    assign.set(key, batch);
    seen.add(key); ok.push(d);
  });
  pending = ok;
  $("#upPreview").hidden = false;
  $("#upSummary").textContent = `${ok.length} students ready to import${errs.length ? " • " + errs.length + " rows have problems and will be skipped" : ""}`;
  const tbl = $("#upTable");
  tbl.replaceChildren(el("tr", {}, ["Roll", "Name", "Batch", "Class", "Father", "Mobile"].map((h) => el("th", {}, h))));
  ok.slice(0, 5).forEach((d) => tbl.append(el("tr", {}, [d.roll, d.name, d.batch, d.class, d.father, d.mobile].map((x) => el("td", {}, x)))));
  $("#upErrors").replaceChildren(...errs.slice(0, 40).map((m) => el("li", {}, m)));
  $("#importBtn").hidden = !ok.length;
}
$("#importBtn").addEventListener("click", async () => {
  if (!pending.length) return;
  const btn = $("#importBtn"); btn.disabled = true;
  try {
    for (let i = 0; i < pending.length; i += 400) {
      const wb = writeBatch(db);
      pending.slice(i, i + 400).forEach(({ id, ...d }) => {
        let data = { ...d, updatedAt: serverTimestamp() };
        if (["mcq", "pWord", "pExcel", "pPpt", "viva"].some((k) => data[k] != null)) data = { ...marksPayload(data), updatedAt: data.updatedAt };
        wb.set(doc(db, "students", id), data, { merge: true });
      });
      await wb.commit();
    }
    toast(`✅ ${pending.length} students imported`);
    pending = []; $("#upPreview").hidden = true; showTab("students");
  } catch { toast("Import failed. Check your connection and login.", true); }
  finally { btn.disabled = false; }
});

/* ---------- Excel export ---------- */
function download(rows, sheet, file) {
  if (!window.XLSX) { toast("Excel library not loaded.", true); return; }
  if (!rows.length) { toast("Nothing to export.", true); return; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet);
  XLSX.writeFile(wb, file);
}
$("#exStudents").addEventListener("click", () => {
  download(students.filter((s) => inBatch(s, $("#xBatch").value)).map((s) => ({
    Roll: s.roll, Name: s.name, Batch: s.batch || "", Class: s.class || "", Father: s.father || "", Mobile: s.mobile || "",
    MCQ: s.mcq ?? "", Word: s.pWord ?? "", Excel: s.pExcel ?? "", PPT: s.pPpt ?? "", Viva: s.viva ?? "" })), "Students", "students.xlsx");
});
function exportResults(batchVal) {
  download(students.filter((s) => inBatch(s, batchVal)).map((s) => {
    const v = valsOf(s);
    return { Roll: s.roll, Name: s.name, Batch: s.batch || "", Class: s.class || "", Father: s.father || "", Mobile: s.mobile || "",
      Attendance: s.present ? "Present" : (batchMap.get(s.batch)?.examDate ? "Absent" : ""),
      MCQ: v.mcq ?? "", Word: s.pWord ?? "", Excel: s.pExcel ?? "", PPT: s.pPpt ?? "", Practical: v.practical ?? "", Viva: v.viva ?? "",
      Total: totalOf(s) ?? "", Result: { pass: "Pass", fail: "Fail", absent: "Absent", pending: "" }[resultOf(s).state] };
  }), "Results", "results.xlsx");
}
$("#exResults").addEventListener("click", () => exportResults($("#xBatch").value));
$("#exportBtn").addEventListener("click", () => exportResults($("#resBatch").value));

/* ---------- Results & pass conditions ---------- */
(function buildRules() {
  const full = [["mcq", "MCQ"], ["word", "Word"], ["excel", "Excel"], ["ppt", "PPT"], ["viva", "Viva"]];
  $("#fullMarks").replaceChildren(...full.map(([k, label]) =>
    el("label", {}, label, el("input", { id: "rf-" + k, type: "number", min: "0", inputmode: "decimal" }))));
  $("#rules").replaceChildren(...SUBJ.map(({ k, label, icon }) => {
    const pass = el("input", { id: "rp-" + k, type: "number", min: "0", inputmode: "decimal" });
    const tick = el("input", { type: "checkbox", id: "rq-" + k });
    tick.addEventListener("change", () => { pass.disabled = !tick.checked; });
    return el("div", { class: "rule" },
      el("div", { class: "rule-h" }, icon + " " + label + (k === "practical" ? " (Word + Excel + PPT)" : "")),
      el("label", {}, "Pass mark", pass),
      el("label", { class: "tick" }, tick, el("span", {}, `✔ Failing ${label} = overall Fail`)));
  }));
})();
function fillRuleInputs() {
  for (const k of ["mcq", "word", "excel", "ppt", "viva"]) if (document.activeElement !== $("#rf-" + k)) $("#rf-" + k).value = max[k];
  SUBJ.forEach(({ k }) => {
    if (document.activeElement !== $("#rp-" + k)) $("#rp-" + k).value = rule.pass[k] ?? 0;
    $("#rq-" + k).checked = !!rule.req[k]; $("#rp-" + k).disabled = !rule.req[k];
  });
  if (document.activeElement !== $("#passTotal")) $("#passTotal").value = rule.total ?? 0;
}
$("#saveMax").addEventListener("click", async () => {
  const m = {}, pass = {}, req = {};
  for (const k of ["mcq", "word", "excel", "ppt", "viva"]) {
    const f = toNum($("#rf-" + k).value);
    if (f == null || f < 0) { toast("Enter valid full marks for every subject.", true); return; }
    m[k] = f;
  }
  const fullOfNew = { mcq: m.mcq, practical: m.word + m.excel + m.ppt, viva: m.viva };
  for (const { k, label } of SUBJ) {
    const p = toNum($("#rp-" + k).value) ?? 0;
    req[k] = $("#rq-" + k).checked; pass[k] = p;
    if (req[k] && (p < 0 || p > fullOfNew[k])) { toast(`${label} pass mark cannot exceed its full marks.`, true); return; }
  }
  const pt = toNum($("#passTotal").value) ?? 0;
  if (pt < 0 || pt > fullOfNew.mcq + fullOfNew.practical + fullOfNew.viva) { toast("Overall pass total is not valid.", true); return; }
  try { await setDoc(doc(db, "settings", "marks"), { ...m, pass, req, passTotal: pt }); toast("Settings saved"); $("#rulesBox").open = false; }
  catch { toast("Could not save settings.", true); }
});
function renderResults() {
  const rs = students.filter((s) => inBatch(s, $("#resBatch").value));
  const c = { pass: 0, fail: 0, absent: 0, pending: 0 };
  rs.forEach((s) => c[resultOf(s).state]++);
  $("#resStats").replaceChildren(
    el("span", { class: "chip" }, `Total ${rs.length}`), el("span", { class: "chip done" }, `Pass ${c.pass}`),
    el("span", { class: "chip bad" }, `Fail ${c.fail}`), el("span", { class: "chip warn" }, `Absent ${c.absent}`),
    el("span", { class: "chip" }, `Pending ${c.pending}`));
  const t = $("#resTable");
  t.replaceChildren(el("tr", {}, ["Roll", "Name", "Batch", "MCQ", "Word", "Excel", "PPT", "Practical", "Viva", "Total", "Result"].map((h) => el("th", {}, h))));
  rs.slice(0, 500).forEach((s) => {
    const r = resultOf(s), v = valsOf(s);
    const bad = (k) => (r.failed.includes(k) ? "bad" : "");
    t.append(el("tr", {}, el("td", {}, s.roll), el("td", {}, s.name), el("td", {}, s.batch || ""),
      el("td", { class: bad("mcq") }, fmt(v.mcq)), el("td", {}, fmt(s.pWord ?? null)), el("td", {}, fmt(s.pExcel ?? null)), el("td", {}, fmt(s.pPpt ?? null)),
      el("td", { class: bad("practical") }, fmt(v.practical)), el("td", { class: bad("viva") }, fmt(v.viva)),
      el("td", {}, fmt(totalOf(s))), el("td", {}, el("span", { class: "chip " + STATE_CLS[r.state] }, STATE_TXT[r.state]))));
  });
}

/* ---------- Admit cards (print) ---------- */
const A = { inst: $("#aInst"), exam: $("#aExam"), date: $("#aDate"), venue: $("#aVenue"), note: $("#aNote") };
function fillAdmitInputs() { for (const k of Object.keys(A)) if (document.activeElement !== A[k]) A[k].value = admitCfg[k] ?? ""; }
function readAdmitInputs() { const c = {}; for (const k of Object.keys(A)) c[k] = A[k].value.trim(); return c; }
$("#aSave").addEventListener("click", async () => {
  admitCfg = { ...admitCfg, ...readAdmitInputs() };
  try { await setDoc(doc(db, "settings", "admit"), admitCfg); toast("Details saved"); } catch { toast("Could not save.", true); }
});
function buildCard(s, cfg, qrBox) {
  const row = (l, v) => (v ? el("div", {}, el("b", {}, l + ": "), v) : "");
  return el("div", { class: "acard" },
    el("div", { class: "ah" }, el("h4", {}, cfg.inst || "Institution name"),
      cfg.exam ? el("p", { class: "ex" }, cfg.exam) : "", el("span", { class: "tag" }, "ADMIT CARD")),
    el("div", { class: "abody" },
      el("div", { class: "af" }, row("Name", s.name), row("Roll", s.roll), row("Batch", s.batch), row("Class", s.class),
        row("Father's name", s.father), row("Date & time", cardDate(s)), row("Venue", cfg.venue)), qrBox),
    cfg.note ? el("p", { class: "anote" }, cfg.note) : "",
    el("div", { class: "asign" }, el("span", {}, "Candidate's signature"), el("span", {}, "Authority's signature")));
}
$("#aGen").addEventListener("click", () => {
  if (!window.QRCode) { toast("QR library not loaded — connect to the internet and retry.", true); return; }
  const cfg = readAdmitInputs();
  const rolls = $("#aRolls").value.split(/[,\s]+/).filter(Boolean).map((r) => sid(r).toLowerCase());
  let list = students.filter((s) => inBatch(s, $("#aBatch").value));
  if (rolls.length) list = list.filter((s) => rolls.includes(s.id.toLowerCase()));
  const area = $("#cardsArea"); area.replaceChildren();
  if (!list.length) { $("#aInfo").textContent = "No students found."; $("#aPrint").hidden = true; return; }
  const shown = list.slice(0, 200);
  shown.forEach((s) => {
    const qr = el("div", { class: "qr" });
    area.append(buildCard(s, cfg, qr));
    new QRCode(qr, { text: String(s.roll), width: 184, height: 184, correctLevel: QRCode.CorrectLevel.M });
  });
  $("#aInfo").textContent = `${shown.length} cards generated${list.length > shown.length ? " (first 200 shown; pick a batch or rolls for the rest)" : ""}.`;
  $("#aPrint").hidden = false;
  area.scrollIntoView({ behavior: "smooth", block: "start" });
});
$("#aPrint").addEventListener("click", () => window.print());

fillRuleInputs();
