// VIRALCUT AI — mobile app logic
// Real processing happens on the backend (server.js) via the Klap API.
// This frontend never fakes results: without a configured backend it says so.
const $ = (id) => document.getElementById(id);
const API_BASE = (window.VIRALCUT_CONFIG && window.VIRALCUT_CONFIG.API_BASE || "").replace(/\/$/, "");

const state = {
  clipCount: 5,
  duration: 30,
  ratio: "9:16",
  subtitleStyle: "bold",
  editorStyle: "bold",
  subtitles: true,
  faceTracking: true,
  video: null, // { url, title, thumbnail, source }
  engine: "checking", // checking | ready | unconfigured | offline
  polling: null,
  currentJob: null,
  editingClip: null,
};

const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};
let projects = store.get("viralcut-projects", []);
let clips = store.get("viralcut-clips", []);
let credits = store.get("viralcut-credits", 50);

// ---------- helpers ----------
let toastTimer;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3400);
}
function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function saveAll() {
  store.set("viralcut-projects", projects);
  store.set("viralcut-clips", clips);
  store.set("viralcut-credits", credits);
  renderStats();
}
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function countUp(el, to, prefix = "") {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (REDUCED_MOTION || from === to) { el.textContent = prefix + to; return; }
  const start = performance.now(), dur = 750;
  const tick = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = prefix + Math.round(from + (to - from) * eased);
    if (p < 1 && Number(el.dataset.v) === to) requestAnimationFrame(tick);
    else el.textContent = prefix + to;
  };
  requestAnimationFrame(tick);
}
function renderStats() {
  countUp($("creditsBadge"), credits, "⚡ ");
  countUp($("profileCredits"), credits);
  countUp($("profileProjects"), projects.length);
  countUp($("profileClips"), clips.length);
}

// ---------- navigation ----------
function showScreen(name) {
  document.querySelectorAll(".screen").forEach((s) =>
    s.classList.toggle("active", s.id === `screen-${name}`));
  document.querySelectorAll(".bottom-nav button").forEach((b) =>
    b.classList.toggle("active", b.dataset.nav === name));
  document.querySelector(".screens").scrollTop = 0;
}
document.querySelectorAll("[data-nav]").forEach((el) =>
  el.addEventListener("click", (e) => { e.preventDefault(); showScreen(el.dataset.nav); }));

// ---------- option chips & toggles ----------
document.querySelectorAll("[data-group]").forEach((group) => {
  group.querySelectorAll("button").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.classList.contains("selected") ? "true" : "false");
    btn.addEventListener("click", () => {
      group.querySelectorAll("button").forEach((b) => {
        b.classList.remove("selected"); b.setAttribute("aria-pressed", "false");
      });
      btn.classList.add("selected"); btn.setAttribute("aria-pressed", "true");
      const key = group.dataset.group;
      const value = btn.dataset.value;
      state[key] = ["clipCount", "duration"].includes(key) ? Number(value) : value;
      if (key === "editorStyle") updateEditorPreview();
    });
  });
});
function wireToggle(id, key) {
  $(id).addEventListener("click", () => {
    state[key] = !state[key];
    $(id).classList.toggle("on", state[key]);
    $(id).setAttribute("aria-checked", state[key] ? "true" : "false");
  });
}
wireToggle("subtitleToggle", "subtitles");
wireToggle("faceToggle", "faceTracking");

// ---------- URL validation & metadata ----------
function parseVideoUrl(raw) {
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    let id = url.searchParams.get("v");
    if (!id && host === "youtu.be") id = url.pathname.slice(1);
    if (!id) {
      const match = url.pathname.match(/\/(shorts|live|embed)\/([\w-]{6,})/);
      if (match) id = match[2];
    }
    if (!id) return null;
    return { source: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (/\.(mp4|mov|webm|m4v)(\?.*)?$/i.test(url.pathname)) {
    return { source: "direct", url: url.href };
  }
  if (["twitch.tv", "vimeo.com", "drive.google.com", "loom.com"].some((h) => host.endsWith(h))) {
    return { source: host, url: url.href };
  }
  return null;
}

let metadataTimer;
$("videoUrl").addEventListener("input", () => {
  clearTimeout(metadataTimer);
  metadataTimer = setTimeout(loadMetadata, 450);
});
$("pasteBtn").addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) { $("videoUrl").value = text.trim(); loadMetadata(); }
    else toast("Clipboard is empty");
  } catch { toast("Paste permission denied — long-press the box to paste"); }
});

