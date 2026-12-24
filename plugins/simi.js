import { box, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const chatMemory = new Map();
const lastReplyTs = new Map();

const P_SUB = String.fromCharCode(116, 101, 120, 116);
const P_DOM = ["pollinations", "ai"].join(".");
const API_1 = `https://${P_SUB}.${P_DOM}`;
const API_2 = ["https://api", "bk9", "dev"].join(".");
const API_3 = ["https://api", "siputzx", "my", "id"].join(".");

const SYSTEM_PROMPT = `Eres Ryuk, un chico real con calle, carisma y humor ácido chateando en un grupo de WhatsApp latino.
Reglas:
- Responde DIRECTAMENTE a lo que dijo el usuario con sentido común, conciencia del hilo del chat y naturalidad.
- Habla como joven real en WhatsApp: 1 sola frase corta (5 a 18 palabras), sin sonar a bot ni dar sermones.
- Si te tiran bromas, coqueteos o insultos de juego, sígueles el rollo con ingenio y sarcasmo natural.
- PROHIBIDO usar asteriscos (*accion*), comillas o decir que eres IA.`;

function cleanReply(raw = "") {
  let txt = String(raw || "")
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .replace(/^(Ryuk|Simi|Assistant|AI):\s*/i, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (!txt || txt.startsWith("<!DOCTYPE") || txt.startsWith("{") || /content policy|cannot fulfill|as an ai|como modelo de lenguaje|error|rate limit/i.test(txt)) {
    return "";
  }

  if (txt.length > 180) {
    const cut = txt.slice(0, 180);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 25 ? cut.slice(0, p + 1) : cut.trim();
  }
  return txt;
}

async function fetchFast(url, options = {}, ms = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function providerPollinations(prompt) {
  const url = `${API_1}/${encodeURIComponent(prompt)}?system=${encodeURIComponent(SYSTEM_PROMPT)}&model=openai-fast&seed=${Math.floor(Math.random() * 999999)}`;
  const res = await fetchFast(url, {}, 5000);
  if (!res.ok) throw new Error("p1");
  const txt = cleanReply(await res.text());
  if (!txt) throw new Error("p1_empty");
  return txt;
}

async function providerBK9(prompt) {
  const url = `${API_2}/ai/chatgpt?q=${encodeURIComponent(`${SYSTEM_PROMPT}\n\nConversacion:\n${prompt}\nRyuk:`)}`;
  const res = await fetchFast(url, {}, 5000);
  if (!res.ok) throw new Error("p2");
  const json = await res.json().catch(() => null);
  const txt = cleanReply(json?.BK9 || json?.result || json?.message);
  if (!txt) throw new Error("p2_empty");
  return txt;
}

async function providerSiputzx(prompt) {
  const url = `${API_3}/api/ai/gpt3?prompt=${encodeURIComponent(SYSTEM_PROMPT)}&content=${encodeURIComponent(prompt)}`;
  const res = await fetchFast(url, {}, 5000);
  if (!res.ok) throw new Error("p3");
  const json = await res.json().catch(() => null);
  const txt = cleanReply(json?.data || json?.result || json?.message);
  if (!txt) throw new Error("p3_empty");
  return txt;
}

async function askMegaAI(chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 10) history.shift();

  const contextBlock = history.slice(-6).map((m) => m.content).join("\n");
  const singleTurn = `${quotedText ? `Ryuk: ${quotedText}\n` : ""}${userName}: ${userText}`;

  let reply = "";
  try {
    reply = await Promise.any([
      providerPollinations(contextBlock),
      providerBK9(contextBlock),
      providerSiputzx(contextBlock)
    ]);
  } catch {
    try {
      reply = await Promise.any([
        providerPollinations(singleTurn),
        providerBK9(singleTurn),
        providerSiputzx(singleTurn)
      ]);
    } catch {}
  }

  if (reply) {
    history.push({ role: "assistant", content: reply });
    chatMemory.set(chatId, history);
  }
  return reply;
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
      lastReplyTs.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi Ultra", ["Estado: ACTIVADO ✅", "Motor paralelo triple (3 APIs simultaneas) activo."]) },
        { quoted: msg }
      );
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      chatMemory.delete(chatId);
      lastReplyTs.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi Ultra", ["Estado: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      { text: box("Modo Simi Ultra", ["Uso: !simi on | !simi off", `Actual: ${db[chatId] ? "ON ✅" : "OFF ❌"}`]) },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    if (!readDB(DB_FILE)[chatId]) return false;

    const cleanInput = text.replace(/@\d+/g, "").trim();
    if (!cleanInput) return false;

    const now = Date.now();
    if (now - (lastReplyTs.get(chatId) || 0) < 1500) return false;
    lastReplyTs.set(chatId, now);

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";
    const userName = msg.pushName || "Miembro";

    askMegaAI(chatId, userName, cleanInput, quotedText)
      .then(async (reply) => {
        if (reply) {
          await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
        }
      })
      .catch(() => {});

    return false;
  }
};
