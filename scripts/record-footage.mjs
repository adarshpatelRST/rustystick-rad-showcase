import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import ffmpegPath from "ffmpeg-static";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const APPS_DIR = path.join(ROOT, "footage-apps");
const FOOTAGE_DIR = path.join(ROOT, "footage");
const TMP_DIR = path.join(ROOT, ".tmp_rec");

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

async function injectCursor(page) {
  await page.evaluate(() => {
    const c = document.createElement("div");
    c.id = "__rec_cursor";
    c.style.cssText = [
      "position:fixed",
      "width:22px",
      "height:22px",
      "border-radius:50%",
      "background:rgba(200,80,40,0.88)",
      "border:3px solid #fff",
      "box-shadow:0 3px 12px rgba(0,0,0,0.35)",
      "pointer-events:none",
      "z-index:999999",
      "transform:translate(-50%,-50%)",
      "transition:left 0.45s cubic-bezier(0.2,0.8,0.2,1), top 0.45s cubic-bezier(0.2,0.8,0.2,1), transform 0.12s ease",
      "left:640px",
      "top:360px",
    ].join(";");
    document.body.appendChild(c);
  });
}

async function moveAndClick(page, selector) {
  const loc = page.locator(selector).first();
  const box = await loc.boundingBox();
  if (!box) return;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.evaluate(({ x, y }) => {
    const c = document.getElementById("__rec_cursor");
    if (c) { c.style.left = `${x}px`; c.style.top = `${y}px`; }
  }, { x, y });
  await page.waitForTimeout(550);
  await page.evaluate(() => {
    const c = document.getElementById("__rec_cursor");
    if (c) c.style.transform = "translate(-50%,-50%) scale(0.75)";
  });
  await loc.click();
  await page.waitForTimeout(160);
  await page.evaluate(() => {
    const c = document.getElementById("__rec_cursor");
    if (c) c.style.transform = "translate(-50%,-50%) scale(1)";
  });
}

function transcodeToMp4(webmPath, mp4Path) {
  const res = spawnSync(
    ffmpegPath,
    [
      "-y",
      "-i", webmPath,
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-preset", "medium",
      "-crf", "18",
      "-r", "30",
      "-an",
      mp4Path,
    ],
    { stdio: "pipe" }
  );
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed for ${mp4Path}: ${res.stderr?.toString()}`);
  }
}

async function recordClip(browser, appFile, outName, scriptFn) {
  const clipTmp = path.join(TMP_DIR, outName.replace(".mp4", ""));
  fs.mkdirSync(clipTmp, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: clipTmp, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  const url = `file:///${path.join(APPS_DIR, appFile).replace(/\\/g, "/")}`;
  await page.goto(url, { waitUntil: "load" });
  await injectCursor(page);
  await page.waitForTimeout(600);
  await scriptFn(page);
  await page.waitForTimeout(700);

  const videoPath = await page.video().path();
  await context.close();

  const outPath = path.join(FOOTAGE_DIR, outName);
  transcodeToMp4(videoPath, outPath);
  console.log(`Recorded ${path.relative(ROOT, outPath)}`);
}

async function main() {
  fs.mkdirSync(FOOTAGE_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ["--disable-gpu-sandbox"],
  });

  try {
    // Clip 01: Spreadsheet chaos
    await recordClip(browser, "spreadsheet.html", "clip_01_spreadsheet.mp4", async (page) => {
      await moveAndClick(page, "tbody tr:nth-child(3) td:nth-child(8)");
      await page.waitForTimeout(700);
      await moveAndClick(page, "tbody tr:nth-child(7) td:nth-child(8)");
      await page.waitForTimeout(700);
      await moveAndClick(page, '.tab[data-sheet="old"]');
      await page.waitForTimeout(900);
      await moveAndClick(page, '.tab[data-sheet="main"]');
      await page.waitForTimeout(700);
    });

    // Clip 02: Phase 2 Live Working UI (Dummy data + Audit trail)
    await recordClip(browser, "live-ui.html", "clip_02_live_ui.mp4", async (page) => {
      await page.waitForTimeout(700);
      await moveAndClick(page, "tbody tr:nth-child(1)");
      await page.waitForTimeout(900);
      await moveAndClick(page, "tbody tr:nth-child(2)");
      await page.waitForTimeout(900);
      await moveAndClick(page, "#approveBtn");
      await page.waitForTimeout(1200);
      await moveAndClick(page, '.pill[data-filter="approved"]');
      await page.waitForTimeout(900);
    });

    // Clip 03: Vendor Onboarding Portal
    await recordClip(browser, "vendor-portal.html", "clip_03_vendor_portal.mp4", async (page) => {
      await page.waitForTimeout(700);
      await moveAndClick(page, 'button[data-vendor-id="1"]');
      await page.waitForTimeout(1100);
      await moveAndClick(page, 'button[data-vendor-id="3"]');
      await page.waitForTimeout(1200);
    });

    // Clip 04: Sales Management Portal
    await recordClip(browser, "sales-portal.html", "clip_04_sales_portal.mp4", async (page) => {
      await page.waitForTimeout(700);
      await moveAndClick(page, '.fbtn[data-reg="APAC"]');
      await page.waitForTimeout(900);
      await moveAndClick(page, '.fbtn[data-reg="ALL"]');
      await page.waitForTimeout(800);
      await moveAndClick(page, 'button[data-id="2"]');
      await page.waitForTimeout(1200);
    });
  } finally {
    await browser.close();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
