import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { downloadContentFromMessage } from "@whiskeysockets/baileys";
import { box, unwrapMessage, toItalic } from "../lib/security2026.js";

const execFileAsync = promisify(execFile);
const stickerCooldown = new Map();
let webpMod = null;

async function addExifClean(webpBuffer, publisherText) {
  if (!webpMod) {
    const mod = await import("node-webpmux");
    webpMod = mod.default || mod;
  }
  const img = new webpMod.Image();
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

  await img.load(webpBuffer);
  img.exif = exif;
  return img.save(null);
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default {
  command: "s",
  aliases: ["sticker", "stiker"],

  async handler(sock, msg, args, { chatId, sender }) {
    const now = Date.now();
    const cdKey = `${chatId}:${sender}`;
    if (now - (stickerCooldown.get(cdKey) || 0) < 3500) return;
    stickerCooldown.set(cdKey, now);

    const rawName = (msg.pushName || "").trim();
    const authorTag = rawName ? `@${rawName}` : `@${sender.split("@")[0]}`;
    const publisher = `Ryuk-Bot\n${authorTag}`;

    const u = unwrapMessage(msg.message);
    const quoted = unwrapMessage(u?.extendedTextMessage?.contextInfo?.quotedMessage);
    const targetMsg = quoted || u;

    let mediaNode = null;
    let mediaType = null;

    if (targetMsg?.imageMessage) {
      mediaNode = targetMsg.imageMessage;
      mediaType = "image";
    } else if (targetMsg?.videoMessage) {
      mediaNode = targetMsg.videoMessage;
      mediaType = "video";
    } else if (targetMsg?.stickerMessage) {
      mediaNode = targetMsg.stickerMessage;
      mediaType = "sticker";
    }

    if (!mediaNode || !mediaType) {
      return sock.sendMessage(
        chatId,
        { text: ["Responde a una imagen o video corto con !s"].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      );
    }

    if (mediaType === "video" && Number(mediaNode.seconds || 0) > 10) {
      return sock.sendMessage(
        chatId,
        { text: ["El video debe durar maximo 10 segundos."].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      );
    }

    const id = crypto.randomBytes(6).toString("hex");
    const tmpIn = path.join(os.tmpdir(), `ryuk_in_${id}.${mediaType === "video" ? "mp4" : "bin"}`);
    const tmpOut = path.join(os.tmpdir(), `ryuk_out_${id}.webp`);

    try {
      const stream = await downloadContentFromMessage(mediaNode, mediaType);
      const rawBuf = await streamToBuffer(stream);

      if (mediaType === "sticker") {
        const tagged = await addExifClean(rawBuf, publisher);
        return await sock.sendMessage(chatId, { sticker: tagged }, { quoted: msg });
      }

      fs.writeFileSync(tmpIn, rawBuf);

      const vf =
        "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1";

      const ffArgs =
        mediaType === "image"
          ? ["-y", "-i", tmpIn, "-vf", vf, "-vcodec", "libwebp", "-lossless", "0", "-q:v", "80", "-preset", "default", "-an", "-vsync", "0", tmpOut]
          : ["-y", "-i", tmpIn, "-t", "8", "-vf", `${vf},fps=15`, "-vcodec", "libwebp", "-loop", "0", "-lossless", "0", "-q:v", "65", "-preset", "default", "-an", "-vsync", "0", tmpOut];

      await execFileAsync("ffmpeg", ffArgs, { timeout: 20000 });

      const webpBuf = fs.readFileSync(tmpOut);
      const finalSticker = await addExifClean(webpBuf, publisher);
      await sock.sendMessage(chatId, { sticker: finalSticker }, { quoted: msg });
    } catch (e) {
      console.error("[STICKER-ERR]", e?.message || e);
      await sock.sendMessage(
        chatId,
        { text: ["No se pudo procesar el archivo. Intenta con otra imagen o video corto."].map(l => toItalic(l)).join("\n") },
        { quoted: msg }
      ).catch(() => {});
    } finally {
      try { fs.unlinkSync(tmpIn); } catch {}
      try { fs.unlinkSync(tmpOut); } catch {}
    }
  }
};
