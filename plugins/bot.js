import { statusNotice, readDB, writeDB } from "../lib/security2026.js";

export default {
  command: "bot",
  aliases: ["ryukbot", "estado"],
  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) return;
    const opt = (args[0] || "").toLowerCase();
    const db = readDB("bot_groups.json");

    if (opt === "on" || opt === "encender" || opt === "activar") {
      db[chatId] = true;
      writeDB("bot_groups.json", db);
      return sock.sendMessage(chatId, { text: statusNotice("on", "ryuk-bot") }, { quoted: msg });
    }

    if (opt === "off" || opt === "apagar" || opt === "desactivar") {
      db[chatId] = false;
      writeDB("bot_groups.json", db);
      return sock.sendMessage(chatId, { text: statusNotice("off", "ryuk-bot") }, { quoted: msg });
    }

    return sock.sendMessage(
      chatId,
      { text: statusNotice(db[chatId] ? "state_on" : "state_off", "ryuk-bot", "en este grupo") },
      { quoted: msg }
    );
  }
};
