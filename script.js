import { db, auth } from "./firebase-config.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch, serverTimestamp, query, limit } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

window.__appReady = true;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- হেল্পার ---------- */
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
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
}
const sid = (v) => String(v ?? "").trim().replace(/[\/\s]+/g, "_");
const toNum = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
const fmt = (n) => (n == null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(1));
const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const pad = (n) => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function fmtDate(iso) {
  if (!iso) return "";
  try { return new Date(iso + "T00:00:00").toLocaleDateString("bn-BD", { day: "numeric", month: "long", year: "numeric" }); } catch { return iso; }
}
function normMobile(m) {
  let d = String(m ?? "").replace(/\D/g, "");
  if (d.length >= 11) d = d.slice(-11); else if (d.length === 10) d = "0" + d;
  return d;
}
const SUBJ = [{ k: "mcq", label: "MCQ", icon: "📝" }, { k: "practical", label: "Practical", icon: "🧪" }, { k: "viva", label: "Viva", icon: "🎤" }];
const totalOf = (s) => {
  const p = SUBJ.map((x) => s[x.k]).filter((x) => typeof x === "number");
  return p.length ? p.reduce((a, b) => a + b, 0) : null;
};

/* ---------- স্টেট ---------- */
let students = [], byKey = new Map();
let batchList = [], batchMap = new Map();
let max = { mcq: 30, practical: 20, viva: 10 };
let rule = { pass: { mcq: 0, practical: 0, viva: 0 }, req: { mcq: false, practical: false, viva: false }, total: 0 };
let admitCfg = { inst: "", exam: "", date: "", venue: "", note: "পরীক্ষার হলে এই কার্ড সঙ্গে আনতে হবে। মোবাইল ফোন নিষিদ্ধ।" };
let unsubs = [];
let current = null, editing = null, scanFlow = false, scanMode = "att";

const batchNames = () => [...new Set([...batchList.map((b) => b.name), ...students.map((s) => s.batch).filter(Boolean)])].sort(nat);
const membersOf = (name) => students.filter((s) => s.batch === name);
const inBatch = (s, v) => (!v ? true : v === "__none" ? !s.batch : s.batch === v);
function isAbsent(s) {
  const b = batchMap.get(s.batch);
  return !!(b && b.examDate && todayStr() >= b.examDate && !s.present);
}
function judge(v) {
  if (!SUBJ.some((x) => typeof v[x.k] === "number")) return { state: "pending", failed: [] };
  const failed = [];
  let incomplete = false;
  for (const { k } of SUBJ) {
    if (!rule.req[k]) continue;
    if (typeof v[k] !== "number") incomplete = true;
    else if (v[k] < Number(rule.pass[k] || 0)) failed.push(k);
  }
  const allIn = SUBJ.every((x) => typeof v[x.k] === "number");
  const t = totalOf(v);
  const needTotal = Number(rule.total) > 0;
  if (failed.length || (needTotal && allIn && t < Number(rule.total))) return { state: "fail", failed };
  if (incomplete || (needTotal && !allIn)) return { state: "pending", failed: [] };
  return { state: "pass", failed: [] };
}
function resultOf(s) {
  if (totalOf(s) == null && isAbsent(s)) return { state: "absent", failed: [] };
  return judge(s);
}
const STATE_TXT = { pass: "পাশ", fail: "ফেল", absent: "অনুপস্থিত", pending: "মার্ক বাকি" };
const STATE_CLS = { pass: "done", fail: "bad", absent: "warn", pending: "" };

/* ---------- থিম ও PWA ---------- */
const root = document.documentElement;
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch {}
$("#themeBtn").addEventListener("click", () => {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("#installBtn").hidden = true;
});
window.addEventListener("appinstalled", () => { $("#installBtn").hidden = true; });

/* ---------- লগইন ---------- */
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginBtn");
  btn.disabled = true; $("#loginErr").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value);
  } catch (err) {
    const c = err.code || "";
    const why = c.includes("network") ? "ইন্টারনেট সংযোগ নেই।"
      : c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-login") ? "ইমেইল বা পাসওয়ার্ড ভুল, অথবা Firebase-এ এই ইউজার তৈরি করা হয়নি।"
      : c.includes("operation-not-allowed") || c.includes("configuration-not-found") ? "Firebase Authentication-এ Email/Password চালু করা হয়নি।"
      : c.includes("unauthorized-domain") ? "এই সাইটের ডোমেইন Firebase → Authentication → Settings → Authorized domains-এ যোগ করুন।"
      : c.includes("api-key") ? "Firebase API key ঠিক নেই।"
      : c.includes("too-many") ? "অনেকবার ভুল হয়েছে, কিছুক্ষণ পরে চেষ্টা করুন।"
      : "লগইন করা যায়নি।";
    $("#loginErr").textContent = why + (c ? " (" + c + ")" : "");
  } finally { btn.disabled = false; }
});
$("#logoutBtn").addEventListener("click", () => signOut(auth));
onAuthStateChanged(auth, (user) => {
  const on = !!user;
  $("#loginView").hidden = on; $("#appView").hidden = !on;
  $("#bottomNav").hidden = !on; $("#logoutBtn").hidden = !on;
  if (on) subscribe(); else { unsubscribe(); stopScan(); students = []; byKey = new Map(); batchList = []; batchMap = new Map(); }
});
function subscribe() {
  unsubscribe();
  const warn = () => toast("ডাটা লোড করা যায়নি (অনুমতি বা নেট সমস্যা)।", true);
  unsubs.push(onSnapshot(query(collection(db, "students"), limit(3000)), (snap) => {
    students = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    students.sort((a, b) => (!a.batch !== !b.batch ? (a.batch ? -1 : 1) : nat(a.batch || "", b.batch || "") || nat(a.roll, b.roll)));
    byKey = new Map(students.map((s) => [s.id.toLowerCase(), s]));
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
      max = { mcq: d.mcq ?? max.mcq, practical: d.practical ?? max.practical, viva: d.viva ?? max.viva };
      rule = { pass: { ...rule.pass, ...(d.pass || {}) }, req: { ...rule.req, ...(d.req || {}) }, total: d.passTotal ?? rule.total };
    }
    fillRuleInputs(); renderAll();
  }, () => {}));
  unsubs.push(onSnapshot(doc(db, "settings", "admit"), (s) => {
    if (s.exists()) { admitCfg = { ...admitCfg, ...s.data() }; fillAdmitInputs(); }
  }, () => {}));
}
function unsubscribe() { unsubs.forEach((u) => u()); unsubs = []; }
function renderAll() { fillBatchSelects(); renderStudents(); renderBatches(); renderResults(); if (attDlg.open) renderAtt(); }

