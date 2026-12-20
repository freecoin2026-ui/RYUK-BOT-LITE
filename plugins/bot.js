import { box, readDB, writeDB } from "../lib/security2026.js";

export default {
  command: "bot",
  aliases: ["ryukbot", "estado"],
  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) return;
    const opt = (args[0] || "").toLowerCase();
    const db = readDB("bot_groups.json");

    if (opt === "on" || opt === "encender") {
      db[chatId] = true;
      writeDB("bot_groups.json", db);
      return sock.sendMessage(
        chatId,
        { text: box("Ryuk-Bot", ["Estado: ENCENDIDO ✅", "Escudos activos en este grupo."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      writeDB("bot_groups.json", db);
      return sock.sendMessage(
        chatId,
        { text: box("Ryuk-Bot", ["Estado: APAGADO ❌", "El bot ignorara este grupo hasta que ejecutes !bot on."]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      { text: box("Ryuk-Bot", ["Uso: !bot on / off", `Estado actual: ${db[chatId] ? "ENCENDIDO ✅" : "APAGADO ❌"}`]) },
      { quoted: msg }
    );
  }
};
