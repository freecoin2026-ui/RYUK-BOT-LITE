import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const cooldowns = new Map();
const COOLDOWN_MS = 3000;

async function askSimiToxic(promptText) {
  const cleanPrompt = String(promptText || "").slice(0, 280).trim();
  if (!cleanPrompt) return null;

  // 1. Motor principal: SimSimi API en español
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const body = new URLSearchParams({ text: cleanPrompt, lc: "es" });
    const res = await fetch("https://simsimi.vn", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.message && !/simsimi/i.test(data.message)) {
        return String(data.message).trim();
      }
    }
  } catch {}

  // 2. Respaldo inteligente: personalidad sarcástica/tóxica corta en español
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const sys = "Eres Simi/Ryuk en un grupo de WhatsApp latino. Responde en 1 o 2 frases cortas, con humor negro, sarcasmo y jerga latina (como 'pedazo de alcornoque', 'niño rata', ':v', 'XD'), sin ser formal ni asistente.";
    const url = `https://pollinations.ai{encodeURIComponent(cleanPrompt)}?system=${encodeURIComponent(sys)}&model=openai`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const reply = (await res.text()).trim();
      if (reply && reply.length < 320) return reply;
    }
  } catch {}

  const fallbacks = [
    "ay ya empezó la envidiosa, seguí soñando XD",
    "tremenda estupidez acabas de soltar pedazo de alcornoque 🗿",
    "ni en tus mejores sueños te van a tomar en cuenta :v",
    "cállate un rato que me da sueño leerte"
  ];
  return fallbacks[Math.floor(Math.random() * fallbacks.length)];
}

export default {
  command: "simi",
  aliases: ["botchat", "toxica"],

  async handler(sock, msg, args, { chatId }) {
    if (!chatId.endsWith("@g.us")) return;
    const opt = (args[0] || "").toLowerCase();
    const db = readDB(DB_FILE);

    if (opt === "on" || opt === "activar") {
      db[chatId] = true;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Responde a mis mensajes o escribe 'ryuk <texto>' para hablar."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi", ["Estado: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      { text: box("Modo Simi", ["Uso: !simi on | !simi off", `Actual: ${db[chatId] ? "ON ✅" : "OFF ❌"}`]) },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    if (!readDB(DB_FILE)[chatId]) return false;

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedParticipant = cleanDigits(ctx.participant || "");
    const botDigits = cleanDigits(sock.user?.id || "");
    const botLidDigits = cleanDigits(sock.user?.lid || "");

    const mentioned = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid.map(cleanDigits) : [];
    const isReplyingToBot =
      quotedParticipant &&
      ((botDigits && quotedParticipant === botDigits) || (botLidDigits && quotedParticipant === botLidDigits));
    const isMentioningBot =
      (botDigits && mentioned.includes(botDigits)) || (botLidDigits && mentioned.includes(botLidDigits));
    const startsWithName = /^(ryuk|simi)\b/i.test(text);

    if (!isReplyingToBot && !isMentioningBot && !startsWithName) return false;

    const now = Date.now();
    const key = `${chatId}:${sender}`;
    if (now - (cooldowns.get(key) || 0) < COOLDOWN_MS) return false;
    cooldowns.set(key, now);

    const cleanInput = text.replace(/^(ryuk|simi)[:,]?\s*/i, "").replace(/@\d+/g, "").trim() || text;
    const reply = await askSimiToxic(cleanInput);
    if (!reply) return false;

    await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
    return true;
  }
};