async function loadMetadata() {
  const raw = $("videoUrl").value;
  const hint = $("urlHint");
  if (!raw.trim()) {
    state.video = null;
    $("videoPreview").hidden = true;
    hint.className = "hint";
    hint.textContent = "YouTube, Twitch, Vimeo, Drive or a direct MP4 link you have rights to use.";
    return;
  }
  const parsed = parseVideoUrl(raw);
  if (!parsed) {
    state.video = null;
    $("videoPreview").hidden = true;
    hint.className = "hint error";
    hint.textContent = "That link doesn't look like a supported video URL.";
    return;
  }
  hint.className = "hint";
  hint.textContent = "Fetching video details…";
  let title = "Video ready to analyze";
  let thumbnail = "";
  if (parsed.source === "youtube") {
    thumbnail = `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.url)}&format=json`);
      if (res.ok) {
        const data = await res.json();
        title = data.title || title;
        thumbnail = data.thumbnail_url || thumbnail;
      }
    } catch { /* thumbnail fallback already set */ }
  }
  state.video = { ...parsed, title, thumbnail };
  $("videoThumb").src = thumbnail || "";
  $("videoThumb").style.display = thumbnail ? "" : "none";
  $("videoTitle").textContent = title;
  $("videoMeta").textContent = `${parsed.source} · ready to analyze`;
  $("videoPreview").hidden = false;
  hint.className = "hint ok";
  hint.textContent = "Video found. Pick your settings and generate clips.";
}

// ---------- engine status ----------
async function checkEngine() {
  const statusEl = $("apiStatus");
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    if (!res.ok) throw new Error("bad status");
    const data = await res.json();
    if (data.klapConfigured) {
      state.engine = "ready";
      statusEl.className = "api-status ok";
      statusEl.textContent = "🟢 AI engine connected — real clipping is live.";
      $("profileEngine").textContent = "Connected";
    } else {
      state.engine = "unconfigured";
      statusEl.className = "api-status warn";
      statusEl.textContent = "🟡 Backend found, but KLAP_API_KEY is not set yet. Add it on the server to enable real clipping.";
      $("profileEngine").textContent = "Key missing";
    }
  } catch {
    state.engine = "offline";
    statusEl.className = "api-status warn";
    statusEl.textContent = "🟡 AI backend not connected yet. Deploy server.js and set its URL in config.js (see README).";
    $("profileEngine").textContent = "Not connected";
  }
}

// ---------- processing ----------
const STAGE_LABELS = [
  "Fetching video metadata",
  "Extracting authorized source",
  "Generating transcript",
  "Analyzing interesting moments",
  "Ranking potential clips",
  "Creating video segments",
  "Applying AI editing & captions",
  "Rendering final clips",
];
function renderStages(activeIndex, failed = false) {
  $("stages").innerHTML = STAGE_LABELS.map((label, i) => {
    const cls = failed && i === activeIndex ? "failed"
      : i < activeIndex ? "done" : i === activeIndex ? "active" : "";
    const dot = i < activeIndex ? "✓" : failed && i === activeIndex ? "!" : "";
    return `<li class="${cls}"><span class="dot">${dot}</span>${label}</li>`;
  }).join("");
}
// Map real backend status to a stage index (honest, coarse — the engine
// reports queued/processing/ready, not per-stage percentages).
function stageForStatus(status) {
  if (status === "queued") return 1;
  if (status === "processing") return 4;
  if (status === "ready") return STAGE_LABELS.length;
  return 0;
}

