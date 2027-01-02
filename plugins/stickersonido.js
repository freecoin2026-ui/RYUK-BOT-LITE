import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  downloadContentFromMessage,
  proto,
  prepareWAMessageMedia,
  generateWAMessageFromContent
} from "@whiskeysockets/baileys";
import { box, unwrapMessage, toItalic } from "../lib/security2026.js";

const execFileAsync = promisify(execFile);
const tmpDir = os.tmpdir();

const MAX_SECONDS = 40;
const MAX_STICKER_SIZE = 980 * 1024;
const AUDIO_MIMETYPE = "audio/ogg; codecs=opus";
const pendingAudio = new Map();

const PATCHED = Symbol.for("ryuk.soundSticker.patched");

function installAudioPatch() {
  const StickerMessage = proto.Message.StickerMessage;
  if (StickerMessage.encode[PATCHED]) return;
  const originalEncode = StickerMessage.encode;
  const patchedEncode = function (message, writer) {
    const result = originalEncode.call(this, message, writer);
    if (message?.fileSha256) {
      const key = Buffer.from(message.fileSha256).toString("base64");
      const audio = pendingAudio.get(key);
      if (audio) result.uint32(210).bytes(audio);
    }
    return result;
  };
  patchedEncode[PATCHED] = true;
  StickerMessage.encode = patchedEncode;
}

let webpModule = null;
async function addExifClean(buffer, publisherText) {
  if (!webpModule) {
    const mod = await import("node-webpmux");
    webpModule = mod.default || mod;
  }
  const img = new webpModule.Image();
  const json = {
    "sticker-pack-id": crypto.randomBytes(16).toString("hex"),
    "sticker-pack-name": "",
    "sticker-pack-publisher": publisherText,
    emojis: ["🍎", "⛧"]
  };
  const attr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
  const exif = Buffer.concat([attr, jsonBuf]);
  exif.writeUIntLE(jsonBuf.length, 14, 4);

  await img.load(buffer);
  img.exif = exif;
  return img.save(null);
}

async function probeVideo(input) {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type",
    "-of", "json",
    input
  ]);
  const data = JSON.parse(stdout);
  const duration = Number(data?.format?.duration);
  const hasAudio = Array.isArray(data?.streams) && data.streams.some((s) => s.codec_type === "audio");
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("No se pudo detectar la duracion del video.");
  }
  if (!hasAudio) {
    throw new Error("El video no contiene audio.");
  }
  return Math.min(duration, MAX_SECONDS);
}

async function getAudioDuration(file) {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-select_streams", "a:0",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file
  ]);
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("No se pudo detectar la duracion del audio.");
  }
  return duration;
}

async function convertVideo(input, webpPath, duration) {
  const attempts =
    duration > 25
      ? [
          { fps: 18, quality: 36, scale: 288 },
          { fps: 15, quality: 30, scale: 256 },
          { fps: 12, quality: 24, scale: 224 },
          { fps: 10, quality: 18, scale: 192 }
        ]
      : duration > 12
        ? [
            { fps: 22, quality: 44, scale: 352 },
            { fps: 18, quality: 36, scale: 304 },
            { fps: 15, quality: 28, scale: 256 },
            { fps: 12, quality: 22, scale: 224 }
          ]
        : [
            { fps: 25, quality: 58, scale: 448 },
            { fps: 22, quality: 48, scale: 384 },
            { fps: 18, quality: 36, scale: 320 },
            { fps: 15, quality: 28, scale: 272 },
            { fps: 12, quality: 20, scale: 224 }
          ];

  let success = false;
  for (const preset of attempts) {
    try {
      const s = preset.scale;
      const vf = `fps=${preset.fps},scale=${s}:${s}:flags=lanczos,unsharp=3:3:0.25:3:3:0.0,format=rgba`;
      await execFileAsync(
        "ffmpeg",
        [
          "-y", "-threads", "0", "-i", input, "-t", String(duration),
          "-an", "-vf", vf, "-c:v", "libwebp", "-lossless", "0",
          "-q:v", String(preset.quality), "-compression_level", "3",
          "-loop", "0", "-vsync", "0", "-f", "webp", webpPath
        ],
        { timeout: 45000 }
      );
      const st = await fsp.stat(webpPath);
      if (st.size <= MAX_STICKER_SIZE) {
        success = true;
        break;
      }
    } catch {}
  }

  if (!success) {
    throw new Error("No se pudo comprimir el sticker por debajo de 980 KB.");
  }
}

