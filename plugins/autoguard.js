import {
  statusNotice,
  toItalic,
  toBoldItalic,
  cleanDigits,
  getGroupRoles,
  isOwner,
  readDB,
  writeDB,
  safeKickAndClean,
  unwrapMessage
} from "../lib/security2026.js";

const DB_FILE = "autoguard.json";
const strikesMap = new Map();
const tempMutedMap = new Map();

const STRIKE_RESET_MS = 30 * 60 * 1000;
const TEMP_MUTE_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;

const LEET_MAP = {
  "0": "o",
  "1": "i",
  "2": "z",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
  "@": "a",
  "$": "s",
  "!": "i",
  "+": "t"
};

// Diccionario ampliado: contenido adulto/acoso + diminutivos + disfraces + toxicidad grave
const GUARD_PATTERNS = [
  // 1. Solicitudes/intercambio de contenido adulto, packs, nopor y diminutivos
  /\b(pasen|pasa|mande[n]?|manda|busco|quien\s+(tiene|pasa|vende|rola)|intercambio\s+(de\s+)?)\s*(el\s+|los\s+|un\s+|unos\s+)?(pack|packs|packcito|packcitos|nude|nudes|nudecito|porno|nopor|noporcito|pornografia|xxx|contenido\s+adulto|contenido\s+hot|caldo|cp|videito\s+hot|videos?\s+xxx|fotito\s+(rica|hot|desnuda|sin\s+ropa))\b/i,
  /\b(grupo\s+(de\s+)?(porno|nopor|xxx|packs|nudes|hot|caliente|caldo)|link\s+(de\s+)?(porno|nopor|xxx|onlyfans|only))\b/i,
  /\b(pornhub|xvideos|xvid|xnxx|xnx|xhamster|redtube|onlyfans|stripchat|chaturbate)\b/i,

  // 2. Busqueda de mujeres / menores / acoso sexual directo o disfrazado
  /\b(alguna|algun|busco)\s+(mujer|mujercita|chica|chiquilla|nena|nenita|hembra|morra|morrita|piba|pelada|mina)\s+(para|pa|q|que|al\s+priv|privado)\s*(sex|sexting|rol\s+hot|videollamada\s+hot|llamada\s+hot|caliente|coger|follar|culea[r]?|tirar|hacer\s+cosas\s+ricas)\b/i,
  /\b(busco\s+(mujer|chica|nena|novia|amiga)\s+(caliente|hot|arrecha|bellaca|cachonda)|mande[n]?\s+foto\s+(desnuda|encuerada|en\s+pelotas|sin\s+ropa|teta|tetita|culo|culito|panocha|chocha|cuca))\b/i,
  /\b(pasen\s+numero\s+de\s+(chicas|mujeres|nenas)\s+(hot|calientes|para\s+sex))\b/i,

  // 3. Toxicidad grave, insultos pesados, variantes regionales y diminutivos ofensivos
  /\b(hij[oa]s?\s*de\s*(la\s+)?(gran\s+)?put[oa]s?|hijueput[oa]s?|hpta|hdp|hp)\b/i,
  /\b(malparid[oa]s?|malparidit[oa]s?|gonorreas?|pirobo|careverga|carechimba|comemierda|chupapinga|chupaverga|mamaguevo|mamahuevo|mmg|mmv)\b/i,
  /\b(matate|suicidate|ojala\s+te\s+mueras|muerete|ojala\s+se\s+muera)\b/i,
  /\b(put[oa]s?\s+de\s+mierda|putit[oa]s?\s+de\s+mierda|perra\s+de\s+mierda|perrita\s+de\s+mierda|basura\s+humana|escoria)\b/i,
  /\b(maricon|mariconcito|marica\s+de\s+mierda|joto\s+de\s+mierda|negro\s+de\s+mierda|indio\s+de\s+mierda|serrano\s+de\s+mierda|mono\s+de\s+mierda)\b/i,
  /\b(vete\s+a\s+la\s+(gran\s+)?(puta|mierda|verga|chucha)|chupame\s+la\s+(verga|pinga|chucha|concha)|anda\s+a\s+comer\s+mierda)\b/i
];

setInterval(() => {
  try {
    const now = Date.now();
    for (const [k, v] of strikesMap.entries()) {
      if (now - v.lastTs > STRIKE_RESET_MS) strikesMap.delete(k);
    }
    for (const [k, exp] of tempMutedMap.entries()) {
      if (now >= exp) tempMutedMap.delete(k);
    }
  } catch {}
}, 60000).unref();

