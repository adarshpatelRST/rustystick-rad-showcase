import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SCENES_PATH = path.join(ROOT, "script", "voiceover_scenes.json");
const AUDIO_DIR = path.join(ROOT, "audio");
const OUTPUT_DIR = path.join(ROOT, "output");
const MANIFEST_PATH = path.join(ROOT, "timing_manifest.json");

// MPEG audio lookup tables for accurate frame-by-frame MP3 duration parsing
const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLE_RATES = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000],  // MPEG 2.5
};

function getWavDurationSec(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Invalid WAV header");
  }
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === "fmt " && offset + 20 <= buf.length) {
      byteRate = buf.readUInt32LE(offset + 16);
    } else if (chunkId === "data") {
      dataSize = chunkSize;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (!byteRate || !dataSize) throw new Error("Missing fmt or data chunk in WAV");
  return dataSize / byteRate;
}

function getMp3DurationSec(buf) {
  let offset = 0;
  // Skip ID3v2 tag if present
  if (buf.length >= 10 && buf.toString("ascii", 0, 3) === "ID3") {
    const size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    offset = 10 + size;
  }

  let totalSec = 0;
  let frames = 0;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff || (buf[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }
    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    const versionBits = (b1 >> 3) & 0x03;
    const layerBits = (b1 >> 1) & 0x03;
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const sampleRateIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;

    if (versionBits === 1 || layerBits !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
      offset += 1;
      continue;
    }

    const sampleRate = SAMPLE_RATES[versionBits][sampleRateIdx];
    const isV1 = versionBits === 3;
    const bitrate = (isV1 ? BITRATES_V1_L3[bitrateIdx] : BITRATES_V2_L3[bitrateIdx]) * 1000;
    const samplesPerFrame = isV1 ? 1152 : 576;
    const frameSize = Math.floor(((isV1 ? 144 : 72) * bitrate) / sampleRate) + padding;

    if (frameSize < 4 || offset + frameSize > buf.length) break;

    totalSec += samplesPerFrame / sampleRate;
    frames += 1;
    offset += frameSize;
  }

  if (frames === 0) throw new Error("No valid MPEG Layer-III frames found in MP3");
  return totalSec;
}

function getAudioDurationSec(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".wav") return getWavDurationSec(buf);
  if (ext === ".mp3") return getMp3DurationSec(buf);
  throw new Error(`Unsupported audio extension: ${ext}`);
}

