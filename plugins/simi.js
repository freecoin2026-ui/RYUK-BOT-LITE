import { box, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const groupLocks = new Map(); // chatId -> timestamp (auto-expira a los 7s para nunca trabarse)
const chatMemory = new Map();

const sub = String.fromCharCode(116, 101, 120, 116);
const AI_HOST = `https://${sub}.pollinations.ai`;

const SYSTEM_PROMPT = `Eres Ryuk, un pana real chateando en un grupo de WhatsApp latino.
REGLAS:
1. Responde DIRECTAMENTE a lo que dijo el usuario con lógica, calle y sentido común.
2. Máximo 1 frase corta (5 a 16 palabras) en español latino natural (ej. "nada bro aquí chill", "seguro hiciste alguna cagada mano xd").
3. PROHIBIDO roleplay, asteriscos, comillas o decir que eres IA.`;

function cleanReply(raw = "") {
  let txt = String(raw || "")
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
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 18 ? cut.slice(0, p + 1) : cut.trim();
  }
  return txt;
}

async function fetchFast(url, options = {}, ms = 5500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function generateReply(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 8) history.shift();

  const ctxHint = quotedText ? `(Tu mensaje anterior: "${quotedText}") ` : "";
  const prompt = `${ctxHint}${userName}: ${userText}`;

  // Motor 1: GET openai-fast
  try {
    const url = `${AI_HOST}/${encodeURIComponent(prompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai-fast&seed=${Date.now() % 99999}`;
    const res = await fetchFast(url, {}, 5000);
    if (res.ok) {
      const reply = cleanReply(await res.text());
      if (reply && !reply.startsWith("<!DOCTYPE")) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  // Motor 2: GET modelo base
  try {
    const url = `${AI_HOST}/${encodeURIComponent(prompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&seed=${Math.floor(Math.random() * 99999)}`;
    const res = await fetchFast(url, {}, 5000);
    if (res.ok) {
      const reply = cleanReply(await res.text());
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
      groupLocks.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Modo conversacional humano listo."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      chatMemory.delete(chatId);
      groupLocks.delete(chatId);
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
    if (!cleanInput) return false;

    const now = Date.now();
    const lockTs = groupLocks.get(chatId) || 0;
    if (now - lockTs < 7000) return false;
    groupLocks.set(chatId, now);

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";
    const userName = msg.pushName || "Usuario";

    // Ejecucion asincrona en segundo plano para no bloquear antilink/antispam
    generateReply(chatId, userName, cleanInput, quotedText)
      .then(async (reply) => {
        if (reply) {
          await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        groupLocks.delete(chatId);
      });

    return false;
  }
};
