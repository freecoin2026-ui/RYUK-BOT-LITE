import fs from "node:fs";
import { toItalic, toBoldItalic } from "../lib/security2026.js";

function getJpegDimensions(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        height: buf.readUInt16BE(i + 5),
        width: buf.readUInt16BE(i + 7)
      };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return { width: 1000, height: 1000 };
}

let _cachedRyukThumb = null;
async function getVerticalRyukThumb(sock) {
  if (_cachedRyukThumb) return _cachedRyukThumb;
  const { prepareWAMessageMedia } = await import("@whiskeysockets/baileys");
  const imgBuf = fs.readFileSync("assets/ryuk.jpg");
  const { width, height } = getJpegDimensions(imgBuf);
  const media = await prepareWAMessageMedia(
    { image: imgBuf },
    { upload: sock.waUploadToServer, mediaTypeOverride: "thumbnail-link" }
  );
  if (media?.imageMessage) {
    media.imageMessage.height = height;
    media.imageMessage.width = width;
    _cachedRyukThumb = media.imageMessage;
  }
  return _cachedRyukThumb;
}

export default {
  command: "menu",
  aliases: ["help", "ryuk"],
  async handler(sock, msg, args, { chatId, sender }) {
    const baseUrl = ["https://wa.me", "+593968205273"].join("/");
    const cacheUrl = `${baseUrl}?v=2`;

    const header = [
      toBoldItalic("RYUK BOT"),
      `${toItalic("Usuario:")} @${sender.split("@")[0]}`,
      `${toItalic("Prefix:")} !`,
      `${toItalic("Owner:")} ${baseUrl}`
    ].join("\n");

    const security = [
      toItalic("Seguridad"),
      "• !bot on/off",
      "• !antilink on/off",
      "• !antispam on/off",
      "• !autoaprobe on <link>"
    ].join("\n");

    const moderation = [
      toItalic("Moderacion"),
      "• !kick @usuario",
      "• !mute @usuario",
      "• !unmute @usuario",
      "• !fantasmas [dias]",
      "• !kickfantasmas [dias]"
    ].join("\n");

    const stickers = [
      toItalic("Stickers"),
      "• !s",
      "• !ss",
      "• !wm"
    ].join("\n");

    const fullText = `${header}\n\n${security}\n\n${moderation}\n\n${stickers}`;

    try {
      const hqThumb = fs.existsSync("assets/ryuk.jpg") ? await getVerticalRyukThumb(sock) : undefined;
      const smallThumb = fs.existsSync("assets/ryuk_vthumb.jpg") ? fs.readFileSync("assets/ryuk_vthumb.jpg") : undefined;
      await sock.sendMessage(
        chatId,
        {
          text: fullText,
          mentions: [sender],
          linkPreview: {
            "canonical-url": cacheUrl,
            "matched-text": baseUrl,
            title: "AevumBefehlshaber",
            description: "© All rights reserved",
            previewType: 0,
            ...(smallThumb ? { jpegThumbnail: smallThumb } : {}),
            ...(hqThumb ? { highQualityThumbnail: hqThumb } : {})
          }
        },
        { quoted: msg }
      );
    } catch {
      await sock.sendMessage(chatId, { text: fullText, mentions: [sender] }, { quoted: msg });
    }
  }
};
