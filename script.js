const $ = (id) => document.getElementById(id);
const KEY = "zabdx.notes";
let notes = [], currentId = null, saveTimer = null, delTimer = null;

// ---------- Storage ----------
function load() {
  try { notes = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { notes = []; }
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(notes)); return true; } catch (e) { return false; }
}
const current = () => notes.find((n) => n.id === currentId);

// ---------- Notes ----------
function newNote() {
  const n = { id: Date.now().toString(36), title: "", body: "", updated: Date.now() };
  notes.unshift(n); currentId = n.id; persist(); render(); show(n); openEditor(); $("body").focus();
}
function show(n) { $("title").value = n.title; $("body").value = n.body; $("live").textContent = ""; renderClips(); }
function selectNote(id) {
  stopVoice(); stopAudio(); currentId = id; render(); show(current()); openEditor();
}
function scheduleSave() {
  const n = current(); if (!n) return;
  n.title = $("title").value; n.body = $("body").value; n.updated = Date.now();
  $("saved").textContent = "جاري الحفظ...";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    notes.sort((a, b) => b.updated - a.updated);
    $("saved").textContent = persist() ? "تم الحفظ تلقائياً ✓" : "تعذّر الحفظ في المتصفح";
    renderList();
  }, 300);
}
function deleteNote() {
  const b = $("delBtn");
  if (!b.classList.contains("sure")) {
    b.classList.add("sure"); b.textContent = "اضغط تاني للتأكيد";
    delTimer = setTimeout(resetDel, 3000); return;
  }
  resetDel(); stopVoice(); stopAudio();
  getClips(currentId).then((cs) => cs.forEach((c) => delClip(c.id)));
  notes = notes.filter((n) => n.id !== currentId); persist();
  currentId = notes[0] ? notes[0].id : null;
  if (!currentId) return newNote();
  render(); show(current()); closeEditor();
}
function resetDel() { clearTimeout(delTimer); const b = $("delBtn"); b.classList.remove("sure"); b.textContent = "حذف"; }
function exportNote() {
  const n = current(); if (!n) return;
  const blob = new Blob([(n.title ? n.title + "\n\n" : "") + n.body], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = (n.title || "note").replace(/[\\/:*?"<>|]/g, "") + ".txt"; a.click(); URL.revokeObjectURL(a.href);
}

// ---------- Rendering ----------
function renderList() {
  const q = $("search").value.trim().toLowerCase();
  const items = notes.filter((n) => (n.title + " " + n.body).toLowerCase().includes(q));
  $("list").innerHTML = "";
  if (!items.length) { $("list").innerHTML = '<li class="empty">مفيش ملاحظات</li>'; return; }
  items.forEach((n) => {
    const li = document.createElement("li"); if (n.id === currentId) li.className = "on";
    const b = document.createElement("button"); b.type = "button";
    const t = document.createElement("b"); t.dir = "auto"; t.textContent = n.title || "بدون عنوان";
    const s = document.createElement("small"); s.dir = "auto";
    s.textContent = (n.body.replace(/\s+/g, " ").slice(0, 50) || "فاضية") + " · " + new Date(n.updated).toLocaleDateString("ar-EG");
    b.append(t, s); b.onclick = () => selectNote(n.id); li.append(b); $("list").append(li);
  });
}
function render() { renderList(); }
const openEditor = () => $("app").classList.add("editing");
const closeEditor = () => $("app").classList.remove("editing");

// ---------- Voice (speech to text) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;

function insertText(text) {
  const ta = $("body"), add = text.trim(); if (!add) return;
  const sep = ta.value && !/\s$/.test(ta.value) ? " " : "";
  ta.value += sep + add; ta.scrollTop = ta.scrollHeight; scheduleSave();
}
function startVoice() {
  if (!SR) return;
  stopAudio();
  rec = new SR(); rec.lang = $("lang").value; rec.continuous = true; rec.interimResults = true;
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) insertText(r[0].transcript); else interim += r[0].transcript;
    }
    $("live").textContent = interim;
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { setHint("المتصفح مش مسموحله بالميكروفون. اسمح بيه من القفل جنب العنوان."); stopVoice(); }
    else if (e.error === "network") { setHint("التعرف على الصوت محتاج إنترنت."); stopVoice(); }
    else if (e.error === "audio-capture") { setHint("مفيش ميكروفون متوصل."); stopVoice(); }
  };
  rec.onend = () => { if (listening) { try { rec.start(); } catch (e) {} } }; // keeps listening
  try { rec.start(); } catch (e) { return; }
  listening = true; setMic(true); setHint("");
}
function stopVoice() {
  listening = false; if (rec) { rec.onend = null; try { rec.stop(); } catch (e) {} }
  setMic(false); $("live").textContent = "";
}
function setMic(on) {
  $("mic").setAttribute("aria-pressed", on); $("micText").textContent = on ? "وقّف التسجيل" : "ابدأ التسجيل";
}
const setHint = (t) => ($("support").textContent = t);


