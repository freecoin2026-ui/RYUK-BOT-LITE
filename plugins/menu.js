import fs from "node:fs";
import { toItalic, toBoldItalic } from "../lib/security2026.js";

export default {
  command: "menu",
  aliases: ["help", "ryuk"],
  async handler(sock, msg, args, { chatId, sender }) {
    const linkUrl = ["https://wa.me", "+593968205273"].join("/");

    const header = [
      toBoldItalic("RYUK BOT"),
      `${toItalic("Usuario:")} @${sender.split("@")[0]}`,
      `${toItalic("Prefix:")} !`,
      `${toItalic("Owner:")} ${linkUrl}`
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
    const imgBuf = fs.existsSync("assets/ryuk.jpg") ? fs.readFileSync("assets/ryuk.jpg") : undefined;

    await sock.sendMessage(
      chatId,
      {
        text: fullText,
        contextInfo: {
          mentionedJid: [sender],
          ...(imgBuf
            ? {
                externalAdReply: {
                  title: "AevumBefehlshaber",
                  body: "© All rights reserved",
                  mediaType: 1,
                  renderLargerThumbnail: true,
                  thumbnail: imgBuf,
                  sourceUrl: linkUrl
                }
              }
            : {})
        }
      },
      { quoted: msg }
    );
  }
};
