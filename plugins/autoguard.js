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
const strikesMap = new Map();
const tempMutedMap = new Map();

const STRIKE_RESET_MS = 30 * 60 * 1000;
const TEMP_MUTE_MS = 10 * 60 * 1000;

// 1. Tolerancia cero: busqueda/envio de pornografia, packs, nudes o acoso sexual -> Kick directo
const NSFW_SOLICIT_PATTERNS = [
  /\b(pasen|mande[n]?|busco|quien\s+(tiene|pasa|vende)|intercambio\s+de)\s+(pack|packs|nudes|porno|pornografia|xxx|contenido\s+adulto|caldo|cp|videos\s+xxx)\b/i,
  /\b(grupo\s+(de\s+)?(porno|xxx|packs|nudes|hot|caliente)|link\s+(de\s+)?(porno|xxx|onlyfans))\b/i,
  /\b(alguna\s+(mujer|chica|nena|hembra|morra)\s+(para|pa|q|que)\s+(sex|sexting|rol\s+hot|videollamada\s+hot|caliente|coger|follar))\b/i,
  /\b(busco\s+(mujer|chica|nena|novia)\s+(caliente|hot|para\s+sex|pa\s+coger)|mande[n]?\s+foto\s+(desnuda|encuerada|sin\s+ropa|teta|culo|panocha))\b/i,
  /\b(pornhub|xvideos|xnxx|xhamster|redtube|onlyfans\.com)\b/i
];

// 2. Toxicidad grave / insultos pesados -> Sistema progresivo (1/2 -> Mute 10m -> Kick)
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

function normalizeScanText(text = "") {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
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

    if (!text) return false;
    const clean = normalizeScanText(text);
    if (!clean) return false;

    const isNsfwOrHarass = NSFW_SOLICIT_PATTERNS.some((rx) => rx.test(clean));
    const isToxic = !isNsfwOrHarass && TOXIC_PATTERNS.some((rx) => rx.test(clean));

    if (!isNsfwOrHarass && !isToxic) return false;

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
    if (isUserAdmin || !isBotAdmin) return false;

    // 2. Tolerancia cero: contenido adulto / acoso sexual -> Borrado y expulsion directa
    if (isNsfwOrHarass) {
      strikesMap.delete(key);
      tempMutedMap.delete(key);
      safeKickAndClean(sock, chatId, resolvedUserJid, [msg.key]);
      return true;
    }

    // 3. Toxicidad / insultos -> Borrado + sistema progresivo
    sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});

    const prev = strikesMap.get(key);
    const count = prev && now - prev.lastTs < STRIKE_RESET_MS ? prev.count + 1 : 1;
    strikesMap.set(key, { count, lastTs: now });

    const mentionTag = `@${resolvedUserJid.split("@")[0]}`;

    if (count === 1) {
      await sock.sendMessage(chatId, {
        text: `${toItalic("Advertencia")} ${toBoldItalic("1/2")} ${toItalic("para")} ${mentionTag}: ${toItalic("evita insultos o faltas de respeto para mantener el orden del grupo.")}`,
        mentions: [resolvedUserJid]
      }).catch(() => {});
      return true;
    }

    if (count === 2) {
      tempMutedMap.set(key, now + TEMP_MUTE_MS);
      await sock.sendMessage(chatId, {
        text: `${mentionTag} ${toItalic("fue silenciado por")} ${toBoldItalic("10 minutos")} ${toItalic("por persistir con conductas tóxicas.")}`,
        mentions: [resolvedUserJid]
      }).catch(() => {});
      return true;
    }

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