function fillBatchSelects() {
  const names = batchNames();
  for (const sel of [$("#batchFilter"), $("#resBatch"), $("#aBatch")]) {
    const old = sel.value;
    sel.replaceChildren(el("option", { value: "" }, `সব ব্যাচ (${students.length} জন)`),
      ...names.map((b) => el("option", { value: b }, `ব্যাচ ${b} (${membersOf(b).length} জন)`)),
      ...(students.some((s) => !s.batch) ? [el("option", { value: "__none" }, "ব্যাচ নেই")] : []));
    sel.value = [...sel.options].some((o) => o.value === old) ? old : "";
  }
  const fb = $("#fBatch"), oldF = fb.value;
  fb.replaceChildren(el("option", { value: "" }, "— ব্যাচ নেই —"),
    ...batchList.map((b) => el("option", { value: b.name }, `ব্যাচ ${b.name} (${membersOf(b.name).length}/${b.capacity})`)));
  if ([...fb.options].some((o) => o.value === oldF)) fb.value = oldF;
}

/* ---------- ট্যাব ---------- */
$$("#bottomNav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
function showTab(name) {
  $$(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + name));
  $$("#bottomNav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name !== "scan") stopScan();
  window.scrollTo({ top: 0 });
}

/* ---------- স্ক্যান ---------- */
const video = $("#video");
let stream = null, scanning = false, detector = null, lastBad = { t: "", at: 0 }, lastOk = { id: "", at: 0 }, bannerTimer;
const cv = document.createElement("canvas");
const cx = cv.getContext("2d", { willReadFrequently: true });
$("#scanBtn").addEventListener("click", startScan);
$("#stopBtn").addEventListener("click", stopScan);
$$("#modeSeg button").forEach((b) => b.addEventListener("click", () => {
  scanMode = b.dataset.mode;
  $$("#modeSeg button").forEach((x) => x.classList.toggle("on", x === b));
  $("#attBanner").hidden = true;
}));
function banner(kind, text, sub = "") {
  const b = $("#attBanner");
  b.className = "banner " + kind; b.hidden = false;
  b.replaceChildren(text, sub ? el("small", {}, sub) : "");
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => (b.hidden = true), 4000);
}
async function startScan() {
  if (scanning) return;
  if (!navigator.mediaDevices?.getUserMedia) { toast("এই ব্রাউজারে ক্যামেরা সাপোর্ট নেই (HTTPS লাগবে)।", true); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch { $("#scanMsg").textContent = "ক্যামেরার অনুমতি দিন, তারপর আবার চেষ্টা করুন।"; return; }
  video.srcObject = stream;
  await video.play().catch(() => {});
  scanning = true;
  detector = "BarcodeDetector" in window ? new BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] }) : null;
  $("#scanBtn").hidden = true; $("#stopBtn").hidden = false;
  $("#scanHint").textContent = "অ্যাডমিট কার্ডের QR ফ্রেমের মধ্যে ধরুন";
  $("#scanMsg").textContent = "";
  loop();
}
function stopScan() {
  scanning = false;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  $("#scanBtn").hidden = false; $("#stopBtn").hidden = true;
  $("#scanHint").textContent = "ক্যামেরা বন্ধ আছে";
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
async function handleAttendance(s) {
  navigator.vibrate?.(60);
  const r = await markPresent(s);
  const mem = s.batch ? membersOf(s.batch) : [];
  const sub = s.batch ? `ব্যাচ ${s.batch}: ${mem.filter((x) => x.present).length}/${mem.length} জন উপস্থিত` : "";
  const b = batchMap.get(s.batch);
  const dateNote = b?.examDate && b.examDate !== todayStr() ? " • আজ এই ব্যাচের পরীক্ষার তারিখ নয়" : "";
  if (r === "ok") banner("ok", `✅ ${s.name} (রোল ${s.roll}) — উপস্থিত`, sub + dateNote);
  else if (r === "already") banner("info", `ℹ️ ${s.name} আগেই উপস্থিত ধরা হয়েছে`, sub);
  else banner("bad", "হাজিরা সেভ করা যায়নি", "নেট ও লগইন দেখুন");
}
function onCode(text) {
  const s = findByCode(text);
  if (s) {
    if (scanMode === "att") {
      const now = Date.now();
      if (lastOk.id !== s.id || now - lastOk.at > 2500) { lastOk = { id: s.id, at: now }; handleAttendance(s); }
      return false;
    }
    navigator.vibrate?.(60); stopScan(); openMarks(s, true);
    return true;
  }
  const now = Date.now();
  if (lastBad.t !== text || now - lastBad.at > 3000) {
    lastBad = { t: text, at: now };
    $("#scanMsg").textContent = "এই কোডের স্টুডেন্ট পাওয়া যায়নি: " + String(text).slice(0, 40);
  }
  return false;
}
$("#manualBtn").addEventListener("click", () => {
  const s = findByCode($("#manualRoll").value);
  if (!s) { toast("এই রোলের স্টুডেন্ট পাওয়া যায়নি।", true); return; }
  $("#manualRoll").value = "";
  if (scanMode === "att") { handleAttendance(s); return; }
  stopScan(); openMarks(s, false);
});
$("#manualRoll").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#manualBtn").click(); } });

/* ---------- মার্ক এন্ট্রি (সুন্দর ফর্ম) ---------- */
const markDlg = $("#markDialog");
const mkIn = {};
function openMarks(s, fromScan) {
  current = s; scanFlow = fromScan;
  $("#mkAv").textContent = (s.name || "?").trim().charAt(0).toUpperCase();
  $("#mkName").textContent = s.name;
  $("#mkInfo").textContent = `রোল ${s.roll}${s.batch ? " • ব্যাচ " + s.batch : ""}${s.class ? " • " + s.class : ""}`;
  const att = $("#mkAtt");
  att.textContent = s.present ? "✅ উপস্থিত" : isAbsent(s) ? "⚠ অনুপস্থিত" : "হাজিরা বাকি";
  att.className = "chip " + (s.present ? "done" : isAbsent(s) ? "warn" : "");
  const box = $("#mkSubjects");
  box.replaceChildren();
  SUBJ.forEach(({ k, label, icon }) => {
    const inp = el("input", { type: "number", step: "0.5", min: "0", inputmode: "decimal", "aria-label": label });
    inp.value = s[k] ?? "";
    inp.addEventListener("input", updMark);
    mkIn[k] = inp;
    box.append(el("div", { class: "subj", id: "sj-" + k },
      el("div", { class: "sj-top" }, icon + " " + label, el("span", { class: "st", id: "st-" + k })),
      el("div", { class: "sj-in" }, inp, el("span", {}, "/ " + max[k])),
      el("div", { class: "bar" }, el("i", { id: "bar-" + k })),
      el("small", { id: "hint-" + k }, rule.req[k] ? `পাশ নম্বর ${rule.pass[k] || 0} (বাধ্যতামূলক)` : "")));
  });
  $("#mkFull").textContent = " / " + (Number(max.mcq) + Number(max.practical) + Number(max.viva));
  $("#mkErr").textContent = "";
  updMark();
  markDlg.showModal();
  setTimeout(() => mkIn.mcq.focus(), 60);
}
function curVals() { const v = {}; SUBJ.forEach(({ k }) => (v[k] = toNum(mkIn[k].value))); return v; }
function updMark() {
  const v = curVals();
  SUBJ.forEach(({ k }) => {
    const n = v[k], m = Number(max[k]) || 1;
    $("#bar-" + k).style.width = n == null ? "0%" : Math.min(100, (n / m) * 100) + "%";
    const st = $("#st-" + k), box = $("#sj-" + k);
    let cls = "", txt = "";
    if (n != null && n > m) { cls = "no"; txt = "পূর্ণমানের বেশি!"; }
    else if (n != null && rule.req[k]) { const okk = n >= Number(rule.pass[k] || 0); cls = okk ? "ok" : "no"; txt = okk ? "✓ পাশ" : "✕ ফেল"; }
    st.textContent = txt; st.className = "st " + cls; box.className = "subj " + cls;
  });
  const t = totalOf(v);
  $("#mkTotal").textContent = fmt(t);
  const j = judge(v), badge = $("#mkResult");
  badge.textContent = j.state === "pending" ? "—" : STATE_TXT[j.state];
  badge.className = "badge " + (j.state === "pass" || j.state === "fail" ? j.state : "");
  const why = j.failed.map((k) => SUBJ.find((x) => x.k === k).label);
  $("#mkNote").textContent = j.state === "fail" ? (why.length ? "ফেল: " + why.join(", ") + " এ পাশ নম্বর পায়নি।" : `মোট নম্বর ${rule.total} এর কম।`) : "";
}
$("#mkCancel").addEventListener("click", () => { markDlg.close(); if (scanFlow) startScan(); });
markDlg.addEventListener("cancel", () => { if (scanFlow) setTimeout(startScan, 0); });
$("#mkSave").addEventListener("click", async () => {
  const vals = curVals();
  for (const { k, label } of SUBJ) {
    if (vals[k] != null && (vals[k] < 0 || vals[k] > Number(max[k]))) { $("#mkErr").textContent = `${label} মার্ক ০ থেকে ${max[k]} এর মধ্যে হতে হবে।`; return; }
  }
  const btn = $("#mkSave"); btn.disabled = true;
  try {
    await setDoc(doc(db, "students", current.id), { ...vals, total: totalOf(vals), updatedAt: serverTimestamp() }, { merge: true });
    markDlg.close();
    toast("✅ " + current.name + " এর মার্ক সেভ হয়েছে");
    if (scanFlow) startScan();
  } catch { $("#mkErr").textContent = "সেভ করা যায়নি। লগইন ও নেট দেখুন।"; }
  finally { btn.disabled = false; }
});

/* ---------- স্টুডেন্ট তালিকা ---------- */
$("#search").addEventListener("input", renderStudents);
$("#batchFilter").addEventListener("change", renderStudents);
$("#resBatch").addEventListener("change", renderResults);
function resultChip(s) {
  const r = resultOf(s), t = totalOf(s);
  const txt = r.state === "pass" || r.state === "fail" ? `${STATE_TXT[r.state]} • মোট ${fmt(t)}` : STATE_TXT[r.state];
  return el("span", { class: "chip " + STATE_CLS[r.state] }, txt);
}
function renderStudents() {
  const q = $("#search").value.trim().toLowerCase(), bf = $("#batchFilter").value;
  const list = students.filter((s) => inBatch(s, bf) && (!q || [s.roll, s.name, s.class, s.batch].join(" ").toLowerCase().includes(q)));
  const cnt = new Map(); list.forEach((s) => cnt.set(s.batch || "", (cnt.get(s.batch || "") || 0) + 1));
  $("#stuCount").textContent = `মোট ${students.length} জন${q || bf ? " • পাওয়া গেছে " + list.length : ""}`;
  const box = $("#stuList"); box.replaceChildren();
  let lastB = null;
  list.slice(0, 300).forEach((s) => {
    if ((s.batch || "") !== lastB) {
      lastB = s.batch || "";
      box.append(el("div", { class: "bhead" }, lastB ? "ব্যাচ " + lastB : "ব্যাচ নেই", el("small", {}, cnt.get(lastB) + " জন")));
    }
    box.append(el("div", { class: "stu" },
      el("div", { class: "info" }, el("b", {}, s.name),
        el("small", {}, `রোল ${s.roll}${s.class ? " • " + s.class : ""} `), resultChip(s)),
      el("div", { class: "acts" },
        el("button", { class: "btn small primary", onclick: () => openMarks(s, false) }, "মার্ক"),
        el("button", { class: "btn small ghost", "aria-label": "এডিট", onclick: () => openStudent(s) }, "✎"))));
  });
  if (list.length > 300) box.append(el("p", { class: "muted" }, "প্রথম ৩০০ জন দেখানো হচ্ছে — খুঁজে বের করতে সার্চ করুন।"));
  if (!list.length) box.append(el("p", { class: "muted" }, "কোনো স্টুডেন্ট নেই। আগে ব্যাচ তৈরি করুন, তারপর স্টুডেন্ট যোগ করুন বা Excel আপলোড করুন।"));
}

/* ---------- স্টুডেন্ট যোগ/এডিট (সিট সীমা মেনে) ---------- */
const stuDlg = $("#stuDialog");
$("#addStuBtn").addEventListener("click", () => openStudent(null));
function openStudent(s) {
  editing = s;
  $("#stuTitle").textContent = s ? "স্টুডেন্ট এডিট" : "নতুন স্টুডেন্ট";
  $("#fRoll").value = s?.roll ?? ""; $("#fRoll").disabled = !!s;
  $("#fName").value = s?.name ?? ""; $("#fBatch").value = s?.batch ?? "";
  $("#fClass").value = s?.class ?? ""; $("#fFather").value = s?.father ?? ""; $("#fMobile").value = s?.mobile ?? "";
  $("#stuDelete").hidden = !s; $("#stuErr").textContent = "";
  stuDlg.showModal();
}
$("#stuCancel").addEventListener("click", () => stuDlg.close());
$("#stuSave").addEventListener("click", async () => {
  const roll = $("#fRoll").value.trim(), name = $("#fName").value.trim(), batch = $("#fBatch").value;
  if (!roll || !name) { $("#stuErr").textContent = "রোল ও নাম দিন।"; return; }
  const id = editing ? editing.id : sid(roll);
  if (!editing && byKey.has(id.toLowerCase())) { $("#stuErr").textContent = "এই রোল আগে থেকেই আছে।"; return; }
  if (batch && batch !== editing?.batch) {
    const b = batchMap.get(batch);
    if (!b) { $("#stuErr").textContent = "ব্যাচটি তৈরি করা নেই।"; return; }
    if (membersOf(batch).length >= Number(b.capacity)) { $("#stuErr").textContent = `ব্যাচ ${batch} এর ${b.capacity}টি সিট পূর্ণ।`; return; }
  }
  const btn = $("#stuSave"); btn.disabled = true;
  try {
    await setDoc(doc(db, "students", id), { roll, name, batch, class: $("#fClass").value.trim(), father: $("#fFather").value.trim(),
      mobile: $("#fMobile").value.trim(), updatedAt: serverTimestamp() }, { merge: true });
    stuDlg.close(); toast("সেভ হয়েছে");
  } catch { $("#stuErr").textContent = "সেভ করা যায়নি।"; }
  finally { btn.disabled = false; }
});
$("#stuDelete").addEventListener("click", async () => {
  if (!editing || !confirm(`"${editing.name}" কে মুছে ফেলবেন?`)) return;
  try { await deleteDoc(doc(db, "students", editing.id)); stuDlg.close(); toast("মুছে ফেলা হয়েছে"); }
  catch { $("#stuErr").textContent = "মুছতে পারা যায়নি।"; }
});

/* ---------- ব্যাচ ---------- */
const batchDlg = $("#batchDialog");
let editingBatch = null;
$("#addBatchBtn").addEventListener("click", () => openBatch(null));
function openBatch(b) {
  editingBatch = b;
  $("#bTitle").textContent = b ? "ব্যাচ এডিট" : "নতুন ব্যাচ";
  $("#bName").value = b?.name ?? ""; $("#bName").disabled = !!b;
  $("#bCap").value = b?.capacity ?? ""; $("#bDate").value = b?.examDate ?? ""; $("#bTime").value = b?.examTime ?? "";
  $("#bDelete").hidden = !b; $("#bErr").textContent = "";
  batchDlg.showModal();
}
$("#bCancel").addEventListener("click", () => batchDlg.close());
$("#bSave").addEventListener("click", async () => {
  const name = $("#bName").value.trim(), cap = toNum($("#bCap").value);
  if (!name) { $("#bErr").textContent = "ব্যাচের নাম দিন।"; return; }
  if (cap == null || cap < 1 || !Number.isInteger(cap)) { $("#bErr").textContent = "সিট সংখ্যা ১ বা তার বেশি পূর্ণসংখ্যা দিন।"; return; }
  if (!editingBatch && batchMap.has(name)) { $("#bErr").textContent = "এই নামে ব্যাচ আগেই আছে।"; return; }
  const have = membersOf(name).length;
  if (cap < have) { $("#bErr").textContent = `এই ব্যাচে এখনই ${have} জন আছে, সিট এর কম হতে পারে না।`; return; }
  try {
    await setDoc(doc(db, "batches", sid(name)), { name, capacity: cap, examDate: $("#bDate").value, examTime: $("#bTime").value.trim() }, { merge: true });
    batchDlg.close(); toast("ব্যাচ সেভ হয়েছে");
  } catch { $("#bErr").textContent = "সেভ করা যায়নি।"; }
});
$("#bDelete").addEventListener("click", async () => {
  if (!editingBatch) return;
  if (membersOf(editingBatch.name).length) { $("#bErr").textContent = "ব্যাচে স্টুডেন্ট আছে, আগে তাদের সরান।"; return; }
  if (!confirm(`ব্যাচ ${editingBatch.name} মুছবেন?`)) return;
  try { await deleteDoc(doc(db, "batches", sid(editingBatch.name))); batchDlg.close(); toast("ব্যাচ মুছে গেছে"); }
  catch { $("#bErr").textContent = "মুছতে পারা যায়নি।"; }
});
function renderBatches() {
  const box = $("#batchCards"); box.replaceChildren();
  batchList.forEach((b) => {
    const mem = membersOf(b.name), pres = mem.filter((s) => s.present).length, cap = Number(b.capacity) || 1;
    const reached = b.examDate && todayStr() >= b.examDate;
    box.append(el("div", { class: "bcard" },
      el("div", { class: "bc-h" }, el("b", {}, "ব্যাচ " + b.name),
        el("span", { class: "chip " + (b.issued ? "done" : "") }, b.issued ? "অ্যাডমিট ইস্যু হয়েছে" : "ইস্যু হয়নি")),
      el("p", {}, `সিট: ${mem.length}/${cap} জন • বাকি ${Math.max(0, cap - mem.length)}`),
      el("div", { class: "bar" + (mem.length >= cap ? " full" : "") }, el("i", { style: `width:${Math.min(100, (mem.length / cap) * 100)}%` })),
      el("p", {}, b.examDate ? `পরীক্ষা: ${fmtDate(b.examDate)}${b.examTime ? ", " + b.examTime : ""}` : "পরীক্ষার তারিখ দেওয়া হয়নি"),
      el("p", {}, reached ? `উপস্থিত ${pres} • অনুপস্থিত ${mem.length - pres}` : `উপস্থিত ${pres} (পরীক্ষার দিন থেকে অনুপস্থিত গণনা হবে)`),
      el("div", { class: "row" },
        el("button", { class: "btn small", onclick: () => openBatch(b) }, "✎ এডিট"),
        el("button", { class: "btn small", onclick: () => openAtt(b.name) }, "📋 হাজিরা"),
        b.issued
          ? el("button", { class: "btn small danger", onclick: () => revokeBatch(b) }, "↩ প্রত্যাহার")
          : el("button", { class: "btn small primary", onclick: () => issueBatch(b) }, "📢 অ্যাডমিট ইস্যু"))));
  });
  if (!batchList.length) box.append(el("p", { class: "muted" }, "এখনো কোনো ব্যাচ নেই। \"নতুন ব্যাচ\" চেপে শুরু করুন।"));
}

/* ---------- অ্যাডমিট ইস্যু / প্রত্যাহার (স্টুডেন্ট পোর্টালের জন্য) ---------- */
const cardId = (s) => `${sid(s.roll)}-${normMobile(s.mobile)}`;
function cardDate(s) {
  const b = batchMap.get(s.batch);
  return b?.examDate ? fmtDate(b.examDate) + (b.examTime ? ", " + b.examTime : "") : admitCfg.date;
}
async function issueBatch(b) {
  const cfg = { ...admitCfg, ...readAdmitInputs() };
  if (!cfg.inst) { toast("আগে \"অ্যাডমিট\" ট্যাবে প্রতিষ্ঠানের নাম দিয়ে সেভ করুন।", true); showTab("admit"); return; }
  const mem = membersOf(b.name);
  if (!mem.length) { toast("এই ব্যাচে কোনো স্টুডেন্ট নেই।", true); return; }
  const ok = mem.filter((s) => normMobile(s.mobile).length === 11), skipped = mem.filter((s) => normMobile(s.mobile).length !== 11);
  if (!ok.length) { toast("কারো মোবাইল নম্বর নেই — মোবাইল ছাড়া ইস্যু করা যায় না।", true); return; }
  if (!confirm(`ব্যাচ ${b.name} এর ${ok.length} জনের অ্যাডমিট কার্ড ইস্যু করবেন?${skipped.length ? `\n(${skipped.length} জনের মোবাইল নম্বর নেই, তাদের বাদ যাবে)` : ""}`)) return;
  try {
    for (let i = 0; i < ok.length; i += 400) {
      const wb = writeBatch(db);
      ok.slice(i, i + 400).forEach((s) => wb.set(doc(db, "admitCards", cardId(s)), {
        roll: s.roll, name: s.name, batch: s.batch || "", class: s.class || "", father: s.father || "",
        inst: cfg.inst, exam: cfg.exam, date: cardDate(s), venue: cfg.venue, note: cfg.note, issuedAt: serverTimestamp() }));
      await wb.commit();
    }
    await setDoc(doc(db, "batches", sid(b.name)), { issued: true, issuedAt: serverTimestamp() }, { merge: true });
    toast(`✅ ${ok.length} জনের অ্যাডমিট ইস্যু হয়েছে` + (skipped.length ? ` • বাদ: রোল ${skipped.slice(0, 5).map((s) => s.roll).join(", ")}` : ""));
  } catch { toast("ইস্যু করা যায়নি। নেট ও Rules দেখুন।", true); }
}
async function revokeBatch(b) {
  if (!confirm(`ব্যাচ ${b.name} এর অ্যাডমিট প্রত্যাহার করবেন? স্টুডেন্টরা আর ডাউনলোড করতে পারবে না।`)) return;
  try {
    const mem = membersOf(b.name).filter((s) => normMobile(s.mobile).length === 11);
    for (let i = 0; i < mem.length; i += 400) {
      const wb = writeBatch(db);
      mem.slice(i, i + 400).forEach((s) => wb.delete(doc(db, "admitCards", cardId(s))));
      await wb.commit();
    }
    await setDoc(doc(db, "batches", sid(b.name)), { issued: false }, { merge: true });
    toast("অ্যাডমিট প্রত্যাহার হয়েছে");
  } catch { toast("প্রত্যাহার করা যায়নি।", true); }
}

/* ---------- হাজিরা তালিকা ---------- */
const attDlg = $("#attDialog");
let attBatch = null;
function openAtt(name) { attBatch = name; renderAtt(); attDlg.showModal(); }
$("#attClose").addEventListener("click", () => attDlg.close());
function renderAtt() {
  if (!attBatch) return;
  const mem = membersOf(attBatch), pres = mem.filter((s) => s.present), abs = mem.filter((s) => !s.present);
  $("#attTitle").textContent = "ব্যাচ " + attBatch + " — হাজিরা";
  $("#attSum").textContent = `উপস্থিত ${pres.length} • অনুপস্থিত ${abs.length} • মোট ${mem.length}`;
  const box = $("#attList"); box.replaceChildren();
  const sec = (title, arr, present) => {
    box.append(el("p", { class: "attsec" }, `${title} (${arr.length})`));
    arr.forEach((s) => box.append(el("div", { class: "stu" },
      el("div", { class: "info" }, el("b", {}, s.name), el("small", {}, "রোল " + s.roll)),
      el("button", { type: "button", class: "btn small " + (present ? "ghost" : "primary"), onclick: async () => {
        try { await setDoc(doc(db, "students", s.id), { present: !present, presentAt: present ? null : serverTimestamp() }, { merge: true }); }
        catch { toast("বদলানো যায়নি।", true); }
      } }, present ? "অনুপস্থিত করুন" : "উপস্থিত করুন"))));
  };
  sec("❌ অনুপস্থিত", abs, false); sec("✅ উপস্থিত", pres, true);
}
$("#attReset").addEventListener("click", async () => {
  if (!attBatch || !confirm("এই ব্যাচের সবার হাজিরা মুছে নতুন করে শুরু করবেন?")) return;
  try {
    const mem = membersOf(attBatch).filter((s) => s.present);
    for (let i = 0; i < mem.length; i += 400) {
      const wb = writeBatch(db);
      mem.slice(i, i + 400).forEach((s) => wb.set(doc(db, "students", s.id), { present: false, presentAt: null }, { merge: true }));
      await wb.commit();
    }
    toast("হাজিরা রিসেট হয়েছে");
  } catch { toast("রিসেট করা যায়নি।", true); }
});

/* ---------- বাল্ক আপলোড (ব্যাচ ও সিট যাচাই সহ) ---------- */
let pending = [];
$("#xlsFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (!window.XLSX) { toast("Excel লাইব্রেরি লোড হয়নি — ইন্টারনেট চালু করে আবার চেষ্টা করুন।", true); return; }
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    parseRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false }));
  } catch { toast("ফাইল পড়া যায়নি। .xlsx ফরম্যাট দিন।", true); }
  e.target.value = "";
});
const ALIAS = { roll: "roll", id: "roll", name: "name", studentname: "name", batch: "batch", batchno: "batch", batchnumber: "batch",
  class: "class", father: "father", fathername: "father", mobile: "mobile", phone: "mobile", mcq: "mcq", practical: "practical", viva: "viva" };
