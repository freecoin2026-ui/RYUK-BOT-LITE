import { box } from "../lib/security2026.js";

export default {
  command: "menu",
  aliases: ["help", "ryuk"],
  async handler(sock, msg, args, { chatId, sender }) {
    const info = box("Info", [
      "Me: Ryuk",
      "Prefix: !",
      "Version: 1.0.0",
      `Usuario: @${sender.split("@")[0]}`
    ]);

    const menu = box("Menu", [
      "!antilink on/off",
      "!antispam on/off",
      "!kick @usuario"
    ]);

    await sock.sendMessage(
      chatId,
      { text: `${info}\n\n${menu}`, mentions: [sender] },
      { quoted: msg }
    );
  }
};