// ---------- Audio clips (saved in IndexedDB) ----------
let db = null, recorder = null, chunks = [], recTimer = null, recStart = 0, recNoteId = null, clipUrls = [];
function openDB() {
  return new Promise((res) => {
    try {
      const r = indexedDB.open("zabdx", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("clips", { keyPath: "id" });
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = () => res();
    } catch (e) { res(); }
  });
}
const store = (mode) => db.transaction("clips", mode).objectStore("clips");
const putClip = (c) => new Promise((res) => { if (!db) return res(false); const r = store("readwrite").put(c); r.onsuccess = () => res(true); r.onerror = () => res(false); });
const delClip = (id) => new Promise((res) => { if (!db) return res(); const r = store("readwrite").delete(id); r.onsuccess = r.onerror = () => res(); });
const getClips = (noteId) => new Promise((res) => {
  if (!db) return res([]);
  const r = store("readonly").getAll();
  r.onsuccess = () => res(r.result.filter((c) => c.noteId === noteId).sort((a, b) => a.created - b.created));
  r.onerror = () => res([]);
});
const fmt = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");

async function startAudio() {
  stopVoice();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream); chunks = []; recNoteId = currentId;
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); clearInterval(recTimer);
      const mime = recorder.mimeType || "audio/webm";
      const ok = await putClip({ id: Date.now().toString(36), noteId: recNoteId, blob: new Blob(chunks, { type: mime }), mime, created: Date.now(), secs: Math.round((Date.now() - recStart) / 1000) });
      setRecUI(false); setHint(ok ? "" : "تعذّر حفظ التسجيل في المتصفح.");
      if (currentId === recNoteId) renderClips();
    };
    recorder.start(); recStart = Date.now(); setRecUI(true); setHint("");
    recTimer = setInterval(() => ($("recText").textContent = "وقّف التسجيل · " + fmt(Math.round((Date.now() - recStart) / 1000))), 500);
  } catch (e) { setHint("مش قادر أفتح الميكروفون. اسمح بيه من القفل جنب العنوان."); }
}
function stopAudio() { if (recorder && recorder.state !== "inactive") recorder.stop(); }
function setRecUI(on) { $("recBtn").setAttribute("aria-pressed", on); if (!on) $("recText").textContent = "سجّل ملف صوتي"; }

async function renderClips() {
  const noteId = currentId, clips = await getClips(noteId);
  if (noteId !== currentId) return;
  clipUrls.forEach((u) => URL.revokeObjectURL(u)); clipUrls = [];
  const ul = $("clips"); ul.innerHTML = "";
  clips.forEach((c, i) => {
    const url = URL.createObjectURL(c.blob); clipUrls.push(url);
    const li = document.createElement("li");
    const au = document.createElement("audio"); au.controls = true; au.src = url;
    const sm = document.createElement("small"); sm.textContent = fmt(c.secs) + " · " + new Date(c.created).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    const dl = document.createElement("a"); dl.className = "ghost"; dl.href = url; dl.textContent = "تحميل";
    dl.download = "zobadx-" + (i + 1) + (c.mime.includes("mp4") ? ".m4a" : c.mime.includes("ogg") ? ".ogg" : ".webm");
    const del = document.createElement("button"); del.type = "button"; del.className = "ghost danger"; del.textContent = "حذف";
    del.onclick = async () => {
      if (!del.classList.contains("sure")) { del.classList.add("sure"); del.textContent = "تأكيد؟"; setTimeout(() => { del.classList.remove("sure"); del.textContent = "حذف"; }, 3000); return; }
      await delClip(c.id); renderClips();
    };
    li.append(au, sm, dl, del); ul.append(li);
  });
}

// ---------- Events ----------
$("newBtn").onclick = newNote;
$("delBtn").onclick = deleteNote;
$("exportBtn").onclick = exportNote;
$("backBtn").onclick = () => { stopVoice(); stopAudio(); closeEditor(); };
$("recBtn").onclick = () => (recorder && recorder.state === "recording" ? stopAudio() : startAudio());
$("search").oninput = renderList;
$("title").oninput = scheduleSave;
$("body").oninput = scheduleSave;
$("mic").onclick = () => (listening ? stopVoice() : startVoice());
$("lang").onchange = () => { if (listening) { stopVoice(); startVoice(); } };
addEventListener("beforeunload", () => { clearTimeout(saveTimer); const n = current(); if (n) { n.title = $("title").value; n.body = $("body").value; persist(); } });

// ---------- Start ----------
load();
if (!window.MediaRecorder || !navigator.mediaDevices) { $("recBtn").disabled = true; setHint("المتصفح ده مش بيدعم تسجيل الصوت."); }
openDB().then(renderClips);
if (!SR) { setHint("المتصفح ده مش بيدعم الكتابة بالصوت. استخدم Chrome أو Edge."); $("mic").disabled = true; }
else if (location.protocol === "file:") setHint("لو الميكروفون بيسأل كل مرة، افتح الملف بـ Live Server بدل الفتح المباشر.");
if (notes.length) { currentId = notes[0].id; render(); show(current()); } else newNote();
closeEditor();
