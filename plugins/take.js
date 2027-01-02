import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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

const AUDIO_MIMETYPE = "audio/ogg; codecs=opus";
const pendingAudio = new Map();
const PATCHED = Symbol.for("ryuk.takeSound.patched");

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
async function addExifTake(buffer, packname = "", publisher = "Ryuk-Bot") {
  if (!webpModule) {
    const mod = await import("node-webpmux");
    webpModule = mod.default || mod;
  }
  const img = new webpModule.Image();
  const json = {
    "sticker-pack-id": crypto.randomBytes(16).toString("hex"),
    "sticker-pack-name": packname,
    "sticker-pack-publisher": publisher,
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

function extractEmbeddedAudio(stickerMsg) {
  try {
    const bytes = proto.Message.StickerMessage.encode(stickerMsg).finish();
    let i = 0;
    const readVarint = () => {
      let v = 0;
      let s = 0;
      while (i < bytes.length) {
        const b = bytes.at(i++);
        v |= (b & 0x7f) << s;
        if (!(b & 0x80)) break;
        s += 7;
      }
      return v >>> 0;
    };
    while (i < bytes.length) {
      const tag = readVarint();
      const wire = tag & 7;
      if (wire === 0) readVarint();
      else if (wire === 1) i += 8;
      else if (wire === 5) i += 4;
      else if (wire === 2) {
        const len = readVarint();
        const slice = bytes.subarray(i, i + len);
        i += len;
        if (tag === 210 && slice.length > 10) {
          return proto.Message.AudioMessage.decode(slice);
        }
      } else break;
    }
  } catch {}
  return null;
}

function cleanFiles(...files) {
  for (const f of files) {
    try { fs.rmSync(f, { force: true }); } catch {}
  }
}

async function stretchSquareWebp(webpBuf, isAnim) {
  const id = crypto.randomBytes(6).toString("hex");
  const inF = path.join(tmpDir, `ryuk_wm_in_${id}.webp`);
  const outF = path.join(tmpDir, `ryuk_wm_out_${id}.webp`);
  try {
    fs.writeFileSync(inF, webpBuf);
    const quals = isAnim ? [60, 48, 36, 26] : [85];
    for (const q of quals) {
      await execFileAsync(
        "ffmpeg",
        [
          "-y", "-i", inF,
          "-vf", "scale=512:512:flags=lanczos,setsar=1,format=rgba",
          "-c:v", "libwebp", "-lossless", "0", "-q:v", String(q),
          "-compression_level", "4", "-loop", "0", "-vsync", "0",
          "-f", "webp", outF
        ],
        { timeout: 20000 }
      );
      const out = fs.readFileSync(outF);
      if (out.length <= 980 * 1024) {
        cleanFiles(inF, outF);
        return out;
      }
    }
    const last = fs.readFileSync(outF);
    cleanFiles(inF, outF);
    return last;
  } catch {
    cleanFiles(inF, outF);
    return webpBuf;
  }
}

async function sendSoundSticker(sock, chatId, msg, webpBuffer, oggBuffer, seconds) {
  installAudioPatch();
  const options = { upload: sock.waUploadToServer };
  const audioSeconds = Math.max(1, Math.ceil(seconds));

  const [uploadedAudio, uploadedSticker] = await Promise.all([
    prepareWAMessageMedia({ audio: oggBuffer, mimetype: AUDIO_MIMETYPE, seconds: audioSeconds, ptt: true }, options),
    prepareWAMessageMedia({ sticker: webpBuffer, isAnimated: true }, options)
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
      mediaKeyTimestamp: audio.mediaKeyTimestamp || Math.floor(Date.now() / 1000)
    })
  ).finish();

  sticker.isAnimated = true;
  sticker.width = 512;
  sticker.height = 512;

  const hash = Buffer.from(sticker.fileSha256).toString("base64");
  pendingAudio.set(hash, audioBytes);

  try {
    const waMsg = generateWAMessageFromContent(
      chatId,
      { stickerMessage: sticker },
      { userJid: sock.user?.id, quoted: msg }
    );
    await sock.relayMessage(chatId, waMsg.message, { messageId: waMsg.key.id });
  } finally {
    setTimeout(() => pendingAudio.delete(hash), 15000);
  }
}

function findStickerDeep(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return null;
  if (obj.stickerMessage) return obj.stickerMessage;
  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") {
      const found = findStickerDeep(val, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const wmCooldown = new Map();

export default {
  command: "wm",
  aliases: ["take", "robar", "steal"],

  async handler(sock, msg, args, { chatId, sender }) {
    const now = Date.now();
    const cdKey = `${chatId}:${sender}`;
    if (now - (wmCooldown.get(cdKey) || 0) < 3500) return;
    wmCooldown.set(cdKey, now);

    const rawMsg = unwrapMessage(msg.message);
    const quotedRaw = rawMsg?.extendedTextMessage?.contextInfo?.quotedMessage || null;
    const quotedMsg = quotedRaw ? unwrapMessage(quotedRaw) : null;
    const stickerMsg = quotedMsg?.stickerMessage || findStickerDeep(rawMsg?.extendedTextMessage?.contextInfo?.quotedMessage);

    if (!stickerMsg) {
      return sock.sendMessage(
        chatId,
        { text: ["Responde a un sticker (normal o con sonido) usando !wm", "Opcional: !wm Pack | Autor"].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      );
    }

    const rawName = (msg.pushName || "").trim();
    const authorTag = rawName ? `@${rawName}` : `@${sender.split("@")[0]}`;
    const defaultPublisher = `Ryuk-Bot\n${authorTag}`;

    const rawText = Array.isArray(args) ? args.join(" ").trim() : "";
    let customPack = "";
    let customAuthor = defaultPublisher;

    if (rawText) {
      const parts = rawText.split("|");
      if (parts.length > 1) {
        customPack = parts[0].trim();
        customAuthor = parts.slice(1).join("|").trim() || authorTag;
      } else {
        customPack = "";
        customAuthor = rawText;
      }
    }

    try {
      await sock.sendMessage(chatId, { react: { text: "⏳", key: msg.key } }).catch(() => {});

      const stream = await downloadContentFromMessage(stickerMsg, "sticker");
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      const stickerBuffer = Buffer.concat(chunks);
      if (!stickerBuffer.length) throw new Error("No se pudo descargar el sticker.");
      const isWebp = stickerBuffer.length >= 12 && stickerBuffer.subarray(0, 4).toString("ascii") === "RIFF";
      if (!isWebp || stickerMsg.isLottie) {
        await sock.sendMessage(chatId, { react: { text: "⚠️", key: msg.key } }).catch(() => {});
        return sock.sendMessage(
          chatId,
          { text: ["Este es un sticker vectorial nativo de WhatsApp (Lottie).", "No se puede editar su marca de agua; funciona con stickers WebP normales, animados o con sonido."].map(l => toItalic(l)).join("\n") },
          { quoted: msg }
        );
      }

      const isAnim = Boolean(stickerMsg.isAnimated);
      const stretched = await stretchSquareWebp(stickerBuffer, isAnim);
      const finalWebp = await addExifTake(stretched, customPack, customAuthor);

      const embeddedAudio = extractEmbeddedAudio(stickerMsg);
      if (embeddedAudio?.mediaKey) {
        const aStream = await downloadContentFromMessage(embeddedAudio, "audio");
        const aChunks = [];
        for await (const c of aStream) aChunks.push(c);
        const oggBuf = Buffer.concat(aChunks);
        await sendSoundSticker(sock, chatId, msg, finalWebp, oggBuf, Number(embeddedAudio.seconds) || 5);
      } else {
        await sock.sendMessage(chatId, { sticker: finalWebp }, { quoted: msg });
      }

      await sock.sendMessage(chatId, { react: { text: "✅", key: msg.key } }).catch(() => {});
    } catch (e) {
      await sock.sendMessage(chatId, { react: { text: "❌", key: msg.key } }).catch(() => {});
      await sock.sendMessage(
        chatId,
        { text: [e?.message || "No se pudo robar el sticker."].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      ).catch(() => {});
    }
  }
};
