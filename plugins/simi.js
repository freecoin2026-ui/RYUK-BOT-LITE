import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const cooldowns = new Map();
const chatMemory = new Map();
const COOLDOWN_MS = 2500;

const AI_HOST = ["https://text", "pollinations", "ai"].join(".");

const SYSTEM_PROMPT = `Eres Ryuk (modo Simi), un usuario más en un grupo de WhatsApp latino. Tienes personalidad sarcástica, directa, divertida y con humor ácido.
Reglas:
1. Responde con total coherencia y lógica a CUALQUIER cosa que te pregunten o digan (preguntas reales, bromas, insultos, consejos, debates).
2. Habla como joven latino natural (puedes usar :v, XD, 🗿, bro, wacho), en 1 a 3 frases cortas y directas.
3. Nunca digas que eres una IA ni uses frases robóticas de asistente. Si alguien pide preguntar algo, respóndele con sarcasmo pero siguiéndole el rollo.`;

async function askFreeAI(chatId, userName, userText, quotedBotText = "") {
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

  // 1. Endpoint OpenAI-compatible con historial completo
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(`${AI_HOST}/openai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        messages,
        temperature: 0.85,
        max_tokens: 140
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const reply = data?.choices?.[0]?.message?.content?.trim();
      if (reply) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  // 2. Endpoint GET directo de respaldo con contexto
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const ctxLine = quotedBotText ? `(Tu mensaje anterior: "${quotedBotText}") ` : "";
    const fullPrompt = `${ctxLine}${userName} dice: ${userText}`;
    const url = `${AI_HOST}/${encodeURIComponent(fullPrompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai&seed=${Date.now() % 10000}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const reply = (await res.text()).trim();
      if (reply && !reply.startsWith("<!DOCTYPE") && reply.length < 400) {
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
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "IA conversacional libre activa para todo el grupo."]) },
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

    const reply = await askFreeAI(chatId, userName, cleanInput, quotedText);
    if (!reply) return false;

    await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
    return true;
  }
};
