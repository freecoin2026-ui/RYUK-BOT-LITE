import { box, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const inFlight = new Set();
const chatMemory = new Map();

const AI_HOST = ["https://text", "pollinations", "ai"].join(".");

const SYSTEM_PROMPT = `Eres Ryuk, un miembro real chateando en un grupo de WhatsApp con amigos.
REGLAS ESTRICTAS:
1. Responde DIRECTAMENTE al tema del mensaje con lógica, sentido común y calle.
2. Si preguntan algo personal o gracioso (ej. amor, manzanas, chistes, peleas), contesta sobre ESO mismo con humor ácido o consejo de pana.
3. Escribe natural como en WhatsApp (1 sola frase corta de máximo 18 palabras).
4. PROHIBIDO roleplay, asteriscos, comillas o decir que eres una IA.`;

function cleanReply(raw = "") {
  let txt = String(raw)
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (txt.length > 150) {
    const cut = txt.slice(0, 150);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 20 ? cut.slice(0, p + 1) : cut.trim();
  }
  return txt;
}

async function fetchWithTimeout(url, options = {}, ms = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function askSmartHuman(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 8) history.shift();

  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history];

  // Ruta 1: GET openai-fast (respuesta en ~1.2s sin limites de POST)
  try {
    const ctxLine = quotedText ? `(Respondiendo a: "${quotedText}") ` : "";
    const prompt = `${ctxLine}${userName}: ${userText}`;
    const url = `${AI_HOST}/${encodeURIComponent(prompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai-fast&seed=${Date.now() % 99999}`;
    const res = await fetchWithTimeout(url, {}, 6000);
    if (res.ok) {
      const reply = cleanReply(await res.text());
      if (reply && !reply.startsWith("<!DOCTYPE")) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  // Ruta 2: POST OpenAI-compatible con historial completo
  try {
    const res = await fetchWithTimeout(
      `${AI_HOST}/openai`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai-fast",
          messages,
          temperature: 0.85,
          max_tokens: 65
        })
      },
      7500
    );
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const reply = cleanReply(data?.choices?.[0]?.message?.content);
      if (reply) {
        history.push({ role: "assistant", content: reply });
        chatMemory.set(chatId, history);
        return reply;
      }
    }
  } catch {}

  // Ruta 3: Respaldo GET modelo default
  try {
    const url = `${AI_HOST}/${encodeURIComponent(`${userName}: ${userText}`)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&seed=${Math.floor(Math.random() * 99999)}`;
    const res = await fetchWithTimeout(url, {}, 6500);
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
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Respondiendo libremente a todos en el grupo."]) },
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
    if (!cleanInput) return false;

    // Evita procesar 2 respuestas a la vez en el mismo grupo sin bloquear mensajes posteriores
    if (inFlight.has(chatId)) return false;
    inFlight.add(chatId);

    try {
      const u = unwrapMessage(msg.message);
      const ctx = u?.extendedTextMessage?.contextInfo || {};
      const quotedMsg = unwrapMessage(ctx.quotedMessage);
      const quotedText =
        quotedMsg?.conversation ||
        quotedMsg?.extendedTextMessage?.text ||
        "";

      const userName = msg.pushName || "Usuario";
      const reply = await askSmartHuman(chatId, userName, cleanInput, quotedText);
      if (!reply) return false;

      await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
      return true;
    } finally {
      inFlight.delete(chatId);
    }
  }
};
