import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { downloadContentFromMessage } from "@whiskeysockets/baileys";
import { box, unwrapMessage } from "../lib/security2026.js";

const execFileAsync = promisify(execFile);
const stickerCooldown = new Map();

function buildExifBuffer(packName = "Ryuk-Bot", authorName = "AevumBefehlshaber") {
  const json = JSON.stringify({
    "sticker-pack-id": crypto.randomBytes(16).toString("hex"),
    "sticker-pack-name": packName,
    "sticker-pack-publisher": authorName,
    emojis: ["🍎", "⛧"]
  });
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const jsonBuf = Buffer.from(json, "utf8");
  const exif = Buffer.concat([exifAttr, jsonBuf]);
  exif.writeUIntLE(jsonBuf.length, 14, 4);
  return exif;
}

function attachWebpExif(webpBuffer, exifBuffer) {
  const riffHeader = Buffer.from("RIFF");
  const webpHeader = Buffer.from("WEBP");
  const exifChunkId = Buffer.from("EXIF");

  const exifSize = Buffer.alloc(4);
  exifSize.writeUInt32LE(exifBuffer.length, 0);
  const pad = exifBuffer.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);

  const bodyWithoutRiff = webpBuffer.subarray(8);
  const fullBody = Buffer.concat([bodyWithoutRiff, exifChunkId, exifSize, exifBuffer, pad]);
  const totalSize = Buffer.alloc(4);
  totalSize.writeUInt32LE(fullBody.length, 0);

  return Buffer.concat([riffHeader, totalSize, fullBody]);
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
    if (now - (stickerCooldown.get(cdKey) || 0) < 4000) return;
    stickerCooldown.set(cdKey, now);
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
        { text: box("Sticker", ["Responde a una imagen o video corto con !s"]) },
        { quoted: msg }
      );
    }

    if (mediaType === "video" && Number(mediaNode.seconds || 0) > 10) {
      return sock.sendMessage(
        chatId,
        { text: box("Sticker", ["El video debe durar maximo 10 segundos."]) },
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
        const tagged = attachWebpExif(rawBuf, buildExifBuffer("", `Ryuk-Bot ${authorTag}`));
        return await sock.sendMessage(chatId, { sticker: tagged }, { quoted: msg });
      }

      fs.writeFileSync(tmpIn, rawBuf);

      const vf =
        "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1";

      const ffArgs =
        mediaType === "image"
          ? ["-y", "-i", tmpIn, "-vf", vf, "-vcodec", "libwebp", "-lossless", "0", "-q:v", "80", "-preset", "default", "-an", "-vsync", "0", tmpOut]
          : ["-y", "-i", tmpIn, "-t", "8", "-vf", `${vf},fps=15`, "-vcodec", "libwebp", "-loop", "0", "-lossless", "0", "-q:v", "65", "-preset", "default", "-an", "-vsync", "0", tmpOut];

      await execFileAsync("ffmpeg", ffArgs, { timeout: 15000 });

      const webpBuf = fs.readFileSync(tmpOut);
      const finalSticker = attachWebpExif(webpBuf, buildExifBuffer("", `Ryuk-Bot ${authorTag}`));
      await sock.sendMessage(chatId, { sticker: finalSticker }, { quoted: msg });
    } catch {
      await sock.sendMessage(
        chatId,
        { text: box("Sticker", ["No se pudo procesar el archivo. Intenta con otra imagen o video corto."]) },
        { quoted: msg }
      ).catch(() => {});
    } finally {
      try { fs.unlinkSync(tmpIn); } catch {}
      try { fs.unlinkSync(tmpOut); } catch {}
    }
  }
};
