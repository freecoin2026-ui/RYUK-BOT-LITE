import { box, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const chatMemory = new Map();
const groupChains = new Map();
const pendingCount = new Map();

const sub = String.fromCharCode(116, 101, 120, 116);
const AI_HOST = `https://${sub}.pollinations.ai`;

const SYSTEM_PROMPT = `Eres Ryuk, un integrante real con criterio propio dentro de un grupo de WhatsApp en español.
Cómo debes pensar y responder:
- Tienes conciencia del contexto: lees el historial reciente del grupo, sabes quién dijo cada cosa y respondes al tema real con inteligencia, sentido común y personalidad auténtica.
- Habla como una persona joven de verdad en WhatsApp (natural, directo, con humor o sarcasmo cuando encaja, pero coherente con la conversación).
- Mantén tus mensajes cortos y naturales (1 a 2 frases máximo), sin sonar robótico, sin narrar acciones con asteriscos y sin repetir saludos ni frases hechas.
- Nunca menciones que eres un bot, una IA ni un modelo de lenguaje.`;

function cleanReply(raw = "") {
  let txt = String(raw || "")
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .replace(/^Ryuk:\s*/i, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (txt.length > 220) {
    const cut = txt.slice(0, 220);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 30 ? cut.slice(0, p + 1) : cut.trim();
  }
  return txt;
}

async function fetchFast(url, options = {}, ms = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function askConsciousAI(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 12) history.shift();

  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history];

  // 1. POST conversacional con historial completo multi-usuario
  try {
    const res = await fetchFast(
      `${AI_HOST}/openai`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai-fast",
          messages,
          temperature: 0.85,
          max_tokens: 90
        })
      },
      6500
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

  // 2. Respaldo GET con resumen del contexto reciente
  try {
    const recent = history.slice(-4).map((m) => m.content).join(" | ");
    const url = `${AI_HOST}/${encodeURIComponent(recent)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai-fast&seed=${Date.now() % 99999}`;
    const res = await fetchFast(url, {}, 5500);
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
        { text: box("Modo Simi", ["Estado: ACTIVADO ✅", "Conciencia grupal y memoria de conversacion activas."]) },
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

    const queued = pendingCount.get(chatId) || 0;
    if (queued >= 2) return false;
    pendingCount.set(chatId, queued + 1);

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";
    const userName = msg.pushName || "Miembro";

    const prevChain = groupChains.get(chatId) || Promise.resolve();
    const nextChain = prevChain
      .then(async () => {
        const reply = await askConsciousAI(chatId, userName, cleanInput, quotedText);
        if (reply) {
          await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        const left = (pendingCount.get(chatId) || 1) - 1;
        if (left <= 0) pendingCount.delete(chatId);
        else pendingCount.set(chatId, left);
      });

    groupChains.set(chatId, nextChain);
    return false;
  }
};
