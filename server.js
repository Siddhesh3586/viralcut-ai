// VIRALCUT AI backend — zero-dependency Node.js server.
//
// What it does:
//  - Serves the mobile frontend (index.html, style.css, app.js, config.js)
//  - Proxies clipping jobs to the Klap API (https://api.klap.app/v2)
//  - Keeps KLAP_API_KEY server-side only. NEVER expose it to the frontend.
//
// Run:  KLAP_API_KEY=your_key node server.js
// Deploy: Render / Railway / any VPS. Set KLAP_API_KEY in the host's env vars.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const KLAP_API_KEY = process.env.KLAP_API_KEY || "";
const KLAP_BASE = "https://api.klap.app/v2";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};
const STATIC_FILES = new Set(["index.html", "style.css", "app.js", "config.js"]);

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

async function klap(method, apiPath, body) {
  const res = await fetch(`${KLAP_BASE}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${KLAP_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data.message || data.error || `Klap API error (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

function requireKey(res) {
  if (KLAP_API_KEY) return true;
  sendJson(res, 503, {
    error: "AI engine not configured: set KLAP_API_KEY on the server.",
  });
  return false;
}

// Klap statuses vary by object; normalize to queued | processing | ready | error.
function normalizeStatus(status) {
  const s = String(status || "").toLowerCase();
  if (["ready", "success", "succeeded", "completed", "done"].includes(s)) return "ready";
  if (["error", "failed", "failure"].includes(s)) return "error";
  if (["queued", "pending", "created"].includes(s)) return "queued";
  return "processing";
}

function isSupportedVideoUrl(raw) {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    const host = url.hostname.replace(/^www\.|^m\./, "");
    if (["youtube.com", "youtu.be", "twitch.tv", "vimeo.com",
         "drive.google.com", "loom.com"].some((h) => host.endsWith(h))) return true;
    return /\.(mp4|mov|webm|m4v)(\?.*)?$/i.test(url.pathname);
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  try {
    // ---- API ----
    if (pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "viralcut-ai",
        klapConfigured: Boolean(KLAP_API_KEY),
      });
    }

    if (pathname === "/api/jobs" && req.method === "POST") {
      if (!requireKey(res)) return;
      const body = await readBody(req);
      if (!body.rightsConfirmed) {
        return sendJson(res, 400, {
          error: "Please confirm you own this video or have permission to clip it.",
        });
      }
      if (!isSupportedVideoUrl(body.videoUrl || "")) {
        return sendJson(res, 400, { error: "Unsupported or invalid video URL." });
      }
      const clipCount = Math.min(Math.max(Number(body.clipCount) || 5, 1), 10);
      const duration = Math.min(Math.max(Number(body.duration) || 30, 5), 180);
      const task = await klap("POST", "/tasks/video-to-shorts", {
        source_video_url: body.videoUrl,
        max_clip_count: clipCount,
        max_duration: duration,
        ...(body.language && body.language !== "auto" && body.language !== "hinglish"
          ? { language: body.language }
          : {}),
      });
      return sendJson(res, 201, {
        taskId: task.id,
        folderId: task.output_id || null,
        status: normalizeStatus(task.status),
      });
    }

    const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (jobMatch && req.method === "GET") {
      if (!requireKey(res)) return;
      const task = await klap("GET", `/tasks/${encodeURIComponent(jobMatch[1])}`);
      return sendJson(res, 200, {
        taskId: task.id,
        folderId: task.output_id || null,
        status: normalizeStatus(task.status),
        error: task.error_code || null,
      });
    }

    const clipsMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/clips$/);
    if (clipsMatch && req.method === "GET") {
      if (!requireKey(res)) return;
      const task = await klap("GET", `/tasks/${encodeURIComponent(clipsMatch[1])}`);
      if (normalizeStatus(task.status) !== "ready") {
        return sendJson(res, 409, { error: "Clips are not ready yet.", status: normalizeStatus(task.status) });
      }
      const folderId = task.output_id;
      const projects = await klap("GET", `/projects/${encodeURIComponent(folderId)}`);
      const list = Array.isArray(projects) ? projects : projects.projects || projects.data || [];
      const clips = list.map((project) => ({
        id: project.id,
        folderId,
        title: project.name || project.title || "AI clip",
        viralScore: project.virality_score ?? project.viral_score ?? null,
        duration: project.duration ?? null,
        description: project.description || "",
        thumbnail: project.thumbnail_url || project.thumbnail || "",
        srcUrl: project.src_url || null,
      })).sort((a, b) => (b.viralScore ?? 0) - (a.viralScore ?? 0));
      return sendJson(res, 200, { folderId, clips });
    }

    if (pathname === "/api/clips/export" && req.method === "POST") {
      if (!requireKey(res)) return;
      const body = await readBody(req);
      if (!body.folderId || !body.clipId) {
        return sendJson(res, 400, { error: "folderId and clipId are required." });
      }
      const exp = await klap(
        "POST",
        `/projects/${encodeURIComponent(body.folderId)}/${encodeURIComponent(body.clipId)}/exports`,
        {});
      return sendJson(res, 201, {
        exportId: exp.id,
        status: normalizeStatus(exp.status),
        srcUrl: exp.src_url || null,
      });
    }

    const exportMatch = pathname.match(/^\/api\/clips\/export\/([^/]+)$/);
    if (exportMatch && req.method === "GET") {
      if (!requireKey(res)) return;
      const folderId = url.searchParams.get("folderId");
      const clipId = url.searchParams.get("clipId");
      if (!folderId || !clipId) {
        return sendJson(res, 400, { error: "folderId and clipId query params are required." });
      }
      const exp = await klap(
        "GET",
        `/projects/${encodeURIComponent(folderId)}/${encodeURIComponent(clipId)}` +
        `/exports/${encodeURIComponent(exportMatch[1])}`);
      return sendJson(res, 200, {
        exportId: exp.id,
        status: normalizeStatus(exp.status),
        srcUrl: exp.src_url || null,
      });
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "Unknown API route." });
    }

    // ---- Static frontend ----
    const fileName = pathname === "/" ? "index.html" : pathname.slice(1);
    if (STATIC_FILES.has(fileName)) {
      const filePath = path.join(__dirname, fileName);
      const content = await fs.promises.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(fileName)] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      return res.end(content);
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  } catch (err) {
    console.error(err);
    sendJson(res, err.status && err.status < 500 ? err.status : 502, {
      error: err.message || "Server error",
    });
  }
});

server.listen(PORT, () => {
  console.log(`VIRALCUT AI running on http://localhost:${PORT}`);
  console.log(KLAP_API_KEY
    ? "Klap API key detected — real clipping enabled."
    : "KLAP_API_KEY not set — frontend works, clipping disabled until configured.");
});