function findAudioFile(sceneId) {
  for (const ext of [".mp3", ".wav"]) {
    const candidate = path.join(AUDIO_DIR, `vo_${sceneId}${ext}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function formatSrtTime(sec) {
  const msTotal = Math.round(sec * 1000);
  const hours = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function splitCaptionChunks(text, maxWords = 11) {
  const words = text.trim().split(/\s+/);
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  return chunks;
}

function buildSrt(scenes) {
  let idx = 1;
  const blocks = [];
  for (const s of scenes) {
    const chunks = splitCaptionChunks(s.text, 11);
    const totalWords = chunks.reduce((acc, c) => acc + c.split(/\s+/).length, 0);
    let cursor = s.startSec;
    for (const chunk of chunks) {
      const share = (chunk.split(/\s+/).length / totalWords) * s.audioDurationSec;
      const start = cursor;
      const end = Math.min(s.startSec + s.audioDurationSec, cursor + share);
      blocks.push(`${idx}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunk}\n`);
      cursor = end;
      idx += 1;
    }
  }
  return blocks.join("\n");
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function deriveTiming() {
  const data = JSON.parse(fs.readFileSync(SCENES_PATH, "utf8"));
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let cursor = 0;
  let allAudioFound = true;
  const manifestScenes = [];

  for (const scene of data.scenes) {
    const audioFile = findAudioFile(scene.id);
    const wordCount = scene.text.trim().split(/\s+/).length;
    let audioDurationSec;
    let source;

    if (audioFile) {
      audioDurationSec = round2(getAudioDurationSec(audioFile));
      source = "measured_audio";
    } else {
      allAudioFound = false;
      // ~140 words per minute estimate until real AI VO clips are placed in audio/
      audioDurationSec = round2(wordCount / (140 / 60));
      source = "estimated_140wpm";
    }

    const sceneDurationSec = round2(audioDurationSec + scene.bufferSec);
    const startSec = round2(cursor);
    const endSec = round2(cursor + sceneDurationSec);
    cursor = endSec;

    manifestScenes.push({
      id: scene.id,
      slug: scene.slug,
      title: scene.title,
      audience: scene.audience,
      visualType: scene.visualType,
      requiredCapture: scene.requiredCapture,
      cutdownIncluded: scene.cutdownIncluded,
      audioFile: audioFile ? path.relative(ROOT, audioFile).replace(/\\/g, "/") : null,
      timingSource: source,
      wordCount,
      audioDurationSec,
      bufferSec: scene.bufferSec,
      sceneDurationSec,
      startSec,
      endSec,
      text: scene.text,
      visualNotes: scene.visualNotes,
    });
  }

  // Derive 30s outbound cutdown timeline from cutdownIncluded scenes
  let cutCursor = 0;
  const cutdownScenes = manifestScenes
    .filter((s) => s.cutdownIncluded)
    .map((s) => {
      const startSec = round2(cutCursor);
      const endSec = round2(cutCursor + s.sceneDurationSec);
      cutCursor = endSec;
      return { ...s, startSec, endSec };
    });

  const manifest = {
    project: data.project,
    status: allAudioFound ? "LOCKED_FROM_AI_AUDIO" : "ESTIMATED_PENDING_AI_AUDIO",
    generatedAt: new Date().toISOString(),
    totalDurationSec: round2(cursor),
    cutdownDurationSec: round2(cutCursor),
    brandColors: data.brandColors,
    scenes: manifestScenes,
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(OUTPUT_DIR, "captions.srt"), buildSrt(manifestScenes));
  fs.writeFileSync(path.join(OUTPUT_DIR, "captions_cutdown.srt"), buildSrt(cutdownScenes));

  const shotListLines = [
    `# Audio-Derived Shot List & Edit Timing`,
    ``,
    `- **Timing Status:** \`${manifest.status}\``,
    `- **Flagship Total Runtime:** **${manifest.totalDurationSec}s**`,
    `- **Outbound Cutdown Runtime:** **${manifest.cutdownDurationSec}s** *(Scenes 01, 05, 06, 07)*`,
    ``,
    `| Scene | Start -> End | VO Audio | Buffer | Scene Length | Visual Type / Required Real Capture |`,
    `| :--- | :--- | :--- | :--- | :--- | :--- |`,
    ...manifestScenes.map(
      (s) =>
        `| **${s.id} (${s.slug})** | \`${s.startSec.toFixed(2)}s -> ${s.endSec.toFixed(2)}s\` | ${s.audioDurationSec.toFixed(2)}s | +${s.bufferSec.toFixed(2)}s | **${s.sceneDurationSec.toFixed(2)}s** | ${s.requiredCapture || "Motion Graphic Cards Only"} |`
    ),
    ``,
    `## Real Screen Capture Trim Targets (No Mockups)`,
    `- **Scene 01 (\`footage/clip_01_spreadsheet.mp4\`):** Trim **~${Math.min(5, Math.max(3, Math.round(manifestScenes[0].audioDurationSec * 0.45)))}s** of complex Excel spreadsheet scrolling before cutting to the Deep Forest hero KPI card.`,
    `- **Scene 03 (\`footage/clip_02_live_ui.mp4\`):** Trim **~${Math.round(manifestScenes[2].audioDurationSec * 0.35)}s–${Math.round(manifestScenes[2].audioDurationSec * 0.45)}s** of working live UI walkthrough (dummy data) aligned to the *"Days five to seven: you see and approve a working live UI"* VO beat.`,
    `- **Scene 05 (\`footage/clip_03_vendor_portal.mp4\` & \`footage/clip_04_sales_portal.mp4\`):** Allocate **~${(manifestScenes[4].sceneDurationSec / 2).toFixed(1)}s each** across the Vendor Onboarding Portal and Sales Management Portal captures.`,
  ];

  fs.writeFileSync(path.join(OUTPUT_DIR, "shot_list_timing.md"), shotListLines.join("\n"));

  console.log(`Status: ${manifest.status}`);
  console.log(`Flagship runtime: ${manifest.totalDurationSec}s | Cutdown runtime: ${manifest.cutdownDurationSec}s`);
  console.log(`Wrote: timing_manifest.json, output/captions.srt, output/captions_cutdown.srt, output/shot_list_timing.md`);
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  deriveTiming();
}
