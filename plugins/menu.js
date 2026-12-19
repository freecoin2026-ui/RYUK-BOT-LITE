import { box, OWNER_LINK, readDB } from "../lib/security2026.js";

export default {
  command: "menu",
  aliases: ["help", "ryuk"],
  async handler(sock, msg, args, { chatId, sender }) {
    const isGroup = chatId.endsWith("@g.us");
    const al = isGroup ? Boolean(readDB("antilink.json")[chatId]) : false;
    const as = isGroup ? Boolean(readDB("antispam.json")[chatId]) : false;

    const info = box("Ryuk Info", [
      "Me: Ryuk-Bot Lite",
      "Prefix: !",
      "Modo: Guard Ultra-Ligero",
      `Usuario: @${sender.split("@")[0]}`,
      `Owner: ${OWNER_LINK}`
    ]);

    const cmds = box("Comandos Guard", [
      `!antilink on/off (${al ? "ON" : "OFF"})`,
      `!antispam on/off (${as ? "ON" : "OFF"})`,
      "!kick @usuario (o responder)"
    ]);

    await sock.sendMessage(
      chatId,
      { text: `${info}\n\n${cmds}`, mentions: [sender] },
      { quoted: msg }
    );
  }
};
