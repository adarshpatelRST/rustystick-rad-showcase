import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import ffmpegPath from "ffmpeg-static";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "timing_manifest.json");
const OUTPUT_DIR = path.join(ROOT, "output");
const TMP_DIR = path.join(ROOT, ".tmp_final");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".js": "application/javascript",
  ".css": "text/css",
};

function findBrowser() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Could not find Chrome or Edge executable.");
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = decodeURIComponent((req.url || "/").split("?")[0]);
      let filePath = path.join(ROOT, reqUrl === "/" ? "motion-cards/index.html" : reqUrl);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const stat = fs.statSync(filePath);
      const range = req.headers.range;
      if (range && ext === ".mp4") {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Content-Type": "video/mp4",
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": stat.size });
        fs.createReadStream(filePath).pipe(res);
      }
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function recordStage(browser, manifest, scenes) {
  const recDir = path.join(TMP_DIR, "stage_" + Date.now());
  fs.mkdirSync(recDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: recDir, size: { width: 1920, height: 1080 } },
  });
  await context.addInitScript((m) => {
    window.__EMBEDDED_MANIFEST__ = m;
  }, manifest);
  const page = await context.newPage();
  const recOriginMs = Date.now();
  const stageUrl = `file:///${path.join(ROOT, "motion-cards", "index.html").replace(/\\/g, "/")}?clean=1`;
  await page.goto(stageUrl, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("#sceneButtons button").length >= 7, { timeout: 10000 });
  await page.evaluate(async () => {
    const vids = [...document.querySelectorAll("video")];
    await Promise.all(
      vids.map((v) =>
        v.readyState >= 2
          ? Promise.resolve()
          : new Promise((res) => {
              v.addEventListener("loadeddata", res, { once: true });
              v.addEventListener("error", res, { once: true });
              setTimeout(res, 4000);
            })
      )
    );
  });
  await page.waitForTimeout(200);
  const trimStartSec = Math.max(0, (Date.now() - recOriginMs) / 1000);

  for (const sc of scenes) {
    await page.evaluate((id) => {
      const all = [...document.querySelectorAll(".scene")];
      const idx = all.findIndex((el) => el.dataset.scene === id);
      if (idx >= 0 && typeof window.showScene === "function") window.showScene(idx);
    }, sc.id);
    await page.waitForTimeout(Math.round(sc.sceneDurationSec * 1000));
  }
  await page.waitForTimeout(250);

  const videoPath = await page.video().path();
  await context.close();
  return { videoPath, trimStartSec };
}

function muxAudioAndVideo({ videoPath, trimStartSec }, scenes, outMp4Path, srtPath = null) {
  // Build relative-to-cutdown/full timeline offsets
  let cursor = 0;
  const timeline = scenes.map((sc) => {
    const startMs = Math.round(cursor * 1000);
    cursor += sc.sceneDurationSec;
    return { ...sc, startMs };
  });

  const inputs = ["-ss", trimStartSec.toFixed(3), "-i", videoPath];
  let inputCount = 1;
  const filterParts = [];
  const mixLabels = [];

  timeline.forEach((sc, i) => {
    if (!sc.audioFile) return;
    const absAudio = path.join(ROOT, sc.audioFile);
    if (!fs.existsSync(absAudio)) return;
    const inputIdx = inputCount++;
    inputs.push("-i", absAudio);
    const lbl = `a${i}`;
    filterParts.push(`[${inputIdx}:a]adelay=${sc.startMs}|${sc.startMs}[${lbl}]`);
    mixLabels.push(`[${lbl}]`);
  });

  if (mixLabels.length === 0) {
    throw new Error("No audio files found to mux.");
  }

  filterParts.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`);

  const args = ["-y", ...inputs, "-filter_complex", filterParts.join(";")];

  if (srtPath && fs.existsSync(srtPath)) {
    // Escape Windows path for ffmpeg subtitles filter
    const escapedSrt = srtPath.replace(/\\/g, "/").replace(":", "\\:");
    args.push("-vf", `subtitles='${escapedSrt}':force_style='FontName=Segoe UI,FontSize=11,PrimaryColour=&H00FFFFFF,BackColour=&HD9142621,BorderStyle=4,Outline=0,MarginV=12'`);
  }

  args.push(
    "-map", "0:v:0",
    "-map", "[aout]",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-preset", "medium",
    "-crf", "18",
    "-r", "30",
    "-c:a", "aac",
    "-b:a", "192k",
    "-t", cursor.toFixed(2),
    "-movflags", "+faststart",
    outMp4Path
  );

  const res = spawnSync(ffmpegPath, args, { stdio: "pipe" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg mux failed for ${outMp4Path}:\n${res.stderr?.toString()}`);
  }
  console.log(`Rendered ${path.relative(ROOT, outMp4Path)} (${cursor.toFixed(2)}s)`);
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ["--disable-gpu-sandbox"],
  });

  try {
    console.log("Recording full flagship showcase (1920x1080)...");
    const fullRaw = await recordStage(browser, manifest, manifest.scenes);
    muxAudioAndVideo(
      fullRaw,
      manifest.scenes,
      path.join(OUTPUT_DIR, "Rustystick_RAD_Executive_Showcase.mp4")
    );
    muxAudioAndVideo(
      fullRaw,
      manifest.scenes,
      path.join(OUTPUT_DIR, "Rustystick_RAD_Executive_Showcase_Subtitled.mp4"),
      path.join(OUTPUT_DIR, "captions.srt")
    );

    const cutdownScenes = manifest.scenes.filter((s) => s.cutdownIncluded);
    console.log("Recording outbound LinkedIn cutdown (1920x1080)...");
    const cutRaw = await recordStage(browser, manifest, cutdownScenes);
    muxAudioAndVideo(
      cutRaw,
      cutdownScenes,
      path.join(OUTPUT_DIR, "Rustystick_RAD_Outbound_Cutdown.mp4"),
      path.join(OUTPUT_DIR, "captions_cutdown.srt")
    );
  } finally {
    await browser.close().catch(() => {});
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
