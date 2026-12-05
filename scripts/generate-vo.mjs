import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { deriveTiming } from "./derive-timing.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SCENES_PATH = path.join(ROOT, "script", "voiceover_scenes.json");
const AUDIO_DIR = path.join(ROOT, "audio");

function parseArgs(argv) {
  const args = { provider: "edge", voice: null, model: null, dryRun: false };
  for (const arg of argv) {
    if (arg.startsWith("--provider=")) args.provider = arg.split("=")[1].toLowerCase();
    else if (arg.startsWith("--voice=")) args.voice = arg.split("=")[1];
    else if (arg.startsWith("--model=")) args.model = arg.split("=")[1];
    else if (arg === "--dry-run") args.dryRun = true;
  }
  return args;
}

function normalizeForEdge(str) {
  return str
    .replace(/—/g, ", ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function generateEdge(tts, text, outPath, { voice }) {
  await tts.setMetadata(
    voice || "en-US-AndrewNeural",
    OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3
  );
  const { audioStream } = tts.toStream(normalizeForEdge(text));
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(outPath);
    audioStream.on("error", reject);
    out.on("error", reject);
    out.on("finish", resolve);
    audioStream.pipe(out);
  });
}

async function generateOpenAI(text, outPath, { voice, model }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY environment variable.");

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: model || "tts-1-hd",
      voice: voice || "onyx",
      input: text,
      response_format: "mp3",
      speed: 0.98,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI TTS error (${res.status}): ${errText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outPath, buf);
}

async function generateElevenLabs(text, outPath, { voice, model }) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("Missing ELEVENLABS_API_KEY environment variable.");

  // Default: ElevenLabs "Brian" / "Adam"-style executive voice ID; override with --voice=<voice_id>
  const voiceId = voice || "nPczCjzI2devNBz1zQrb";
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text,
      model_id: model || "eleven_multilingual_v2",
      voice_settings: {
        stability: 0.55,
        similarity_boost: 0.78,
        style: 0.15,
        use_speaker_boost: true,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ElevenLabs TTS error (${res.status}): ${errText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outPath, buf);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const data = JSON.parse(fs.readFileSync(SCENES_PATH, "utf8"));
  fs.mkdirSync(AUDIO_DIR, { recursive: true });

  console.log(`Provider: ${args.provider} | Dry run: ${args.dryRun}`);
  const edgeTts = args.provider === "edge" && !args.dryRun ? new MsEdgeTTS() : null;

  try {
    for (const scene of data.scenes) {
      const outPath = path.join(AUDIO_DIR, `vo_${scene.id}.mp3`);
      if (args.dryRun) {
        console.log(`[DRY RUN] Would generate ${path.relative(ROOT, outPath)} (${scene.text.split(/\s+/).length} words)`);
        continue;
      }

      console.log(`Generating vo_${scene.id}.mp3 — ${scene.title}...`);
      if (args.provider === "edge") {
        await generateEdge(edgeTts, scene.text, outPath, args);
      } else if (args.provider === "openai") {
        await generateOpenAI(scene.text, outPath, args);
      } else if (args.provider === "elevenlabs") {
        await generateElevenLabs(scene.text, outPath, args);
      } else {
        throw new Error(`Unsupported provider "${args.provider}". Use --provider=edge, --provider=openai, or --provider=elevenlabs.`);
      }
      console.log(`  Saved ${path.relative(ROOT, outPath)}`);
    }
  } finally {
    if (edgeTts) edgeTts.close();
  }

  console.log("\nDeriving exact scene lengths & total runtime from audio...");
  deriveTiming();
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
