import { db, auth } from "./firebase-config.js";
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch, serverTimestamp, query, limit } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

window.__appReady = true;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- ছোট হেল্পার ---------- */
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
  t.textContent = msg;
  t.classList.toggle("bad", bad);
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
const sid = (v) => String(v ?? "").trim().replace(/[\/\s]+/g, "_");
const toNum = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
const fmt = (n) => (n == null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(1));
const totalOf = (s) => {
  const p = [s.mcq, s.practical, s.viva].filter((x) => typeof x === "number");
  return p.length ? p.reduce((a, b) => a + b, 0) : null;
};

const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const batchOf = (s) => s.batch || "";
const inBatch = (s, v) => (!v ? true : v === "__none" ? !s.batch : s.batch === v);
function fillBatchFilters() {
  const list = [...new Set(students.map(batchOf).filter(Boolean))].sort(nat);
  const hasNone = students.some((s) => !s.batch);
  for (const sel of [$("#batchFilter"), $("#resBatch"), $("#aBatch")]) {
    const old = sel.value;
    sel.replaceChildren(el("option", { value: "" }, `সব ব্যাচ (${students.length} জন)`),
      ...list.map((b) => el("option", { value: b }, `ব্যাচ ${b} (${students.filter((s) => s.batch === b).length} জন)`)),
      ...(hasNone ? [el("option", { value: "__none" }, "ব্যাচ নেই")] : []));
    sel.value = [...sel.options].some((o) => o.value === old) ? old : "";
  }
  $("#batchList").replaceChildren(...list.map((b) => el("option", { value: b })));
}

/* ---------- স্টেট ---------- */
let students = [];
let byKey = new Map();
let max = { mcq: 30, practical: 20, viva: 10 };
let unsubStudents = null, unsubSettings = null, unsubAdmit = null;
let admitCfg = { inst: "", exam: "", date: "", venue: "", note: "পরীক্ষার হলে এই কার্ড সঙ্গে আনতে হবে। মোবাইল ফোন নিষিদ্ধ।" };
let current = null;      // মার্ক ডায়ালগে খোলা স্টুডেন্ট
let editing = null;      // এডিট করা স্টুডেন্ট
let scanFlow = false;    // স্ক্যান থেকে এসেছে কি না

/* ---------- থিম ---------- */
const root = document.documentElement;
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch {}
$("#themeBtn").addEventListener("click", () => {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});

/* ---------- PWA ---------- */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $("#installBtn").hidden = true;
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
  $("#loginView").hidden = on;
  $("#appView").hidden = !on;
  $("#bottomNav").hidden = !on;
  $("#logoutBtn").hidden = !on;
  if (on) subscribe();
  else { unsubscribe(); stopScan(); students = []; byKey = new Map(); }
});