$("generateBtn").addEventListener("click", async () => {
  if (!state.video) { toast("Paste a valid video URL first"); $("videoUrl").focus(); return; }
  if (!$("rightsCheck").checked) { toast("Confirm you own or can reuse this video"); return; }
  if (credits < state.clipCount) { toast("Not enough credits for that many clips"); return; }
  if (state.engine !== "ready") {
    toast("AI engine is not connected yet — see the setup note below");
    checkEngine();
    return;
  }
  const btn = $("generateBtn");
  btn.disabled = true;
  btn.textContent = "STARTING…";
  try {
    const res = await fetch(`${API_BASE}/api/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        videoUrl: state.video.url,
        clipCount: state.clipCount,
        duration: state.duration,
        ratio: state.ratio,
        language: $("language").value,
        subtitleStyle: state.subtitleStyle,
        subtitles: state.subtitles,
        faceTracking: state.faceTracking,
        rightsConfirmed: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not start processing");
    const project = {
      id: data.taskId,
      folderId: data.folderId || null,
      title: state.video.title,
      thumbnail: state.video.thumbnail,
      url: state.video.url,
      status: data.status || "queued",
      createdAt: new Date().toISOString(),
      settings: { clipCount: state.clipCount, duration: state.duration, ratio: state.ratio },
    };
    projects.unshift(project);
    credits -= state.clipCount;
    saveAll();
    renderProjects();
    startPolling(project);
  } catch (err) {
    toast(err.message || "Something went wrong");
  } finally {
    btn.disabled = false;
    btn.textContent = "GENERATE AI CLIPS ✨";
  }
});

function startPolling(project) {
  state.currentJob = project;
  showScreen("processing");
  renderStages(stageForStatus(project.status));
  clearInterval(state.polling);
  state.polling = setInterval(() => pollJob(project), 6000);
  pollJob(project);
}
async function pollJob(project) {
  try {
    const res = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(project.id)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Status check failed");
    project.status = data.status;
    if (data.folderId) project.folderId = data.folderId;
    renderStages(stageForStatus(data.status), data.status === "error");
    renderProjects();
    saveAll();
    if (data.status === "ready") {
      clearInterval(state.polling);
      await loadClips(project);
    } else if (data.status === "error") {
      clearInterval(state.polling);
      $("processingNote").textContent = data.error || "Processing failed. Your credits were not the issue — try another video.";
      toast("Processing failed");
    }
  } catch (err) {
    $("processingNote").textContent = `Connection hiccup (${err.message}). Still checking…`;
  }
}
$("cancelBtn").addEventListener("click", () => {
  clearInterval(state.polling);
  toast("Stopped watching this job — it stays in Projects");
  showScreen("projects");
});

async function loadClips(project) {
  try {
    const res = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(project.id)}/clips`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not load clips");
    const fresh = (data.clips || []).map((clip) => ({
      ...clip,
      jobId: project.id,
      folderId: project.folderId,
      thumbnail: clip.thumbnail || project.thumbnail,
      hook: clip.hook || "",
      captionStyle: state.subtitleStyle,
    }));
    clips = [...fresh, ...clips.filter((c) => c.jobId !== project.id)];
    saveAll();
    renderClips();
    showScreen("clips");
    toast(`${fresh.length} clips ready 🎉`);
  } catch (err) {
    toast(err.message);
    showScreen("projects");
  }
}

// ---------- clips ----------
function renderClips() {
  const list = $("clipList");
  $("clipsEmpty").style.display = clips.length ? "none" : "";
  $("downloadAllBtn").hidden = !clips.length;
  $("clipsSubtitle").textContent = clips.length
    ? `${clips.length} clip${clips.length === 1 ? "" : "s"} ranked by viral score.`
    : "Generated clips will appear here.";
  list.innerHTML = clips.map((clip, i) => `
    <article class="clip-card" style="animation-delay:${Math.min(i,8)*0.09}s">
      <div class="clip-media">
        ${clip.srcUrl
          ? `<video src="${escapeHtml(clip.srcUrl)}" poster="${escapeHtml(clip.thumbnail || "")}" controls playsinline preload="metadata"></video>`
          : `<img src="${escapeHtml(clip.thumbnail || "")}" alt="Clip preview" loading="lazy" />`}
        <span class="viral-score">🔥 Viral score <b>${clip.viralScore ?? "—"}</b></span>
      </div>
      <div class="clip-body">
        <h3>${escapeHtml(clip.title || `Clip ${i + 1}`)}</h3>
        <p class="clip-meta">${clip.duration ? `${clip.duration}s · ` : ""}${escapeHtml(clip.timestamps || "AI-selected moment")}</p>
        ${clip.description ? `<p class="clip-desc">${escapeHtml(clip.description)}</p>` : ""}
        ${Number.isFinite(Number(clip.viralScore)) && clip.viralScore != null
          ? `<div class="score-bar" role="img" aria-label="Viral score ${Number(clip.viralScore)} out of 100"><i style="--w:${Math.min(100, Math.max(0, Number(clip.viralScore)))}%"></i></div>` : ""}
        <div class="clip-actions">
          <button class="btn primary" data-action="download" data-index="${i}">⬇ Download</button>
          <button class="btn ghost" data-action="edit" data-index="${i}">✂️ Edit</button>
          <button class="btn ghost" data-action="share" data-index="${i}">Share</button>
        </div>
      </div>
    </article>`).join("");
  list.querySelectorAll("[data-action]").forEach((btn) =>
    btn.addEventListener("click", () => clipAction(btn.dataset.action, Number(btn.dataset.index), btn)));
}

async function exportClip(clip) {
  if (clip.srcUrl) return clip.srcUrl;
  const res = await fetch(`${API_BASE}/api/clips/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderId: clip.folderId, clipId: clip.id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Export failed");
  // Poll the export until the MP4 is ready.
  for (let attempt = 0; attempt < 40; attempt++) {
    const statusRes = await fetch(
      `${API_BASE}/api/clips/export/${encodeURIComponent(data.exportId)}` +
      `?folderId=${encodeURIComponent(clip.folderId)}&clipId=${encodeURIComponent(clip.id)}`);
    const statusData = await statusRes.json().catch(() => ({}));
    if (statusData.status === "ready" && statusData.srcUrl) {
      clip.srcUrl = statusData.srcUrl;
      saveAll();
      return clip.srcUrl;
    }
    if (statusData.status === "error") throw new Error("Export rendering failed");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error("Export is taking long — check Clips again in a minute");
}

async function clipAction(action, index, btn) {
  const clip = clips[index];
  if (!clip) return;
  if (action === "edit") { openEditor(clip); return; }
  if (action === "share") {
    const shareData = { title: clip.title || "VIRALCUT AI clip", url: clip.srcUrl || location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else { await navigator.clipboard.writeText(shareData.url); toast("Link copied"); }
    } catch { /* user cancelled */ }
    return;
  }
  if (action === "download") {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Rendering…";
    try {
      const url = await exportClip(clip);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(clip.title || "viralcut-clip").replace(/[^\w-]+/g, "-")}.mp4`;
      a.target = "_blank";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      renderClips();
      toast("Download started ⬇");
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = original;
    }
  }
}
$("downloadAllBtn").addEventListener("click", async () => {
  toast("Preparing all clips — downloads will start one by one");
  for (const clip of clips) {
    try {
      const url = await exportClip(clip);
      window.open(url, "_blank", "noopener");
    } catch (err) { toast(err.message); break; }
  }
  renderClips();
});

// ---------- editor sheet ----------
function openEditor(clip) {
  state.editingClip = clip;
  $("editorThumb").src = clip.thumbnail || "";
  $("hookText").value = clip.hook || clip.title || "";
  state.editorStyle = clip.captionStyle || "bold";
  document.querySelectorAll('[data-group="editorStyle"] button').forEach((b) =>
    b.classList.toggle("selected", b.dataset.value === state.editorStyle));
  updateEditorPreview();
  $("sheetBackdrop").hidden = false;
  $("editorSheet").hidden = false;
}
function closeEditor() {
  $("sheetBackdrop").hidden = true;
  $("editorSheet").hidden = true;
  state.editingClip = null;
}
function updateEditorPreview() {
  $("editorHookPreview").textContent = $("hookText").value || "Your hook text";
  const caption = $("editorCaptionPreview");
  caption.className = `editor-caption ${state.editorStyle === "bold" ? "" : state.editorStyle}`;
  caption.textContent = "Animated captions appear here";
}
$("hookText").addEventListener("input", updateEditorPreview);
$("editorCloseBtn").addEventListener("click", closeEditor);
$("sheetBackdrop").addEventListener("click", closeEditor);
$("editorSaveBtn").addEventListener("click", () => {
  if (state.editingClip) {
    state.editingClip.hook = $("hookText").value.trim();
    state.editingClip.captionStyle = state.editorStyle;
    saveAll();
    toast("Clip changes saved ✂️");
  }
  closeEditor();
});

// ---------- projects ----------
function renderProjects() {
  const list = $("projectList");
  $("projectsEmpty").style.display = projects.length ? "none" : "";
  list.innerHTML = projects.map((project, i) => `
    <button class="project-card" type="button" data-index="${i}" style="animation-delay:${Math.min(i,8)*0.08}s">
      ${project.thumbnail ? `<img src="${escapeHtml(project.thumbnail)}" alt="" loading="lazy" />` : ""}
      <span>
        <strong>${escapeHtml(project.title || "Untitled video")}</strong>
        <small>${new Date(project.createdAt).toLocaleString()} · ${project.settings?.clipCount ?? ""} clips</small>
      </span>
      <span class="status-pill ${escapeHtml(project.status)}">${escapeHtml(project.status)}</span>
    </button>`).join("");
  list.querySelectorAll(".project-card").forEach((card) =>
    card.addEventListener("click", () => {
      const project = projects[Number(card.dataset.index)];
      if (project.status === "ready") loadClips(project);
      else if (project.status === "error") toast("This job failed — generate again from Home");
      else startPolling(project);
    }));
}

// ---------- init ----------
renderStats();
renderProjects();
renderClips();
checkEngine();