function buildDetectionVariants(rawText = "") {
  const base = String(rawText || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLowerCase();

  if (!base.trim()) return [];

  // Variante 1: Limpieza normal de espacios
  const v1 = base.replace(/\s+/g, " ").trim();

  // Variante 2: Decodificacion de leetspeak (p4ck -> pack, p0rn0 -> porno, put4 -> puta) + colapso de letras repetidas (puuuuta -> puta)
  const v2 = v1
    .replace(/[0123456789@$!+]/g, (ch) => LEET_MAP[ch] || ch)
    .replace(/(.)\1{2,}/g, "$1");

  // Variante 3: Anti-separadores (p.a.c.k / p-u-t-a / h_d_p -> pack / puta / hdp)
  const v3 = v2
    .replace(/(?<=\b[a-z])[.\-_*~|/\\]+(?=[a-z]\b)/g, "")
    .replace(/\b([a-z])(?:\s+([a-z])){2,}\b/g, (m) => m.replace(/\s+/g, ""));

  return [v1, v2, v3];
}

function extractFullMessageText(msg, baseText = "") {
  const u = unwrapMessage(msg?.message);
  return [
    baseText,
    u?.conversation,
    u?.extendedTextMessage?.text,
    u?.imageMessage?.caption,
    u?.videoMessage?.caption,
    u?.documentMessage?.caption
  ]
    .filter(Boolean)
    .join(" ");
}

export default {
  command: "autoguard",
  aliases: ["guard", "antitoxico", "moderacion"],

  async onMessage(sock, msg, { chatId, sender, text }) {
    try {
      if (!chatId || !chatId.endsWith("@g.us")) return false;
      if (isOwner(sender) || isOwner(msg?.key?.participantAlt || "")) return false;
      if (!readDB(DB_FILE)[chatId]) return false;

      const d1 = cleanDigits(sender);
      const d2 = cleanDigits(msg?.key?.participantAlt || "");
      const userDigits = d1 || d2;
      if (!userDigits) return false;

      const key = `${chatId}:${userDigits}`;
      const now = Date.now();

      // 1. Silencio temporal activo: borra todo al instante
      const muteUntil = tempMutedMap.get(key) || 0;
      if (now < muteUntil) {
        sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});
        return true;
      }

      const fullText = extractFullMessageText(msg, text);
      if (!fullText) return false;

      const variants = buildDetectionVariants(fullText);
      const matched = variants.some((v) => GUARD_PATTERNS.some((rx) => rx.test(v)));
      if (!matched) return false;

      const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
      if (isUserAdmin || !isBotAdmin) return false;

      // Borra siempre el mensaje ofensivo al instante
      sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});

      if (strikesMap.size > MAX_CACHE_ENTRIES) strikesMap.clear();
      if (tempMutedMap.size > MAX_CACHE_ENTRIES) tempMutedMap.clear();

      const prev = strikesMap.get(key);
      const count = prev && now - prev.lastTs < STRIKE_RESET_MS ? prev.count + 1 : 1;
      strikesMap.set(key, { count, lastTs: now });

      const mentionTag = `@${resolvedUserJid.split("@")[0]}`;

      // Advertencia 1/2
      if (count === 1) {
        await sock.sendMessage(chatId, {
          text: `${toItalic("Advertencia")} ${toBoldItalic("1/2")} ${toItalic("para")} ${mentionTag}: ${toItalic("evita contenido inapropiado, acoso o faltas de respeto para mantener el orden del grupo.")}`,
          mentions: [resolvedUserJid]
        }).catch(() => {});
        return true;
      }

      // Advertencia 2/2 + Silencio 10 min
      if (count === 2) {
        tempMutedMap.set(key, now + TEMP_MUTE_MS);
        await sock.sendMessage(chatId, {
          text: `${toItalic("Advertencia")} ${toBoldItalic("2/2")}: ${mentionTag} ${toItalic("fue silenciado por")} ${toBoldItalic("10 minutos")}. ${toItalic("A la próxima falta será expulsado.")}`,
          mentions: [resolvedUserJid]
        }).catch(() => {});
        return true;
      }

      // 3ra falta -> Expulsion definitiva en silencio
      strikesMap.delete(key);
      tempMutedMap.delete(key);
      safeKickAndClean(sock, chatId, resolvedUserJid, []);
      return true;
    } catch {
      return false;
    }
  },

  async handler(sock, msg, args, { chatId }) {
    try {
      if (!chatId || !chatId.endsWith("@g.us")) return;
      const opt = (args[0] || "").toLowerCase();
      const db = readDB(DB_FILE);

      if (opt === "on" || opt === "activar") {
        db[chatId] = true;
        writeDB(DB_FILE, db);
        return sock.sendMessage(chatId, { text: statusNotice("on", "autoguard") }, { quoted: msg }).catch(() => {});
      }

      if (opt === "off" || opt === "apagar") {
        db[chatId] = false;
        writeDB(DB_FILE, db);
        return sock.sendMessage(chatId, { text: statusNotice("off", "autoguard") }, { quoted: msg }).catch(() => {});
      }

      return sock.sendMessage(
        chatId,
        { text: statusNotice(db[chatId] ? "state_on" : "state_off", "autoguard", "en este grupo") },
        { quoted: msg }
      ).catch(() => {});
    } catch {}
  }
};
