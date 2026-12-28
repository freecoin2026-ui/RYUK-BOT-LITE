import { statusNotice, toItalic, readDB, writeDB } from "../lib/security2026.js";

const DB_FILE = "autoread.json";

export default {
  command: "autoread",
  aliases: ["visto", "autovisto"],

  async onMessage(sock, msg, { chatId }) {
    if (!chatId || !chatId.endsWith("@g.us") || msg.key?.fromMe) return false;
    const db = readDB(DB_FILE);
    const enabled = Boolean(db.global) || Boolean(db[chatId]);
    if (!enabled) return false;
    sock.readMessages([msg.key]).catch(() => {});
    return false;
  },

  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) {
      return sock.sendMessage(chatId, { text: toItalic("Este comando funciona solo en grupos.") }, { quoted: msg });
    }

    const opt = (args[0] || "").toLowerCase();
    const scope = (args[1] || "").toLowerCase();
    const db = readDB(DB_FILE);

    if (opt === "on" || opt === "activar") {
      if (scope === "global" || scope === "todos") {
        db.global = true;
        writeDB(DB_FILE, db);
        return sock.sendMessage(chatId, { text: statusNotice("on", "autoread", "para todos los grupos") }, { quoted: msg });
      }
      db[chatId] = true;
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("on", "autoread") }, { quoted: msg });
    }

    if (opt === "off" || opt === "apagar") {
      if (scope === "global" || scope === "todos") {
        db.global = false;
        writeDB(DB_FILE, db);
        return sock.sendMessage(chatId, { text: statusNotice("off", "autoread", "para todos los grupos") }, { quoted: msg });
      }
      db[chatId] = false;
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("off", "autoread") }, { quoted: msg });
    }

    return sock.sendMessage(
      chatId,
      { text: statusNotice(db[chatId] || db.global ? "state_on" : "state_off", "autoread", "en este grupo") },
      { quoted: msg }
    );
  }
};
