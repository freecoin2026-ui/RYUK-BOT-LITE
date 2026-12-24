import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const cooldowns = new Map();
const chatMemory = new Map();
const COOLDOWN_MS = 2000;

const AI_HOST = ["https://text", "pollinations", "ai"].join(".");

const SYSTEM_PROMPT = `Eres un chico real en un grupo de WhatsApp latino (te dicen Ryuk).
REGLAS OBLIGATORIAS:
- Responde como una persona real chateando en WhatsApp: MAXIMO 1 frase corta (entre 4 y 18 palabras).
- PROHIBIDO hacer roleplay, narrar acciones (nada de "levanté la vista", "fruncí el ceño", asteriscos ni comillas).
- PROHIBIDO presentarte como personaje de anime o decir "soy Ryuk el dios de la muerte".
- Sé súper consciente, directo, natural, con humor ácido/sarcástico real y jerga cotidiana (bro, mano, xd, :v, qué fue, hablá).
- Responde exactamente al punto de lo que te dicen sin rodeos.`;

function sanitizeHumanReply(raw = "") {
  let txt = String(raw)
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(levant[eé]|frunc[ií]|me apoy[eé]|pas[eé]|suspir[eé]|mir[eé])/i.test(l))
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (txt.length > 145) {
    const cut = txt.slice(0, 145);
    const lastPunct = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = lastPunct > 25 ? cut.slice(0, lastPunct + 1) : cut.trim();
  }
  return txt;
}

async function askHumanChat(chatId, userName, userText, quotedBotText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedBotText && (!history.length || history[history.length - 1].content !== quotedBotText)) {
    history.push({ role: "assistant", content: quotedBotText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 8) history.shift();

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history
  ];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${AI_HOST}/openai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        messages,
        temperature: 0.75,
        max_tokens: 55
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const rawReply = data?.choices?.[0]?.message?.content?.trim();
      const reply = sanitizeHumanReply(rawReply);
      if (reply) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const ctxLine = quotedBotText ? `(Dijiste antes: "${quotedBotText}") ` : "";
    const fullPrompt = `${ctxLine}${userName} dice: ${userText}`;
    const url = `${AI_HOST}/${encodeURIComponent(fullPrompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai&seed=${Date.now() % 10000}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const reply = sanitizeHumanReply(await res.text());
      if (reply && !reply.startsWith("<!DOCTYPE")) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  return null;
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
      chatMemory.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Respuestas cortas y naturales listas."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      chatMemory.delete(chatId);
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

    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";

    const userName = msg.pushName || "Usuario";
    const cleanInput = text.replace(/^(ryuk|simi)[:,]?\s*/i, "").replace(/@\d+/g, "").trim() || text;

    const reply = await askHumanChat(chatId, userName, cleanInput, quotedText);
    if (!reply) return false;

    await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
    return true;
  }
};
