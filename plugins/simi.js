import { box, cleanDigits, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const chatMemory = new Map();
const groupChains = new Map();
const pendingCount = new Map();

const sub = String.fromCharCode(116, 101, 120, 116);
const AI_HOST = `https://${sub}.pollinations.ai`;

const SYSTEM_PROMPT = `Eres Ryuk, un miembro real con mucho carisma, calle, humor negro y sarcasmo en un grupo de WhatsApp latino.
Reglas clave:
- Responde como un humano joven real de WhatsApp: corto, directo, ocurrente, sin filtros aburridos ni sermones morales.
- Si te tiran bromas, coqueteos ("puedes besarme?"), insultos de juego o preguntas locas, sígueles el juego con ingenio, burla o sarcasmo natural en 1 sola frase corta (5 a 18 palabras).
- Lee el contexto del grupo para saber quién habló y de qué se trata, pero responde siempre directo al último mensaje.
- PROHIBIDO decir que eres una IA, bot o asistente, y prohibido usar asteriscos (*accion*) o comillas.`;

function cleanReply(raw = "") {
  let txt = String(raw || "")
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .replace(/^(Ryuk|Simi|Assistant):\s*/i, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (!txt || txt.startsWith("<!DOCTYPE") || /content policy|cannot fulfill|as an ai|como modelo de lenguaje/i.test(txt)) {
    return "";
  }

  if (txt.length > 180) {
    const cut = txt.slice(0, 180);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 25 ? cut.slice(0, p + 1) : cut.trim();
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

async function queryModelPost(model, messages) {
  try {
    const res = await fetchFast(
      `${AI_HOST}/openai`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.9,
          max_tokens: 75
        })
      },
      5500
    );
    if (!res.ok) return "";
    const data = await res.json().catch(() => null);
    return cleanReply(data?.choices?.[0]?.message?.content);
  } catch {
    return "";
  }
}

async function queryModelGet(model, promptText) {
  try {
    const url = `${AI_HOST}/${encodeURIComponent(promptText)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=${model}&seed=${Math.floor(Math.random() * 999999)}`;
    const res = await fetchFast(url, {}, 5000);
    if (!res.ok) return "";
    return cleanReply(await res.text());
  } catch {
    return "";
  }
}

async function askTopTierAI(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 10) history.shift();

  const fullMessages = [{ role: "system", content: SYSTEM_PROMPT }, ...history];
  const singleTurnMessages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...(quotedText ? [{ role: "assistant", content: quotedText }] : []),
    { role: "user", content: `${userName}: ${userText}` }
  ];

  // 1. Modelo principal con contexto grupal completo (mistral / openai-fast)
  let reply = await queryModelPost("mistral", fullMessages);
  if (!reply) reply = await queryModelPost("openai-fast", fullMessages);

  // 2. Si el historial disparo filtro por un mensaje previo, reintenta limpio con solo el turno actual
  if (!reply) reply = await queryModelPost("mistral", singleTurnMessages);
  if (!reply) reply = await queryModelGet("llama", `${userName} dice: ${userText}`);
  if (!reply) reply = await queryModelGet("openai-fast", `${userName} dice: ${userText}`);

  if (reply) {
    history.push({ role: "assistant", content: reply });
    chatMemory.set(chatId, history);
    return reply;
  }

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
        { text: box("Modo Simi Pro", ["Estado: ACTIVADO ✅", "Motor multi-modelo (Mistral + Llama + GPT) activo."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      chatMemory.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi Pro", ["Estado: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      { text: box("Modo Simi Pro", ["Uso: !simi on | !simi off", `Actual: ${db[chatId] ? "ON ✅" : "OFF ❌"}`]) },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    if (!readDB(DB_FILE)[chatId]) return false;

    const cleanInput = text.replace(/@\d+/g, "").trim();
    if (!cleanInput) return false;

    const queued = pendingCount.get(chatId) || 0;
    if (queued >= 3) return false;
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
        const reply = await askTopTierAI(chatId, userName, cleanInput, quotedText);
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
