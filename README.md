# VIRALCUT AI ✂️

**Long Videos In. Viral Clips Out.**

A mobile-first AI video clipping platform. Paste a long video link, the AI
finds the most engaging moments, edits them into vertical clips with animated
captions and a viral score, and you download the finished MP4s.

## What's built (Phase 1 — working now)

- 📱 Strictly mobile-first UI (320–480px), bottom navigation, dark premium
  theme (`#09090B`, electric purple + neon blue), desktop shows a phone preview
- 🔗 Video URL input with paste button, validation, and real YouTube
  thumbnail + title via YouTube oEmbed metadata
- ⚙️ Options: clip count (3/5/10), duration (15–90s), aspect ratio,
  caption language, 4 subtitle styles, subtitle & face-tracking toggles
- 🤖 **Real AI processing** through the Klap API (transcript analysis,
  viral-moment ranking, 9:16 reframing, animated captions, viral score)
- ⏳ Processing screen driven by real job status — no fake percentages
- 🎬 Clip results with viral score, preview, MP4 export/download, share
- ✂️ Mobile editor sheet (hook text + caption style)
- 📁 Projects & credits saved on device; backend keeps API keys server-side

## Enable real clipping (required)

The frontend alone cannot clip videos — the backend holds the API key.

1. Create a Klap account and API key at https://klap.app/rest-api
   (adding a card unlocks $5 free API credits).
2. Deploy this repo to Render / Railway / a VPS:
   - Start command: `npm start`
   - Environment variable: `KLAP_API_KEY=your_key_here`
3. If the frontend is hosted separately (e.g. GitHub Pages), put the backend
   URL in `config.js` as `API_BASE`. If `server.js` serves the frontend,
   leave it empty.

> ⚠️ Never put `KLAP_API_KEY` in frontend code or commit it to GitHub.

### Klap API cost (pay-per-use)

$0.44 per input video + $0.32 per generated short + $0.48 per export.
Example: 1 video → 10 exported clips ≈ $8.44.

## Run locally

```bash
KLAP_API_KEY=your_key node server.js
# open http://localhost:3000
```

Without a key the UI still loads and clearly reports that the engine is not
configured — it never pretends a video was processed.

## Architecture

```
Mobile frontend (index.html / style.css / app.js)
        │  JSON over HTTPS
        ▼
Backend (server.js, zero-dependency Node)
        │  Bearer KLAP_API_KEY (server-side only)
        ▼
Klap API v2 — POST /tasks/video-to-shorts
              GET  /tasks/{id}            (poll status)
              GET  /projects/{folder_id}  (list clips + viral scores)
              POST /projects/{folder_id}/{clip_id}/exports  (render MP4)
```

API routes exposed by the backend:

| Route | Purpose |
|---|---|
| `GET /api/health` | Engine configuration status |
| `POST /api/jobs` | Start a clipping job (rights confirmation required) |
| `GET /api/jobs/:id` | Real job status |
| `GET /api/jobs/:id/clips` | Generated clips ranked by viral score |
| `POST /api/clips/export` | Start MP4 export for one clip |
| `GET /api/clips/export/:id` | Export status + download URL |

## Copyright & platform rules

- Only clip videos you own or have permission to reuse — the app requires
  explicit confirmation before every job.
- No unauthorized YouTube downloading or restriction bypassing: metadata
  comes from YouTube's permitted oEmbed endpoint, and processing is done by
  the Klap API on sources it supports.

## Phase 2 (next)

- Supabase Auth + database (`schema.sql` included: profiles, projects,
  videos, clips, processing_jobs, subscriptions, credit_transactions,
  user_settings, with Row Level Security)
- Razorpay payments + server-side credit deduction
- Secure admin panel (server-side role check): users, jobs, credits, errors
- Own FFmpeg/Whisper pipeline when volume makes it cheaper than the API

Made by Siddhesh.
