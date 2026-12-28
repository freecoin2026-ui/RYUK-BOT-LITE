import {
  statusNotice,
  toItalic,
  toBoldItalic,
  cleanDigits,
  getGroupRoles,
  isOwner,
  readDB,
  writeDB,
  safeKickAndClean
} from "../lib/security2026.js";

const DB_FILE = "autoguard.json";
const strikesMap = new Map(); // `${chatId}:${digits}` -> { count, lastTs }
const tempMutedMap = new Map(); // `${chatId}:${digits}` -> expireTs

const STRIKE_RESET_MS = 30 * 60 * 1000; // Reinicia advertencias tras 30 min sin faltas
const TEMP_MUTE_MS = 10 * 60 * 1000;    // Silencio automatico de 10 min en 2da falta

// Patrones de toxicidad grave, acoso e insultos pesados (sin falsos positivos en charla normal)
const TOXIC_PATTERNS = [
  /\b(hij[oa]s?\s+de\s+(la\s+)?(gran\s+)?puta|hdp|hp)\b/i,
  /\b(malparid[oa]s?|gonorreas?|pirobo|careverga|comemierda|chupapinga|mamaguevo|mamahuevo)\b/i,
  /\b(matate|m[aá]tate|suic[ií]date|ojal[aá]\s+te\s+mueras|mu[eé]rete)\b/i,
  /\b(put[ao]s?\s+de\s+mierda|perra\s+de\s+mierda|basura\s+humana|escoria)\b/i,
  /\b(maric[oó]n|marica\s+de\s+mierda|joto\s+de\s+mierda|negro\s+de\s+mierda|indio\s+de\s+mierda)\b/i,
  /\b(vete\s+a\s+la\s+(gran\s+)?(puta|mierda|verga)|chupame\s+la\s+(verga|pinga))\b/i
];

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of strikesMap.entries()) {
    if (now - v.lastTs > STRIKE_RESET_MS) strikesMap.delete(k);
  }
  for (const [k, exp] of tempMutedMap.entries()) {
    if (now >= exp) tempMutedMap.delete(k);
  }
}, 60000).unref();

function isToxicMessage(text = "") {
  const clean = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
  if (!clean) return false;
  return TOXIC_PATTERNS.some((rx) => rx.test(clean));
}

export default {
  command: "autoguard",
  aliases: ["guard", "antitoxico", "moderacion"],

  async onMessage(sock, msg, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us")) return false;
    if (isOwner(sender) || isOwner(msg.key?.participantAlt || "")) return false;
    if (!readDB(DB_FILE)[chatId]) return false;

    const d1 = cleanDigits(sender);
    const d2 = cleanDigits(msg.key?.participantAlt || "");
    const userDigits = d1 || d2;
    if (!userDigits) return false;

    const key = `${chatId}:${userDigits}`;
    const now = Date.now();

    // 1. Si esta en silencio temporal activo, borra cualquier mensaje al instante
    const muteUntil = tempMutedMap.get(key) || 0;
    if (now < muteUntil) {
      sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});
      return true;
    }

    if (!text || !isToxicMessage(text)) return false;

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
    if (isUserAdmin || !isBotAdmin) return false;

    // Borrar mensaje toxico al instante
    sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});

    const prev = strikesMap.get(key);
    const count = prev && now - prev.lastTs < STRIKE_RESET_MS ? prev.count + 1 : 1;
    strikesMap.set(key, { count, lastTs: now });

    const mentionTag = `@${resolvedUserJid.split("@")[0]}`;

    // Nivel 1: Advertencia clara
    if (count === 1) {
      await sock.sendMessage(chatId, {
        text: `${toItalic("Advertencia")} ${toBoldItalic("1/2")} ${toItalic("para")} ${mentionTag}: ${toItalic("evita insultos o faltas de respeto para mantener el orden del grupo.")}`,
        mentions: [resolvedUserJid]
      }).catch(() => {});
      return true;
    }

    // Nivel 2: Silencio automatico de 10 minutos
    if (count === 2) {
      tempMutedMap.set(key, now + TEMP_MUTE_MS);
      await sock.sendMessage(chatId, {
        text: `${mentionTag} ${toItalic("fue silenciado por")} ${toBoldItalic("10 minutos")} ${toItalic("por persistir con conductas tóxicas.")}`,
        mentions: [resolvedUserJid]
      }).catch(() => {});
      return true;
    }

    // Nivel 3: Expulsion definitiva tras reincidir
    strikesMap.delete(key);
    tempMutedMap.delete(key);
    safeKickAndClean(sock, chatId, resolvedUserJid, []);
    return true;
  },

  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) return;
    const opt = (args[0] || "").toLowerCase();
    const db = readDB(DB_FILE);

    if (opt === "on" || opt === "activar") {
      db[chatId] = true;
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("on", "autoguard") }, { quoted: msg });
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("off", "autoguard") }, { quoted: msg });
    }

    return sock.sendMessage(
      chatId,
      { text: statusNotice(db[chatId] ? "state_on" : "state_off", "autoguard", "en este grupo") },
      { quoted: msg }
    );
  }
};
