import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const groupLastReply = new Map();
const chatMemory = new Map();
const MIN_GAP_MS = 2500; // Evita que dos respuestas choquen en el mismo segundo

const AI_HOST = ["https://text", "pollinations", "ai"].join(".");

const SYSTEM_PROMPT = `Eres Ryuk, un chico real chateando en un grupo de WhatsApp con amigos.
REGLAS ESTRICTAS:
1. Lee EXACTAMENTE lo que acaba de escribir el usuario y responde directo a ese tema con sentido común, conciencia y calle.
2. Si alguien pregunta algo serio o personal (ej. "por qué mi novia no vuelve conmigo"), respóndele directo sobre eso con humor crudo o consejo real de pana, NUNCA cambies de tema ni digas "te costó encontrarme".
3. Escribe en minúsculas o normal como en WhatsApp real, 1 sola oración corta (máximo 18 palabras).
4. PROHIBIDO usar frases de bot, roleplay, asteriscos, comillas o saludos repetitivos.`;

function sanitizeHumanReply(raw = "") {
  let txt = String(raw)
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (txt.length > 140) {
    const cut = txt.slice(0, 140);
    const lastPunct = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = lastPunct > 20 ? cut.slice(0, lastPunct + 1) : cut.trim();
  }
  return txt;
}

async function askHumanChat(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 10) history.shift();

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history
  ];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    const res = await fetch(`${AI_HOST}/openai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        messages,
        temperature: 0.8,
        max_tokens: 60
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const reply = sanitizeHumanReply(data?.choices?.[0]?.message?.content?.trim());
      if (reply) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    const ctxLine = quotedText ? `(Respondiendo a: "${quotedText}") ` : "";
    const fullPrompt = `${ctxLine}${userName}: ${userText}`;
    const url = `${AI_HOST}/${encodeURIComponent(fullPrompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=mistral&seed=${Date.now() % 10000}`;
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
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Ahora participo y respondo directo a los mensajes del grupo."]) },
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

  async onMessage(sock, msg, { chatId, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    if (!readDB(DB_FILE)[chatId]) return false;

    const cleanInput = text.replace(/@\d+/g, "").trim();
    if (cleanInput.length < 2) return false;

    const now = Date.now();
    if (now - (groupLastReply.get(chatId) || 0) < MIN_GAP_MS) return false;
    groupLastReply.set(chatId, now);

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";

    const userName = msg.pushName || "Usuario";
    const reply = await askHumanChat(chatId, userName, cleanInput, quotedText);
    if (!reply) return false;

    await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
    return true;
  }
};