function subscribe() {
  unsubscribe();
  unsubStudents = onSnapshot(query(collection(db, "students"), limit(3000)), (snap) => {
    students = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    students.sort((a, b) => (!a.batch !== !b.batch ? (a.batch ? -1 : 1) : nat(batchOf(a), batchOf(b)) || nat(a.roll, b.roll)));
    byKey = new Map(students.map((s) => [s.id.toLowerCase(), s]));
    fillBatchFilters(); renderStudents(); renderResults();
  }, () => toast("ডাটা লোড করা যায়নি (অনুমতি বা নেট সমস্যা)।", true));
  unsubAdmit = onSnapshot(doc(db, "settings", "admit"), (s) => {
    if (s.exists()) { admitCfg = { ...admitCfg, ...s.data() }; fillAdmitInputs(); }
  }, () => {});
  unsubSettings = onSnapshot(doc(db, "settings", "marks"), (s) => {
    if (s.exists()) max = { ...max, ...s.data() };
    fillMaxInputs(); renderStudents(); renderResults();
  }, () => {});
}
function unsubscribe() {
  if (unsubStudents) unsubStudents();
  if (unsubSettings) unsubSettings();
  if (unsubAdmit) unsubAdmit();
  unsubStudents = unsubSettings = unsubAdmit = null;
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
let stream = null, scanning = false, detector = null, lastBad = { t: "", at: 0 };
const cv = document.createElement("canvas");
const cx = cv.getContext("2d", { willReadFrequently: true });

$("#scanBtn").addEventListener("click", startScan);
$("#stopBtn").addEventListener("click", stopScan);

async function startScan() {
  if (scanning) return;
  if (!navigator.mediaDevices?.getUserMedia) { toast("এই ব্রাউজারে ক্যামেরা সাপোর্ট নেই (HTTPS লাগবে)।", true); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch {
    $("#scanMsg").textContent = "ক্যামেরার অনুমতি দিন, তারপর আবার চেষ্টা করুন।";
    return;
  }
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
    if (detector) {
      const r = await detector.detect(video);
      text = r[0]?.rawValue || null;
    } else if (window.jsQR && video.videoWidth) {
      const w = 480, h = Math.round((video.videoHeight / video.videoWidth) * w);
      cv.width = w; cv.height = h;
      cx.drawImage(video, 0, 0, w, h);
      const img = cx.getImageData(0, 0, w, h);
      text = jsQR(img.data, w, h)?.data || null;
    }
  } catch {}
  if (text && onCode(text)) return;
  setTimeout(loop, 150);
}
function findByCode(text) {
  const c = new Set();
  const t = String(text).trim();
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
function onCode(text) {
  const s = findByCode(text);
  if (s) {
    navigator.vibrate?.(60);
    stopScan();
    openMarks(s, true);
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
  stopScan(); openMarks(s, false); $("#manualRoll").value = "";
});
$("#manualRoll").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#manualBtn").click(); } });

/* ---------- মার্ক ডায়ালগ ---------- */
const markDlg = $("#markDialog");
const mk = { mcq: $("#mkMcq"), practical: $("#mkPrac"), viva: $("#mkViva") };
function openMarks(s, fromScan) {
  current = s; scanFlow = fromScan;
  $("#mkName").textContent = s.name;
  $("#mkInfo").textContent = `রোল: ${s.roll}${s.batch ? " • ব্যাচ " + s.batch : ""}${s.class ? " • " + s.class : ""}${s.father ? " • পিতা: " + s.father : ""}`;
  $("#mkMaxMcq").textContent = `(পূর্ণমান ${max.mcq})`;
  $("#mkMaxPrac").textContent = `(পূর্ণমান ${max.practical})`;
  $("#mkMaxViva").textContent = `(পূর্ণমান ${max.viva})`;
  mk.mcq.value = s.mcq ?? ""; mk.practical.value = s.practical ?? ""; mk.viva.value = s.viva ?? "";
  $("#mkErr").textContent = "";
  updTotal();
  markDlg.showModal();
  setTimeout(() => mk.mcq.focus(), 50);
}
function updTotal() {
  $("#mkTotal").textContent = fmt(totalOf({ mcq: toNum(mk.mcq.value), practical: toNum(mk.practical.value), viva: toNum(mk.viva.value) }));
}
Object.values(mk).forEach((i) => i.addEventListener("input", updTotal));
$("#mkCancel").addEventListener("click", () => { markDlg.close(); if (scanFlow) startScan(); });
markDlg.addEventListener("cancel", () => { if (scanFlow) setTimeout(startScan, 0); });
$("#mkSave").addEventListener("click", async () => {
  const vals = { mcq: toNum(mk.mcq.value), practical: toNum(mk.practical.value), viva: toNum(mk.viva.value) };
  for (const [k, label] of [["mcq", "MCQ"], ["practical", "Practical"], ["viva", "Viva"]]) {
    if (vals[k] != null && (vals[k] < 0 || vals[k] > Number(max[k]))) {
      $("#mkErr").textContent = `${label} মার্ক ০ থেকে ${max[k]} এর মধ্যে হতে হবে।`; return;
    }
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
function renderStudents() {
  const q = $("#search").value.trim().toLowerCase();
  const bf = $("#batchFilter").value;
  const list = students.filter((s) => inBatch(s, bf) && (!q || [s.roll, s.name, s.class, s.batch].join(" ").toLowerCase().includes(q)));
  const cnt = new Map(); list.forEach((s) => cnt.set(batchOf(s), (cnt.get(batchOf(s)) || 0) + 1));
  let lastB = null;
  $("#stuCount").textContent = `মোট ${students.length} জন${q ? " • পাওয়া গেছে " + list.length : ""}`;
  const box = $("#stuList");
  box.replaceChildren();
  list.slice(0, 300).forEach((s) => {
    const t = totalOf(s);
    if (batchOf(s) !== lastB) {
      lastB = batchOf(s);
      box.append(el("div", { class: "bhead" }, lastB ? "ব্যাচ " + lastB : "ব্যাচ নেই", el("small", {}, cnt.get(lastB) + " জন")));
    }
    box.append(el("div", { class: "stu" },
      el("div", { class: "info" },
        el("b", {}, s.name),
        el("small", {}, `রোল ${s.roll}${s.class ? " • " + s.class : ""} `),
        el("span", { class: "chip" + (t != null ? " done" : "") }, t != null ? "মোট " + fmt(t) : "মার্ক বাকি")),
      el("div", { class: "acts" },
        el("button", { class: "btn small primary", onclick: () => openMarks(s, false) }, "মার্ক"),
        el("button", { class: "btn small ghost", "aria-label": "এডিট", onclick: () => openStudent(s) }, "✎"))));
  });
  if (list.length > 300) box.append(el("p", { class: "muted" }, "প্রথম ৩০০ জন দেখানো হচ্ছে — খুঁজে বের করতে সার্চ করুন।"));
  if (!list.length) box.append(el("p", { class: "muted" }, "কোনো স্টুডেন্ট নেই। নতুন যোগ করুন বা Excel আপলোড করুন।"));
}

/* ---------- স্টুডেন্ট যোগ/এডিট ---------- */
const stuDlg = $("#stuDialog");
$("#addStuBtn").addEventListener("click", () => openStudent(null));
function openStudent(s) {
  editing = s;
  $("#stuTitle").textContent = s ? "স্টুডেন্ট এডিট" : "নতুন স্টুডেন্ট";
  $("#fRoll").value = s?.roll ?? ""; $("#fRoll").disabled = !!s;
  $("#fName").value = s?.name ?? ""; $("#fBatch").value = s?.batch ?? ""; $("#fClass").value = s?.class ?? "";
  $("#fFather").value = s?.father ?? ""; $("#fMobile").value = s?.mobile ?? "";
  $("#stuDelete").hidden = !s; $("#stuErr").textContent = "";
  stuDlg.showModal();
}
$("#stuCancel").addEventListener("click", () => stuDlg.close());
$("#stuSave").addEventListener("click", async () => {
  const roll = $("#fRoll").value.trim(), name = $("#fName").value.trim();
  if (!roll || !name) { $("#stuErr").textContent = "রোল ও নাম দিন।"; return; }
  const id = editing ? editing.id : sid(roll);
  if (!editing && byKey.has(id.toLowerCase())) { $("#stuErr").textContent = "এই রোল আগে থেকেই আছে।"; return; }
  const btn = $("#stuSave"); btn.disabled = true;
  try {
    await setDoc(doc(db, "students", id), {
      roll, name, batch: $("#fBatch").value.trim(), class: $("#fClass").value.trim(), father: $("#fFather").value.trim(),
      mobile: $("#fMobile").value.trim(), updatedAt: serverTimestamp()
    }, { merge: true });
    stuDlg.close(); toast("সেভ হয়েছে");
  } catch { $("#stuErr").textContent = "সেভ করা যায়নি।"; }
  finally { btn.disabled = false; }
});
$("#stuDelete").addEventListener("click", async () => {
  if (!editing || !confirm(`"${editing.name}" কে মুছে ফেলবেন?`)) return;
  try { await deleteDoc(doc(db, "students", editing.id)); stuDlg.close(); toast("মুছে ফেলা হয়েছে"); }
  catch { $("#stuErr").textContent = "মুছতে পারা যায়নি।"; }
});

/* ---------- বাল্ক আপলোড ---------- */
let pending = [];
$("#xlsFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (!window.XLSX) { toast("Excel লাইব্রেরি লোড হয়নি — ইন্টারনেট চালু করে আবার চেষ্টা করুন।", true); return; }
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
    parseRows(rows);
  } catch { toast("ফাইল পড়া যায়নি। .xlsx ফরম্যাট দিন।", true); }
  e.target.value = "";
});
const ALIAS = { roll: "roll", id: "roll", name: "name", studentname: "name", batch: "batch", batchno: "batch", batchnumber: "batch", class: "class", father: "father", fathername: "father",
  mobile: "mobile", phone: "mobile", mcq: "mcq", practical: "practical", viva: "viva" };
function parseRows(rows) {
  const ok = [], errs = [], seen = new Set();
  rows.forEach((raw, i) => {
    const r = {};
    for (const [k, v] of Object.entries(raw)) { const key = ALIAS[k.toLowerCase().replace(/[^a-z]/g, "")]; if (key) r[key] = String(v).trim(); }
    const line = i + 2;
    if (!r.roll || !r.name) { if (Object.values(r).some(Boolean)) errs.push(`সারি ${line}: Roll বা Name নেই`); return; }
    const id = sid(r.roll).toLowerCase();
    if (seen.has(id)) { errs.push(`সারি ${line}: রোল ${r.roll} ফাইলে দু'বার আছে`); return; }
    const d = { id: sid(r.roll), roll: r.roll, name: r.name, batch: r.batch || "", class: r.class || "", father: r.father || "", mobile: r.mobile || "" };
    for (const k of ["mcq", "practical", "viva"]) {
      if (r[k]) {
        const n = toNum(r[k]);
        if (n == null || n < 0 || n > Number(max[k])) { errs.push(`সারি ${line}: ${k.toUpperCase()} মার্ক সঠিক নয়`); return; }
        d[k] = n;
      }
    }
    seen.add(id); ok.push(d);
  });
  pending = ok;
  $("#upPreview").hidden = false;
  $("#upSummary").textContent = `${ok.length} জন ইমপোর্টের জন্য প্রস্তুত${errs.length ? " • " + errs.length + "টি সারিতে সমস্যা" : ""}`;
  const tbl = $("#upTable");
  tbl.replaceChildren(el("tr", {}, ["Roll", "Name", "Batch", "Class", "Father", "Mobile"].map((h) => el("th", {}, h))));
  ok.slice(0, 5).forEach((d) => tbl.append(el("tr", {}, [d.roll, d.name, d.batch, d.class, d.father, d.mobile].map((x) => el("td", {}, x)))));
  $("#upErrors").replaceChildren(...errs.slice(0, 30).map((m) => el("li", {}, m)));
  $("#importBtn").hidden = !ok.length;
}
$("#importBtn").addEventListener("click", async () => {
  if (!pending.length) return;
  const btn = $("#importBtn"); btn.disabled = true;
  try {
    for (let i = 0; i < pending.length; i += 400) {
      const batch = writeBatch(db);
      pending.slice(i, i + 400).forEach(({ id, ...d }) => {
        const data = { ...d, updatedAt: serverTimestamp() };
        if (data.mcq != null || data.practical != null || data.viva != null) data.total = totalOf(data);
        batch.set(doc(db, "students", id), data, { merge: true });
      });
      await batch.commit();
    }
    toast(`✅ ${pending.length} জন স্টুডেন্ট ইমপোর্ট হয়েছে`);
    pending = []; $("#upPreview").hidden = true; showTab("students");
  } catch { toast("ইমপোর্ট করা যায়নি। নেট ও লগইন দেখুন।", true); }
  finally { btn.disabled = false; }
});

/* ---------- রেজাল্ট ---------- */
function fillMaxInputs() {
  $("#maxMcq").value = max.mcq; $("#maxPrac").value = max.practical; $("#maxViva").value = max.viva;
}
$("#saveMax").addEventListener("click", async () => {
  const m = { mcq: toNum($("#maxMcq").value), practical: toNum($("#maxPrac").value), viva: toNum($("#maxViva").value) };
  if (Object.values(m).some((x) => x == null || x < 0)) { toast("সঠিক পূর্ণমান দিন।", true); return; }
  try { await setDoc(doc(db, "settings", "marks"), m); toast("পূর্ণমান সেভ হয়েছে"); }
  catch { toast("সেভ করা যায়নি।", true); }
});
function renderResults() {
  const t = $("#resTable");
  const rs = students.filter((s) => inBatch(s, $("#resBatch").value));
  const done = rs.filter((s) => totalOf(s) != null).length;
  $("#resStats").textContent = `মোট ${rs.length} জন • মার্ক দেওয়া হয়েছে ${done} জনের • বাকি ${rs.length - done} জন`;
  t.replaceChildren(el("tr", {}, ["Roll", "Name", "Batch", "Class", "MCQ", "Practical", "Viva", "Total"].map((h) => el("th", {}, h))));
  rs.slice(0, 500).forEach((s) => t.append(el("tr", {},
    [s.roll, s.name, s.batch || "", s.class || "", fmt(s.mcq ?? null), fmt(s.practical ?? null), fmt(s.viva ?? null), fmt(totalOf(s))].map((x) => el("td", {}, x)))));
}
$("#exportBtn").addEventListener("click", () => {
  if (!window.XLSX) { toast("Excel লাইব্রেরি লোড হয়নি।", true); return; }
  const data = students.filter((s) => inBatch(s, $("#resBatch").value)).map((s) => ({ Roll: s.roll, Name: s.name, Batch: s.batch || "", Class: s.class || "", Father: s.father || "", Mobile: s.mobile || "",
    MCQ: s.mcq ?? "", Practical: s.practical ?? "", Viva: s.viva ?? "", Total: totalOf(s) ?? "" }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Results");
  XLSX.writeFile(wb, "results.xlsx");
});

fillMaxInputs();

/* ---------- অ্যাডমিট কার্ড ---------- */
const A = { inst: $("#aInst"), exam: $("#aExam"), date: $("#aDate"), venue: $("#aVenue"), note: $("#aNote") };
function fillAdmitInputs() {
  for (const k of Object.keys(A)) if (document.activeElement !== A[k]) A[k].value = admitCfg[k] ?? "";
}
function readAdmitInputs() {
  const c = {};
  for (const k of Object.keys(A)) c[k] = A[k].value.trim();
  return c;
}
$("#aSave").addEventListener("click", async () => {
  admitCfg = { ...admitCfg, ...readAdmitInputs() };
  try { await setDoc(doc(db, "settings", "admit"), admitCfg); toast("তথ্য সেভ হয়েছে"); }
  catch { toast("সেভ করা যায়নি।", true); }
});
function buildCard(s, cfg, qrBox) {
  const row = (l, v) => (v ? el("div", {}, el("b", {}, l + ": "), v) : "");
  return el("div", { class: "acard" },
    el("div", { class: "ah" },
      el("h4", {}, cfg.inst || "প্রতিষ্ঠানের নাম"),
      cfg.exam ? el("p", { class: "ex" }, cfg.exam) : "",
      el("span", { class: "tag" }, "ADMIT CARD • প্রবেশপত্র")),
    el("div", { class: "abody" },
      el("div", { class: "af" },
        row("নাম", s.name), row("রোল", s.roll), row("ব্যাচ", s.batch), row("ক্লাস", s.class),
        row("পিতার নাম", s.father), row("তারিখ ও সময়", cfg.date), row("কেন্দ্র", cfg.venue)),
      qrBox),
    cfg.note ? el("p", { class: "anote" }, cfg.note) : "",
    el("div", { class: "asign" }, el("span", {}, "পরীক্ষার্থীর স্বাক্ষর"), el("span", {}, "কর্তৃপক্ষের স্বাক্ষর")));
}
$("#aGen").addEventListener("click", () => {
  if (!window.QRCode) { toast("QR লাইব্রেরি লোড হয়নি — ইন্টারনেট চালু করে আবার চেষ্টা করুন।", true); return; }
  const cfg = readAdmitInputs();
  const rolls = $("#aRolls").value.split(/[,\s]+/).filter(Boolean).map((r) => sid(r).toLowerCase());
  let list = students.filter((s) => inBatch(s, $("#aBatch").value));
  if (rolls.length) list = list.filter((s) => rolls.includes(s.id.toLowerCase()));
  const area = $("#cardsArea");
  area.replaceChildren();
  if (!list.length) { $("#aInfo").textContent = "কোনো স্টুডেন্ট পাওয়া যায়নি।"; $("#aPrint").hidden = true; return; }
  const shown = list.slice(0, 200);
  shown.forEach((s) => {
    const qr = el("div", { class: "qr" });
    area.append(buildCard(s, cfg, qr));
    new QRCode(qr, { text: String(s.roll), width: 184, height: 184, correctLevel: QRCode.CorrectLevel.M });
  });
  $("#aInfo").textContent = `${shown.length} টি কার্ড তৈরি হয়েছে${list.length > shown.length ? " (প্রথম ২০০টি; বাকিদের জন্য ব্যাচ বা রোল বেছে নিন)" : ""}। প্রিন্ট করতে নিচের বাটন চাপুন — A4 পাতায় ৮টি করে কার্ড আসবে।`;
  $("#aPrint").hidden = false;
  area.scrollIntoView({ behavior: "smooth", block: "start" });
});
$("#aPrint").addEventListener("click", () => window.print());
