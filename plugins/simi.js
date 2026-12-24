import { box, readDB, writeDB, unwrapMessage } from "../lib/security2026.js";

const DB_FILE = "simi.json";
const chatMemory = new Map();
const lastReplyTs = new Map();

const SYSTEM_PROMPT = `Eres Ryuk, un miembro real con calle, carisma y humor ácido chateando en un grupo de WhatsApp latino.
Reglas:
- Responde DIRECTAMENTE a lo que dijo el usuario con sentido común, conciencia del hilo del chat y naturalidad.
- Habla como joven real en WhatsApp: 1 sola frase corta (5 a 18 palabras), sin sonar a bot ni dar sermones.
- Si te tiran bromas, coqueteos, insultos de juego o solo te etiquetan ("oye", "@Ryuk"), contesta con ingenio y sarcasmo natural.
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

  if (txt.length > 200) {
    const cut = txt.slice(0, 200);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 25 ? cut.slice(0, p + 1) : cut.trim();
  }
  return txt;
}

async function askGroqLlama(apiKey, chatId, userName, userText, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  history.push({ role: "user", content: `${userName}: ${userText}` });
  while (history.length > 12) history.shift();

  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch("https://groq.com", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages,
        temperature: 0.85,
        max_tokens: 90
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      console.error(`[SIMI-GROQ ${res.status}]`, errTxt.slice(0, 120));
      return "";
    }

    const data = await res.json().catch(() => null);
    const reply = cleanReply(data?.choices?.[0]?.message?.content);
    if (reply) {
      history.push({ role: "assistant", content: reply });
      chatMemory.set(chatId, history);
    }
    return reply;
  } catch (e) {
    console.error("[SIMI-GROQ-ERR]", e?.message);
    return "";
  }
}

export default {
  command: "simi",
  aliases: ["simikey", "botchat"],

  async handler(sock, msg, args, { chatId, text }) {
    if (!chatId.endsWith("@g.us")) return;
    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const db = readDB(DB_FILE);

    // Configurar API Key gratuita de Groq (!simikey gsk_...)
    if (cmd === "simikey" || (args[0] || "").toLowerCase() === "key") {
      const key = cmd === "simikey" ? (args[0] || "").trim() : (args[1] || "").trim();
      if (!key.startsWith("gsk_")) {
        return sock.sendMessage(
          chatId,
          { text: box("Simi Groq Key", ["Formato invalido. Debe empezar con gsk_...", "Uso: !simikey gsk_TU_CLAVE"]) },
          { quoted: msg }
        );
      }
      db._groqKey = key;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Simi Groq Key", ["API Key guardada ✅", "Motor Llama-3.3-70B listo a maxima velocidad."]) },
        { quoted: msg }
      );
    }

    const opt = (args[0] || "").toLowerCase();
    if (opt === "on" || opt === "activar") {
      if (!db._groqKey) {
        return sock.sendMessage(
          chatId,
          { text: box("Modo Simi", ["Falta configurar tu clave gratuita de Groq.", "1. Saca una en groq.com", "2. Envia: !simikey gsk_TU_CLAVE"]) },
          { quoted: msg }
        );
      }
      db[chatId] = true;
      chatMemory.delete(chatId);
      lastReplyTs.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Modo Simi Letal", ["Estado: ACTIVADO ✅", "Motor: Llama-3.3-70B (0.4s) activo."]) },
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
        { text: box("Modo Simi Letal", ["Estado: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      { text: box("Modo Simi Letal", ["Uso: !simi on | !simi off", "Clave: !simikey gsk_...", `Actual: ${db[chatId] ? "ON ✅" : "OFF ❌"}`]) },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    const db = readDB(DB_FILE);
    if (!db[chatId] || !db._groqKey) return false;

    const stripped = text.replace(/@\d+/g, "").trim();
    const cleanInput = stripped || "Oye Ryuk, ¿qué onda?";

    const now = Date.now();
    if (now - (lastReplyTs.get(chatId) || 0) < 1000) return false;
    lastReplyTs.set(chatId, now);

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText =
      quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      "";
    const userName = msg.pushName || "Miembro";

    askGroqLlama(db._groqKey, chatId, userName, cleanInput, quotedText)
      .then(async (reply) => {
        if (reply) {
          await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});
        }
      })
      .catch(() => {});

    return false;
  }
};