function parseRows(rows) {
  const ok = [], errs = [], seen = new Set();
  const assign = new Map(students.map((s) => [s.id.toLowerCase(), s.batch || ""]));
  const counts = new Map();
  assign.forEach((b) => b && counts.set(b, (counts.get(b) || 0) + 1));
  rows.forEach((raw, i) => {
    const r = {};
    for (const [k, v] of Object.entries(raw)) { const key = ALIAS[k.toLowerCase().replace(/[^a-z]/g, "")]; if (key) r[key] = String(v).trim(); }
    const line = i + 2;
    if (!r.roll || !r.name) { if (Object.values(r).some(Boolean)) errs.push(`সারি ${line}: Roll বা Name নেই`); return; }
    const key = sid(r.roll).toLowerCase();
    if (seen.has(key)) { errs.push(`সারি ${line}: রোল ${r.roll} ফাইলে দু'বার আছে`); return; }
    const batch = r.batch || "";
    if (batch) {
      const b = batchMap.get(batch);
      if (!b) { errs.push(`সারি ${line}: ব্যাচ "${batch}" তৈরি করা নেই (আগে ব্যাচ ট্যাবে বানান)`); return; }
      const old = assign.get(key) || "";
      if (old !== batch && (counts.get(batch) || 0) >= Number(b.capacity)) { errs.push(`সারি ${line}: ব্যাচ ${batch} এর ${b.capacity}টি সিট পূর্ণ`); return; }
    }
    const d = { id: sid(r.roll), roll: r.roll, name: r.name, batch, class: r.class || "", father: r.father || "", mobile: r.mobile || "" };
    for (const k of ["mcq", "practical", "viva"]) {
      if (r[k]) {
        const n = toNum(r[k]);
        if (n == null || n < 0 || n > Number(max[k])) { errs.push(`সারি ${line}: ${k.toUpperCase()} মার্ক সঠিক নয়`); return; }
        d[k] = n;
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
  $("#upSummary").textContent = `${ok.length} জন ইমপোর্টের জন্য প্রস্তুত${errs.length ? " • " + errs.length + "টি সারিতে সমস্যা (সেগুলো বাদ যাবে)" : ""}`;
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
        const data = { ...d, updatedAt: serverTimestamp() };
        if (data.mcq != null || data.practical != null || data.viva != null) data.total = totalOf(data);
        wb.set(doc(db, "students", id), data, { merge: true });
      });
      await wb.commit();
    }
    toast(`✅ ${pending.length} জন স্টুডেন্ট ইমপোর্ট হয়েছে`);
    pending = []; $("#upPreview").hidden = true; showTab("students");
  } catch { toast("ইমপোর্ট করা যায়নি। নেট ও লগইন দেখুন।", true); }
  finally { btn.disabled = false; }
});

