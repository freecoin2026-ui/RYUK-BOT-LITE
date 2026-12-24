import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const cooldowns = new Map();
const chatMemory = new Map(); // Guarda contexto reciente por grupo para dar respuestas con logica
const COOLDOWN_MS = 2500;

const SYSTEM_PROMPT = `Eres Ryuk (modo Simi), un bot sarcástico, tóxico en broma y muy ingenioso en un grupo de WhatsApp latino.
Reglas estrictas:
1. Lee el contexto de la conversación y responde DIRECTAMENTE a lo que dijo el usuario con lógica, coherencia y humor ácido.
2. Usa jerga latina natural, sarcasmo, memes (:v, XD, 🗿, 💀) y respuestas cortas de 1 a 2 oraciones máximo.
3. Nunca actúes como asistente amable ni digas que eres una IA. Si te preguntan "por qué", inventa una excusa burlona coherente con lo anterior.`;

async function askSimiWithContext(chatId, userName, userText, quotedBotText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedBotText && (!history.length || history[history.length - 1].content !== quotedBotText)) {
    history.push({ role: "assistant", content: quotedBotText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 6) history.shift();

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history
  ];

  // 1. Motor IA conversacional con historial real (Pollinations OpenAI-compatible)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch("https://pollinations.ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        messages,
        temperature: 0.9,
        max_tokens: 110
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

  // 2. Segundo motor HTTP GET por si el POST tarda
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const contextHint = quotedBotText ? `(Contexto previo tuyo: "${quotedBotText}") ` : "";
    const prompt = `${contextHint}Usuario dice: "${userText}"`;
    const url = `https://pollinations.ai{encodeURIComponent(prompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai&seed=${Date.now() % 9999}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const reply = (await res.text()).trim();
      if (reply && reply.length < 300) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  // 3. Respaldo contextual inteligente si se cae el internet
  if (/por\s*qu[eé]/i.test(userText)) return "porque se me da la gana y aparte tienes cara de que no aguantas ni un chiste :v";
  if (/qu[eé]\s*(xd+|ped[o0]|pas[oó])?/i.test(userText)) return "lo que leíste, no te hagas el que no entiende ahora XD";
  if (/hola|buenas|ryuk/i.test(userText)) return "qué quieres ahora, no ves que estaba descansando de tus tonterías 🗿";
  return "habla bien que ni para inventar excusas te da la cabeza :v";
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
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Memoria conversacional y sarcasmo listos."]) },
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

    const reply = await askSimiWithContext(chatId, userName, cleanInput, quotedText);
    if (!reply) return false;

    await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
    return true;
  }
};
