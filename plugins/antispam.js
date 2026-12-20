import { box, getGroupRoles, isOwner, readDB, writeDB, safeKickAndClean } from "../lib/security2026.js";

const tracker = new Map();
const WINDOW_MS = 6000;   // Ventana estricta de 6 segundos
const MAX_STICKERS = 5;   // 5 stickers en <= 6s
const MAX_MSGS = 8;       // 8 mensajes en <= 6s

setInterval(() => {
  const now = Date.now();
  for (const [k, list] of tracker.entries()) {
    const fresh = list.filter((e) => now - e.ts < WINDOW_MS * 2);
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
      return sock.sendMessage(chatId, { text: box("Anti-Spam", ["Estado: ACTIVADO ✅", "Filtro: Max 5 stickers o 8 mensajes en 6s (anti-lag)."]) }, { quoted: msg });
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

    // Usar el timestamp real del mensaje de WhatsApp evita expulsar usuarios con lag de internet
    const rawTs = Number(msg.messageTimestamp || 0);
    const msgTs = rawTs > 0 ? (rawTs > 1e12 ? rawTs : rawTs * 1000) : Date.now();
    const now = Date.now();

    // Ignorar mensajes viejos acumulados tras reconexion (> 15s de antiguedad)
    if (Math.abs(now - msgTs) > 15000) return false;

    const key = `${chatId}:${sender}`;
    const list = (tracker.get(key) || []).filter((e) => msgTs - e.ts >= 0 && msgTs - e.ts < WINDOW_MS);
    list.push({ ts: msgTs, isSticker, key: msg.key });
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
