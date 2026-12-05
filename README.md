# Rustystick AI-Assisted RAD Framework — Executive Video Workspace (Option B)

**Format:** Hybrid Motion Graphics + Real Live UI Screen Captures *(No UI mockups)*  
**Workflow:** Audio-First — AI voiceovers determine exact scene durations and total runtime.

## Folder Structure
- `script/voiceover_scenes.json` & `script/voiceover_script.md` — Locked 7-scene AI TTS script & pronunciation guide.
- `scripts/generate-vo.mjs` — Zero-dependency Node.js batch TTS generator (`--provider=openai` or `--provider=elevenlabs`).
- `scripts/derive-timing.mjs` — Reads actual `.mp3`/`.wav` durations from `audio/` and generates `timing_manifest.json`, `output/captions.srt`, `output/captions_cutdown.srt`, and `output/shot_list_timing.md`.
- `audio/` — Place or generate `vo_01.mp3`..`vo_07.mp3` here.
- `footage/` — Drop your 4 real dummy-data screen captures here (`clip_01_spreadsheet.mp4`..`clip_04_sales_portal.mp4`).
- `motion-cards/index.html` — PDF-branded 1920x1080 motion stage synced to `timing_manifest.json` and `footage/`.

## Quick Start
1. **Generate AI Voiceovers** *(or paste `script/voiceover_script.md` into your preferred TTS UI and save `audio/vo_01.mp3`..`vo_07.mp3`)*:
   ```powershell
   $env:OPENAI_API_KEY="sk-..."
   node scripts/generate-vo.mjs --provider=openai --voice=onyx
   # OR for ElevenLabs:
   $env:ELEVENLABS_API_KEY="..."
   node scripts/generate-vo.mjs --provider=elevenlabs
   ```
2. **Derive Exact Timing & Subtitles** *(runs automatically after `generate-vo.mjs`, or run manually if you added `.mp3`/`.wav` files yourself)*:
   ```powershell
   node scripts/derive-timing.mjs
   ```
3. **Preview & Record/Composite Motion Stage**:
   ```powershell
   npx --yes serve .
   # Open http://localhost:3000/motion-cards/
   ```
