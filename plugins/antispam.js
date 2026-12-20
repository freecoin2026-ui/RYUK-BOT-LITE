import { box, getGroupRoles, isOwner, readDB, writeDB, safeKickAndClean, unwrapMessage } from "../lib/security2026.js";

const tracker = new Map();
const WINDOW_MS = 12000;      // Ventana de 12 segundos para detectar repeticion
const MAX_REPEAT_STICKER = 4; // Mismo sticker repetido 4 veces
const MAX_REPEAT_TEXT = 4;    // Mismo texto repetido 4 veces
const MAX_CRASH_CHARS = 2500; // Bloquea textos gigantes tipo trabas/crash
const MAX_MASS_MENTIONS = 15; // Bloquea menciones masivas (hidetag)

setInterval(() => {
  const now = Date.now();
  for (const [k, list] of tracker.entries()) {
    const fresh = list.filter((e) => now - e.ts < WINDOW_MS * 2);
    if (fresh.length) tracker.set(k, fresh);
    else tracker.delete(k);
  }
}, 30000).unref();

function getFingerprint(rawMsg, text = "") {
  const u = unwrapMessage(rawMsg);
  if (u?.stickerMessage) {
    const sha = u.stickerMessage.fileSha256;
    const hash = sha ? Buffer.from(sha).toString("base64") : "generic";
    return { type: "sticker", sig: `stk:${hash}` };
  }
  const clean = String(text || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length > 0) {
    return { type: "text", sig: `txt:${clean}`, length: text.length };
  }
  return null;
}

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
      return sock.sendMessage(
        chatId,
        { text: box("Anti-Spam", ["Estado: ACTIVADO ✅", "Filtro: Repeticion exacta (4x mismo sticker o texto) y trabas."]) },
        { quoted: msg }
      );
    }
    if (opt === "off") {
      db[chatId] = false;
      writeDB("antispam.json", db);
      return sock.sendMessage(chatId, { text: box("Anti-Spam", ["Estado: DESACTIVADO ❌"]) }, { quoted: msg });
    }
    return sock.sendMessage(
      chatId,
      { text: box("Anti-Spam", ["Uso: !antispam on / off", `Actual: ${db[chatId] ? "ON" : "OFF"}`]) },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us") || isOwner(sender)) return false;
    if (!readDB("antispam.json")[chatId]) return false;

    const u = unwrapMessage(msg.message);
    const ctx =
      u?.extendedTextMessage?.contextInfo ||
      u?.imageMessage?.contextInfo ||
      u?.videoMessage?.contextInfo ||
      u?.stickerMessage?.contextInfo ||
      {};
    const mentionCount = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid.length : 0;

    // 1. Bloqueo instantaneo de menciones masivas (hidetag) o textos traba (>2500 caracteres)
    if (mentionCount >= MAX_MASS_MENTIONS || String(text || "").length >= MAX_CRASH_CHARS) {
      const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
      if (isUserAdmin || !isBotAdmin) return false;
      safeKickAndClean(sock, chatId, resolvedUserJid, [msg.key]);
      return true;
    }

    // 2. Deteccion exacta por huella de sticker (SHA-256) o texto repetido
    const fp = getFingerprint(msg.message, text);
    if (!fp) return false;

    const rawTs = Number(msg.messageTimestamp || 0);
    const msgTs = rawTs > 0 ? (rawTs > 1e12 ? rawTs : rawTs * 1000) : Date.now();
    const now = Date.now();
    if (Math.abs(now - msgTs) > 20000) return false;

    const key = `${chatId}:${sender}`;
    const list = (tracker.get(key) || []).filter((e) => msgTs - e.ts >= 0 && msgTs - e.ts < WINDOW_MS);
    list.push({ ts: msgTs, sig: fp.sig, key: msg.key });
    tracker.set(key, list);

    const sameItems = list.filter((e) => e.sig === fp.sig);
    const limit = fp.type === "sticker" ? MAX_REPEAT_STICKER : MAX_REPEAT_TEXT;

    if (sameItems.length < limit) return false;

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
    tracker.delete(key);
    if (isUserAdmin || !isBotAdmin) return false;

    safeKickAndClean(sock, chatId, resolvedUserJid, sameItems.map((i) => i.key));
    return true;
  }
};
