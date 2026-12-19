import { box, getGroupRoles, isOwner, readDB, writeDB } from "../lib/security2026.js";

const tracker = new Map();
const WINDOW_MS = 8000;
const MAX_STICKERS = 4;
const MAX_MSGS = 6;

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
    const db = readDB("antispam.json");
    if (!db[chatId]) return false;

    const now = Date.now();
    const key = `${chatId}:${sender}`;
    const list = (tracker.get(key) || []).filter((e) => now - e.ts < WINDOW_MS);
    list.push({ ts: now, isSticker, key: msg.key });
    tracker.set(key, list);

    const stickerCount = list.filter((e) => e.isSticker).length;
    const isFlood = stickerCount >= MAX_STICKERS || list.length >= MAX_MSGS;
    if (!isFlood) return false;

    const { isBotAdmin, isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (isUserAdmin || !isBotAdmin) {
      tracker.delete(key);
      return false;
    }

    tracker.delete(key);
    for (const item of list) {
      await sock.sendMessage(chatId, { delete: item.key }).catch(() => {});
    }
    await sock.groupParticipantsUpdate(chatId, [sender], "remove").catch(() => {});
    await sock.sendMessage(chatId, {
      text: box("Anti-Spam Activado", [
        `Infractor: @${sender.split("@")[0]}`,
        `Motivo: ${stickerCount >= MAX_STICKERS ? "Rafaga de stickers" : "Flood de mensajes"}`,
        "Accion: Limpieza y expulsion."
      ]),
      mentions: [sender]
    }).catch(() => {});
    return true;
  }
};