const FX_FILTERS = new Map([
  ["ardilla", "asetrate=48000*1.38,aresample=48000,atempo=0.92"],
  ["grave", "asetrate=48000*0.74,aresample=48000,atempo=1.12"],
  ["bass", "bass=g=13:f=110:w=0.6,acompressor=threshold=-12dB:ratio=4"],
  ["robot", "aecho=0.8:0.88:40:0.4,asetrate=48000*0.95,aresample=48000"],
  ["nightcore", "asetrate=48000*1.22,aresample=48000"],
  ["slow", "asetrate=48000*0.84,aresample=48000,atempo=0.8:0.7:00:0.25"]
]);

async function extractOgg(input, oggPath, duration, fxKey) {
  const fx = FX_FILTERS.get(fxKey);
  const baseAf = "aresample=48000:async=1:first_pts=0,asetpts=PTS-STARTPTS";
  const af = fx ? `${fx},${baseAf}` : baseAf;

  await execFileAsync("ffmpeg", [
    "-y", "-threads", "0", "-i", input, "-t", String(duration),
    "-vn", "-af", af, "-c:a", "libopus", "-b:a", "48k",
    "-vbr", "on", "-compression_level", "6", "-ar", "48000",
    "-ac", "1", "-application", "audio", "-frame_duration", "20",
    "-avoid_negative_ts", "make_zero", "-f", "ogg", oggPath
  ]);

  const audioDuration = await getAudioDuration(oggPath);
  return Math.min(audioDuration, duration);
}

async function getWaveformFromBuffer(oggBuffer) {
  const file = path.join(tmpDir, `ryuk_wave_${crypto.randomBytes(6).toString("hex")}.ogg`);
  try {
    await fsp.writeFile(file, oggBuffer);
    const { stdout } = await execFileAsync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-ac", "1", "-f", "s16le", "-acodec", "pcm_s16le", "-ar", "8000", "pipe:1"],
      { encoding: "buffer", maxBuffer: 10 * 1024 * 1024 }
    );
    const bars = 64;
    const samples = Math.floor(stdout.length / 2);
    const values = new Array(bars).fill(0);
    const step = Math.max(1, Math.floor(samples / bars));

    for (let b = 0; b < bars; b++) {
      const start = Math.floor(b * samples / bars);
      const end = Math.floor(((b + 1) * samples) / bars);
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += Math.abs(stdout.readInt16LE(i * 2));
      }
      values[b] = end > start ? sum / (end - start) : 0;
    }
    const peak = Math.max(...values) || 1;
    return Buffer.from(values.map((v) => Math.max(0, Math.min(100, Math.round((v / peak) * 100)))));
  } finally {
    await fsp.unlink(file).catch(() => {});
  }
}

async function sendSoundSticker(sock, from, msg, webpBuffer, oggBuffer, seconds) {
  installAudioPatch();
  const options = { upload: sock.waUploadToServer };
  const audioSeconds = Math.max(1, Math.ceil(seconds));

  const [uploadedAudio, uploadedSticker, waveform] = await Promise.all([
    prepareWAMessageMedia({ audio: oggBuffer, mimetype: AUDIO_MIMETYPE, seconds: audioSeconds, ptt: true }, options),
    prepareWAMessageMedia({ sticker: webpBuffer, isAnimated: true }, options),
    getWaveformFromBuffer(oggBuffer)
  ]);

  const audio = uploadedAudio.audioMessage;
  const sticker = uploadedSticker.stickerMessage;
  const audioBytes = proto.Message.AudioMessage.encode(
    proto.Message.AudioMessage.create({
      url: audio.url,
      mimetype: AUDIO_MIMETYPE,
      fileSha256: audio.fileSha256,
      fileLength: audio.fileLength,
      seconds: audioSeconds,
      ptt: true,
      mediaKey: audio.mediaKey,
      fileEncSha256: audio.fileEncSha256,
      directPath: audio.directPath,
      mediaKeyTimestamp: audio.mediaKeyTimestamp || Math.floor(Date.now() / 1000),
      waveform
    })
  ).finish();

  sticker.isAnimated = true;
  sticker.width = 512;
  sticker.height = 512;

  const hash = Buffer.from(sticker.fileSha256).toString("base64");
  pendingAudio.set(hash, audioBytes);

  try {
    const waMsg = generateWAMessageFromContent(
      from,
      { stickerMessage: sticker },
      { userJid: sock.user?.id, quoted: msg }
    );
    await sock.relayMessage(from, waMsg.message, { messageId: waMsg.key.id });
  } finally {
    setTimeout(() => pendingAudio.delete(hash), 15000);
  }
}