/* ---------- রেজাল্ট ও পাশের শর্ত ---------- */
(function buildRules() {
  $("#rules").replaceChildren(...SUBJ.map(({ k, label, icon }) => {
    const pass = el("input", { id: "rp-" + k, type: "number", min: "0", inputmode: "decimal" });
    const tick = el("input", { type: "checkbox", id: "rq-" + k });
    tick.addEventListener("change", () => { pass.disabled = !tick.checked; });
    return el("div", { class: "rule" },
      el("div", { class: "rule-h" }, icon + " " + label),
      el("div", { class: "rule-g" },
        el("label", {}, "পূর্ণমান", el("input", { id: "rf-" + k, type: "number", min: "0", inputmode: "decimal" })),
        el("label", {}, "পাশ নম্বর", pass)),
      el("label", { class: "tick" }, tick, el("span", {}, `✔ ${label}-এ ফেল করলে মোট ফেল`)));
  }));
})();
function fillRuleInputs() {
  SUBJ.forEach(({ k }) => {
    if (document.activeElement !== $("#rf-" + k)) $("#rf-" + k).value = max[k];
    if (document.activeElement !== $("#rp-" + k)) $("#rp-" + k).value = rule.pass[k] ?? 0;
    $("#rq-" + k).checked = !!rule.req[k]; $("#rp-" + k).disabled = !rule.req[k];
  });
  if (document.activeElement !== $("#passTotal")) $("#passTotal").value = rule.total ?? 0;
}
$("#saveMax").addEventListener("click", async () => {
  const m = {}, pass = {}, req = {};
  for (const { k, label } of SUBJ) {
    const full = toNum($("#rf-" + k).value), p = toNum($("#rp-" + k).value) ?? 0;
    req[k] = $("#rq-" + k).checked;
    if (full == null || full < 0) { toast(`${label} এর সঠিক পূর্ণমান দিন।`, true); return; }
    if (req[k] && (p < 0 || p > full)) { toast(`${label} এর পাশ নম্বর পূর্ণমানের বেশি হতে পারে না।`, true); return; }
    m[k] = full; pass[k] = p;
  }
  const pt = toNum($("#passTotal").value) ?? 0;
  if (pt < 0 || pt > m.mcq + m.practical + m.viva) { toast("মোট পাশ নম্বর সঠিক নয়।", true); return; }
  try { await setDoc(doc(db, "settings", "marks"), { ...m, pass, req, passTotal: pt }); toast("সেভ হয়েছে"); $("#rulesBox").open = false; }
  catch { toast("সেভ করা যায়নি।", true); }
});
function renderResults() {
  const rs = students.filter((s) => inBatch(s, $("#resBatch").value));
  const c = { pass: 0, fail: 0, absent: 0, pending: 0 };
  rs.forEach((s) => c[resultOf(s).state]++);
  $("#resStats").replaceChildren(
    el("span", { class: "chip" }, `মোট ${rs.length}`), el("span", { class: "chip done" }, `পাশ ${c.pass}`),
    el("span", { class: "chip bad" }, `ফেল ${c.fail}`), el("span", { class: "chip warn" }, `অনুপস্থিত ${c.absent}`),
    el("span", { class: "chip" }, `বাকি ${c.pending}`));
  const t = $("#resTable");
  t.replaceChildren(el("tr", {}, ["Roll", "Name", "Batch", "MCQ", "Practical", "Viva", "Total", "ফলাফল"].map((h) => el("th", {}, h))));
  rs.slice(0, 500).forEach((s) => {
    const r = resultOf(s);
    const cell = (k) => el("td", { class: r.failed.includes(k) ? "bad" : "" }, fmt(s[k] ?? null));
    t.append(el("tr", {}, el("td", {}, s.roll), el("td", {}, s.name), el("td", {}, s.batch || ""), cell("mcq"), cell("practical"), cell("viva"),
      el("td", {}, fmt(totalOf(s))), el("td", {}, el("span", { class: "chip " + STATE_CLS[r.state] }, STATE_TXT[r.state]))));
  });
}
$("#exportBtn").addEventListener("click", () => {
  if (!window.XLSX) { toast("Excel লাইব্রেরি লোড হয়নি।", true); return; }
  const data = students.filter((s) => inBatch(s, $("#resBatch").value)).map((s) => ({
    Roll: s.roll, Name: s.name, Batch: s.batch || "", Class: s.class || "", Father: s.father || "", Mobile: s.mobile || "",
    Attendance: s.present ? "Present" : (batchMap.get(s.batch)?.examDate ? "Absent" : ""),
    MCQ: s.mcq ?? "", Practical: s.practical ?? "", Viva: s.viva ?? "", Total: totalOf(s) ?? "",
    Result: { pass: "Pass", fail: "Fail", absent: "Absent", pending: "" }[resultOf(s).state] }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Results");
  XLSX.writeFile(wb, "results.xlsx");
});

/* ---------- অ্যাডমিট কার্ড (প্রিন্ট) ---------- */
const A = { inst: $("#aInst"), exam: $("#aExam"), date: $("#aDate"), venue: $("#aVenue"), note: $("#aNote") };
function fillAdmitInputs() { for (const k of Object.keys(A)) if (document.activeElement !== A[k]) A[k].value = admitCfg[k] ?? ""; }
function readAdmitInputs() { const c = {}; for (const k of Object.keys(A)) c[k] = A[k].value.trim(); return c; }
$("#aSave").addEventListener("click", async () => {
  admitCfg = { ...admitCfg, ...readAdmitInputs() };
  try { await setDoc(doc(db, "settings", "admit"), admitCfg); toast("তথ্য সেভ হয়েছে"); } catch { toast("সেভ করা যায়নি।", true); }
});
function buildCard(s, cfg, qrBox) {
  const row = (l, v) => (v ? el("div", {}, el("b", {}, l + ": "), v) : "");
  return el("div", { class: "acard" },
    el("div", { class: "ah" }, el("h4", {}, cfg.inst || "প্রতিষ্ঠানের নাম"),
      cfg.exam ? el("p", { class: "ex" }, cfg.exam) : "", el("span", { class: "tag" }, "ADMIT CARD • প্রবেশপত্র")),
    el("div", { class: "abody" },
      el("div", { class: "af" }, row("নাম", s.name), row("রোল", s.roll), row("ব্যাচ", s.batch), row("ক্লাস", s.class),
        row("পিতার নাম", s.father), row("তারিখ ও সময়", cardDate(s)), row("কেন্দ্র", cfg.venue)), qrBox),
    cfg.note ? el("p", { class: "anote" }, cfg.note) : "",
    el("div", { class: "asign" }, el("span", {}, "পরীক্ষার্থীর স্বাক্ষর"), el("span", {}, "কর্তৃপক্ষের স্বাক্ষর")));
}
$("#aGen").addEventListener("click", () => {
  if (!window.QRCode) { toast("QR লাইব্রেরি লোড হয়নি — ইন্টারনেট চালু করে আবার চেষ্টা করুন।", true); return; }
  const cfg = readAdmitInputs();
  const rolls = $("#aRolls").value.split(/[,\s]+/).filter(Boolean).map((r) => sid(r).toLowerCase());
  let list = students.filter((s) => inBatch(s, $("#aBatch").value));
  if (rolls.length) list = list.filter((s) => rolls.includes(s.id.toLowerCase()));
  const area = $("#cardsArea"); area.replaceChildren();
  if (!list.length) { $("#aInfo").textContent = "কোনো স্টুডেন্ট পাওয়া যায়নি।"; $("#aPrint").hidden = true; return; }
  const shown = list.slice(0, 200);
  shown.forEach((s) => {
    const qr = el("div", { class: "qr" });
    area.append(buildCard(s, cfg, qr));
    new QRCode(qr, { text: String(s.roll), width: 184, height: 184, correctLevel: QRCode.CorrectLevel.M });
  });
  $("#aInfo").textContent = `${shown.length} টি কার্ড তৈরি হয়েছে${list.length > shown.length ? " (প্রথম ২০০টি; বাকিদের জন্য ব্যাচ বা রোল বেছে নিন)" : ""}।`;
  $("#aPrint").hidden = false;
  area.scrollIntoView({ behavior: "smooth", block: "start" });
});
$("#aPrint").addEventListener("click", () => window.print());

fillRuleInputs();
