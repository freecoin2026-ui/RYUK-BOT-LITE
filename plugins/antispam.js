import { box, getGroupRoles, isOwner, readDB, writeDB, safeKickAndClean } from "../lib/security2026.js";

const tracker = new Map();
const WINDOW_MS = 8000;
const MAX_STICKERS = 4;
const MAX_MSGS = 6;

// Recoleccion periodica de memoria para evitar crecimiento infinito en grupos activos
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of tracker.entries()) {
    const fresh = list.filter((e) => now - e.ts < WINDOW_MS);
    if (fresh.length) tracker.set(k, fresh);
    else tracker.delete(k);
  }
}, 30000).unref();

export default {
  command: "antispam",
  aliases: ["as"],
  async handler(sock, msg, args, { chatId, sender }) {
    if (!chatId.endsWith("@g.us")) return;
    const { isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (!isUserAdmin) return;

    const opt = (args[0] || "").toLowerCase();
    const db = readDB("antispam.json");
    if (opt === "on") {
      db[chatId] = true;
      writeDB("antispam.json", db);
      return sock.sendMessage(chatId, { text: box("Anti-Spam", ["Estado: ACTIVADO ✅", "Filtro: Max 4 stickers o 6 mensajes en 8s."]) }, { quoted: msg });
    }
    if (opt === "off") {
      db[chatId] = false;
      writeDB("antispam.json", db);
      return sock.sendMessage(chatId, { text: box("Anti-Spam", ["Estado: DESACTIVADO ❌"]) }, { quoted: msg });
    }
    return sock.sendMessage(chatId, { text: box("Anti-Spam", ["Uso: !antispam on / off", `Actual: ${db[chatId] ? "ON" : "OFF"}`]) }, { quoted: msg });
  },

  async onMessage(sock, msg, { chatId, sender, isSticker }) {
    if (!chatId.endsWith("@g.us") || isOwner(sender)) return false;
    if (!readDB("antispam.json")[chatId]) return false;

    const now = Date.now();
    const key = `${chatId}:${sender}`;
    const list = (tracker.get(key) || []).filter((e) => now - e.ts < WINDOW_MS);
    list.push({ ts: now, isSticker, key: msg.key });
    tracker.set(key, list);

    const stickerCount = list.filter((e) => e.isSticker).length;
    if (stickerCount < MAX_STICKERS && list.length < MAX_MSGS) return false;

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
    tracker.delete(key);
    if (isUserAdmin || !isBotAdmin) return false;

    safeKickAndClean(sock, chatId, resolvedUserJid, list.map((i) => i.key));
    return true;
  }
};