let activeJobs = 0;

export default {
  command: "ss",
  aliases: ["stickersonido", "sound", "soundsticker", "stickeraudio"],

  async handler(sock, msg, args, { chatId, sender }) {
    const rawMsg = unwrapMessage(msg.message);
    const quotedMsg = rawMsg?.extendedTextMessage?.contextInfo?.quotedMessage || null;
    const unwrappedQuoted = quotedMsg ? unwrapMessage(quotedMsg) : null;

    const isDirectVideo = Boolean(rawMsg?.videoMessage);
    const isQuotedVideo = Boolean(unwrappedQuoted?.videoMessage);

    if (!isDirectVideo && !isQuotedVideo) {
      return sock.sendMessage(
        chatId,
        {
          text: ["Responde o envia un video con audio usando !ss",
            "Efectos: ardilla | grave | bass | robot | nightcore | slow",
            "Ejemplo: !ss ardilla"].map(l => toItalic(l)).join("\n")
        },
        { quoted: msg }
      );
    }

    if (activeJobs >= 2) {
      return sock.sendMessage(
        chatId,
        { text: ["Hay 2 stickers con sonido procesandose ahora mismo. Intenta en unos segundos."].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      );
    }

    const rawName = (msg.pushName || "").trim();
    const authorTag = rawName ? `@${rawName}` : `@${sender.split("@")[0]}`;
    const publisher = `Ryuk-Bot\n${authorTag}`;

    activeJobs++;
    const id = crypto.randomBytes(6).toString("hex");
    const inputPath = path.join(tmpDir, `ryuk_in_${id}.mp4`);
    const webpPath = path.join(tmpDir, `ryuk_out_${id}.webp`);
    const oggPath = path.join(tmpDir, `ryuk_out_${id}.ogg`);

    try {
      await sock.sendMessage(chatId, { react: { text: "⏳", key: msg.key } }).catch(() => {});

      const videoNode = isDirectVideo ? rawMsg.videoMessage : unwrappedQuoted.videoMessage;
      const stream = await downloadContentFromMessage(videoNode, "video");
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      await fsp.writeFile(inputPath, Buffer.concat(chunks));

      const duration = await probeVideo(inputPath);
      const firstTok = (args[0] || "").toLowerCase();
      const fxKey = FX_FILTERS.has(firstTok) ? firstTok : null;

      const [, audioDuration] = await Promise.all([
        convertVideo(inputPath, webpPath, duration),
        extractOgg(inputPath, oggPath, duration, fxKey)
      ]);

      const [rawWebp, oggBuffer] = await Promise.all([
        fsp.readFile(webpPath),
        fsp.readFile(oggPath)
      ]);

      const finalWebp = await addExifClean(rawWebp, publisher);
      await sendSoundSticker(sock, chatId, msg, finalWebp, oggBuffer, audioDuration);

      await sock.sendMessage(chatId, { react: { text: "✅", key: msg.key } }).catch(() => {});
    } catch (error) {
      await sock.sendMessage(chatId, { react: { text: "❌", key: msg.key } }).catch(() => {});
      await sock.sendMessage(
        chatId,
        { text: [error?.message || "No se pudo procesar el video."].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      ).catch(() => {});
    } finally {
      activeJobs = Math.max(0, activeJobs - 1);
      await Promise.allSettled([
        fsp.unlink(inputPath),
        fsp.unlink(webpPath),
        fsp.unlink(oggPath)
      ]);
    }
  }
};
