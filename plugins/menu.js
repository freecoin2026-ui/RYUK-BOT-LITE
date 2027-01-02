import fs from "node:fs";
import { toItalic } from "../lib/security2026.js";

let _cachedRyukThumb = null;
async function getVerticalRyukThumb(sock) {
  if (_cachedRyukThumb) return _cachedRyukThumb;
  const { prepareWAMessageMedia } = await import("@whiskeysockets/baileys");
  const imgBuf = fs.readFileSync("assets/ryuk.jpg");
  const media = await prepareWAMessageMedia(
    { image: imgBuf },
    { upload: sock.waUploadToServer, mediaTypeOverride: "thumbnail-link" }
  );
  if (media?.imageMessage) {
    media.imageMessage.height = 1280;
    media.imageMessage.width = 720;
    _cachedRyukThumb = media.imageMessage;
  }
  return _cachedRyukThumb;
}

export default {
  command: "menu",
  aliases: ["help", "ryuk"],
  async handler(sock, msg, args, { chatId, sender }) {
    const linkUrl = ["https://wa.me", "+593968205273"].join("/");
    const info = [
      `${toItalic("Info:")}`,
      `${toItalic("Me:")} Ryuk`,
      `${toItalic("Prefix:")} !`,
      `${toItalic("Version:")} 1.0.0`,
      `${toItalic("Usuario:")} @${sender.split("@")[0]}`,
      `${toItalic("Owner:")} ${linkUrl}`
    ].join("\n");

    const commands = [
      "!bot on/off",
      "!antilink on/off",
      "!antispam on/off",
      "!kick @usuario",
      "!mute @usuario",
      "!unmute @usuario",
      "!fantasmas [dias]",
      "!kickfantasmas [dias]",
      "!autoaprobe on <link>",
      "!s (sticker)",
      "!ss (sticker audio)",
      "!wm (robar sticker)"
    ];

    const menu = `${toItalic("Menu:")}\n${commands.join("\n")}`;
    const fullText = `${info}\n\n${menu}`;

    try {
      const hqThumb = fs.existsSync("assets/ryuk.jpg") ? await getVerticalRyukThumb(sock) : undefined;
      const smallThumb = fs.existsSync("assets/ryuk_vthumb.jpg") ? fs.readFileSync("assets/ryuk_vthumb.jpg") : undefined;
      await sock.sendMessage(
        chatId,
        {
          text: fullText,
          mentions: [sender],
          linkPreview: {
            "canonical-url": linkUrl,
            "matched-text": linkUrl,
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
