import { box, readDB, writeDB } from "../lib/security2026.js";

const DB_FILE = "autoread.json";

export default {
  command: "autoread",
  aliases: ["visto", "autovisto"],

  async onMessage(sock, msg, { chatId }) {
    // Exclusivo para grupos (@g.us), nunca en chats privados
    if (!chatId || !chatId.endsWith("@g.us") || msg.key?.fromMe) return false;
    const db = readDB(DB_FILE);

    const enabled = Boolean(db.global) || Boolean(db[chatId]);
    if (!enabled) return false;

    sock.readMessages([msg.key]).catch(() => {});
    return false;
  },

  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) {
      return sock.sendMessage(
        chatId,
        { text: box("Auto-Read", ["Este comando funciona solo en grupos."]) },
        { quoted: msg }
      );
    }

    const opt = (args[0] || "").toLowerCase();
    const scope = (args[1] || "").toLowerCase();
    const db = readDB(DB_FILE);

    if (opt === "on" || opt === "activar") {
      if (scope === "global" || scope === "todos") {
        db.global = true;
        writeDB(DB_FILE, db);
        return sock.sendMessage(
          chatId,
          { text: box("Auto-Read Grupos", ["Estado Global: ACTIVADO ✅", "Marcara como leidos todos los grupos activos."]) },
          { quoted: msg }
        );
      }
      db[chatId] = true;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Auto-Read Grupos", ["Estado en este grupo: ACTIVADO ✅", "Mensajes marcados como leidos al instante."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      if (scope === "global" || scope === "todos") {
        db.global = false;
        writeDB(DB_FILE, db);
        return sock.sendMessage(
          chatId,
          { text: box("Auto-Read Grupos", ["Estado Global: DESACTIVADO ❌"]) },
          { quoted: msg }
        );
      }
      db[chatId] = false;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Auto-Read Grupos", ["Estado en este grupo: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      {
        text: box("Auto-Read Grupos", [
          `Grupo actual: ${db[chatId] ? "ON ✅" : "OFF ❌"}`,
          `Todos los grupos: ${db.global ? "ON ✅" : "OFF ❌"}`,
          "Uso: !autoread on | !autoread off",
          "Todos los grupos: !autoread on global | !autoread off global"
        ])
      },
      { quoted: msg }
    );
  }
};
