import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const STANDEE_DIR = path.join(ROOT, "standee");
const LOGO_PATH = path.join(ROOT, "assets", "rustystick-logo.png");

const RAD_URL = "https://adarshpatelrst.github.io/rustystick-rad-showcase/#";
const COMPANY_URL = "https://rustystick.com";

function findBrowser() {
  for (const p of [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Could not find Chrome or Edge executable.");
}

async function makeQrSvg(url) {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "H",
    margin: 2,
    color: {
      dark: "#142621",
      light: "#FFFFFF",
    },
  });
}

// Deterministic pixel-matrix aura inspired by the reference standee, leaving a clean center quiet zone
function buildPixelAuraSvg() {
  const cols = 38;
  const rows = 26;
  const cell = 10;
  const w = cols * cell;
  const h = rows * cell;
  const cx = (cols - 1) / 2;
  const cy = (rows - 1) / 2;
  const rects = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const dx = Math.abs(c - cx);
      const dy = Math.abs(r - cy);
      // Keep clean white quiet zone around the center QR (approx middle 16x16 cells)
      if (dx < 8.5 && dy < 8.5) continue;

      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 17.5) continue;

      // Deterministic pseudo-random density fading outward
      const hash = ((c * 73856093) ^ (r * 19349663)) >>> 0;
      const prob = Math.max(0, 1 - (dist - 8) / 10);
      if ((hash % 100) / 100 < prob * 0.58) {
        const isAccent = hash % 11 === 0;
        const opacity = (0.06 + ((hash % 14) / 100) * prob).toFixed(2);
        const fill = isAccent ? "#C85028" : "#142621";
        rects.push(
          `<rect x="${c * cell + 1.5}" y="${r * cell + 1.5}" width="${cell - 3}" height="${cell - 3}" rx="1.2" fill="${fill}" fill-opacity="${opacity}"/>`
        );
      }
    }
  }
  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${rects.join("")}</svg>`;
}

async function main() {
  fs.mkdirSync(STANDEE_DIR, { recursive: true });

  const radQrSvg = await makeQrSvg(RAD_URL);
  const companyQrSvg = await makeQrSvg(COMPANY_URL);
  const pixelAuraSvg = buildPixelAuraSvg();
  const logoBase64 = fs.readFileSync(LOGO_PATH).toString("base64");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>RustyStick AI-Assisted RAD Framework — A4 Tabletop Standee</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 210mm;
      height: 297mm;
      background: #FFFFFF;
      font-family: "Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
      color: #1A2220;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 210mm;
      height: 297mm;
      padding: 14mm 15mm 20mm 15mm; /* 20mm bottom clearance for acrylic tabletop standee lip */
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      background: #FFFFFF;
    }

    /* Header */
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 4mm;
      border-bottom: 0.3mm solid rgba(20, 38, 33, 0.1);
    }
    .header img { height: 11.5mm; width: auto; display: block; }
    .eyebrow {
      font-size: 8.5pt;
      font-weight: 800;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #C85028;
    }

    /* Hero Title */
    .hero {
      padding-top: 2mm;
    }
    .hero-kicker {
      font-size: 8.8pt;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #5A6562;
      margin-bottom: 2mm;
    }
    .hero h1 {
      font-size: 25pt;
      line-height: 1.1;
      font-weight: 800;
      letter-spacing: -0.028em;
      color: #142621;
    }
    .hero h1 span { color: #C85028; }
    .hero-sub {
      margin-top: 2.8mm;
      font-size: 10.6pt;
      font-weight: 600;
      color: #5A6562;
    }

    /* Embedded Center QR Section (Matching Reference Photo) */
    .qr-stage {
      position: relative;
      height: 112mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .pixel-aura {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .pixel-aura svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .qr-frame {
      position: relative;
      z-index: 2;
      padding: 5.5mm;
      background: rgba(255, 255, 255, 0.96);
      border-radius: 3mm;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    /* Viewfinder Corner Brackets */
    .corner {
      position: absolute;
      width: 9mm;
      height: 9mm;
      border-color: #C85028;
      border-style: solid;
    }
    .corner.tl { top: 0; left: 0; border-width: 1mm 0 0 1mm; }
    .corner.tr { top: 0; right: 0; border-width: 1mm 1mm 0 0; }
    .corner.bl { bottom: 0; left: 0; border-width: 0 0 1mm 1mm; }
    .corner.br { bottom: 0; right: 0; border-width: 0 1mm 1mm 0; }

    .qr-box {
      width: 66mm;
      height: 66mm;
      background: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr-box svg {
      width: 100%;
      height: 100%;
      display: block;
    }

    /* Clean Outcomes + Booth Callout */
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4mm;
    }
    .kpi {
      background: #FAF8F4;
      border: 0.3mm solid rgba(20, 38, 33, 0.1);
      border-radius: 3mm;
      padding: 3.2mm 3.5mm;
      text-align: center;
    }
    .kpi .num { font-size: 15.5pt; font-weight: 800; color: #C85028; line-height: 1.05; }
    .kpi .lbl { font-size: 8.5pt; font-weight: 600; color: #5A6562; margin-top: 0.8mm; }

    .booth-callout {
      background: #EBF1EE;
      border-left: 1.3mm solid #C85028;
      border-radius: 2.8mm;
      padding: 3.4mm 4.8mm;
      display: flex;
      flex-direction: column;
      gap: 0.8mm;
    }
    .booth-callout .kicker {
      font-size: 7.8pt;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #C85028;
    }
    .booth-callout .txt {
      font-size: 10pt;
      color: #142621;
      font-weight: 600;
      line-height: 1.35;
    }
    .booth-callout .txt strong { font-weight: 800; }

    /* Minimal Trust Checks */
    .trust-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.8mm 8mm;
      padding: 0 1mm;
      font-size: 9.2pt;
      font-weight: 700;
      color: #142621;
    }
    .trust-item { display: flex; align-items: center; gap: 2mm; }
    .chk { color: #C85028; font-weight: 900; font-size: 10.5pt; }

    /* Separate Footer QR */
    .footer {
      border-top: 0.3mm solid rgba(20, 38, 33, 0.14);
      padding-top: 4mm;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6mm;
    }
    .footer-qr-group {
      display: flex;
      align-items: center;
      gap: 3.8mm;
    }
    .footer-qr-box {
      width: 20mm;
      height: 20mm;
      background: #FFFFFF;
      border: 0.35mm solid rgba(20, 38, 33, 0.18);
      border-radius: 2mm;
      padding: 0.8mm;
      flex-shrink: 0;
    }
    .footer-qr-box svg { width: 100%; height: 100%; display: block; }
    .footer-qr-meta .lbl {
      font-size: 7.5pt;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #C85028;
    }
    .footer-qr-meta .title {
      font-size: 10.5pt;
      font-weight: 800;
      color: #142621;
      margin-top: 0.4mm;
    }
    .footer-qr-meta .sub {
      font-size: 8.8pt;
      color: #5A6562;
      font-weight: 600;
      margin-top: 0.2mm;
    }
    .footer-contact {
      text-align: right;
      font-size: 8.8pt;
      color: #5A6562;
      line-height: 1.48;
    }
    .footer-contact strong {
      display: block;
      color: #142621;
      font-size: 10pt;
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <img src="data:image/png;base64,${logoBase64}" alt="RustyStick Technologies" />
      <span class="eyebrow">AI-Assisted RAD Framework</span>
    </header>

    <section class="hero">
      <div class="hero-kicker">Enterprise Operations &bull; Zero Vendor Lock-In</div>
      <h1>Go From Business Idea to Live Enterprise App in <span>4–6 Weeks.</span></h1>
      <p class="hero-sub">Deliver 2–3&times; faster at ~40% lower cost &mdash; with full ownership.</p>
    </section>

    <section class="qr-stage" aria-label="Center RAD QR Code">
      <div class="pixel-aura">${pixelAuraSvg}</div>
      <div class="qr-frame">
        <span class="corner tl"></span>
        <span class="corner tr"></span>
        <span class="corner bl"></span>
        <span class="corner br"></span>
        <div class="qr-box">${radQrSvg}</div>
      </div>
    </section>

    <section class="kpi-strip" aria-label="Outcomes">
      <div class="kpi"><div class="num">4–6 Weeks</div><div class="lbl">Idea to live app</div></div>
      <div class="kpi"><div class="num">~40% Less</div><div class="lbl">Development cost</div></div>
      <div class="kpi"><div class="num">100+ Apps</div><div class="lbl">Delivered across industries</div></div>
    </section>

    <section class="booth-callout" aria-label="Booth Live Demo">
      <div class="kicker">Live Walkthrough at This Booth</div>
      <div class="txt">
        Want to see a 3-minute live demo? <strong>Ask any RustyStick team member right here</strong> to walk you through how it works.
      </div>
    </section>

    <section class="trust-grid" aria-label="Enterprise Trust">
      <div class="trust-item"><span class="chk">&#10003;</span> You own 100% of the code &amp; IP</div>
      <div class="trust-item"><span class="chk">&#10003;</span> Zero sensitive data exposed during build</div>
      <div class="trust-item"><span class="chk">&#10003;</span> Runs on your enterprise AI &amp; cloud</div>
      <div class="trust-item"><span class="chk">&#10003;</span> Executive &amp; IT sign-off at every milestone</div>
    </section>

    <footer class="footer">
      <div class="footer-qr-group">
        <div class="footer-qr-box">${companyQrSvg}</div>
        <div class="footer-qr-meta">
          <div class="lbl">Company Website</div>
          <div class="title">Visit RustyStick Technologies</div>
          <div class="sub">rustystick.com</div>
        </div>
      </div>
      <div class="footer-contact">
        <strong>Book a Consultation</strong>
        adarsh.patel@rustystick.com<br />
        40+ Trained Practitioners
      </div>
    </footer>
  </main>
</body>
</html>`;

  const htmlPath = path.join(STANDEE_DIR, "rad_standee_a4.html");
  const pdfPath = path.join(STANDEE_DIR, "Rustystick_RAD_Standee_A4.pdf");
  const pngPath = path.join(STANDEE_DIR, "Rustystick_RAD_Standee_A4_Print.png");

  fs.writeFileSync(htmlPath, html, "utf8");
  console.log(`Wrote ${path.relative(ROOT, htmlPath)}`);

  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ["--disable-gpu-sandbox"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 794, height: 1123 },
      deviceScaleFactor: 3.125,
    });
    const page = await context.newPage();
    await page.goto(`file:///${htmlPath.replace(/\\/g, "/")}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);

    await page.pdf({
      path: pdfPath,
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    console.log(`Wrote ${path.relative(ROOT, pdfPath)}`);

    await page.screenshot({ path: pngPath, fullPage: false });
    console.log(`Wrote ${path.relative(ROOT, pngPath)}`);
    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
