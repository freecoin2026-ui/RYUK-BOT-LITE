import {
  statusNotice,
  toItalic,
  cleanDigits,
  getGroupRoles,
  isOwner,
  readDB,
  writeDB,
  safeKickAndClean,
  unwrapMessage
} from "../lib/security2026.js";

const DB_FILE = "adminai.json";
const chatMemory = new Map();
const lastReplyTs = new Map();
const userWarnings = new Map();

const GROQ_URL = Buffer.from("aHR0cHM6Ly9hcGkuZ3JvcS5jb20vb3BlbmFpL3YxL2NoYXQvY29tcGxldGlvbnM=", "base64").toString("utf8");

const ADMIN_PROMPT = `Eres uno de los administradores reales de este grupo de WhatsApp (un chico normal y real, cero personajes ni ficción).
Cómo actúas:
- Hablas como una persona común y corriente chateando en WhatsApp: relajado, natural, con sentido común y calle.
- NUNCA menciones anime, personajes, dioses de la muerte, ni digas que eres un bot o una IA. Eres una persona real administrando el grupo.
- Tus mensajes son cortos y directos como en un chat real (1 frase de 4 a 18 palabras), sin asteriscos (*accion*) ni comillas.
- Si te preguntan algo, opinan o bromean, contestas con naturalidad, humor sano o sarcasmo ligero según el ambiente.

Moderación realista (úsalas SOLO si un miembro normal insulta pesado, falta el respeto grave o arma pelea tóxica):
- En charla normal o bromas: responde normal como cualquier admin del grupo.
- Si alguien está insultando feo o armando bardo y merece silenciarse: dile que le baje o que se calme y añade al final: [MUTE]
- Si alguien sigue insultando tras advertencia o hace raid tóxico: responde corto y añade al final: [KICK]`;

function cleanReply(raw = "") {
  let action = null;
  let txt = String(raw || "");

  if (/\[KICK\]/i.test(txt)) action = "KICK";
  else if (/\[MUTE\]/i.test(txt)) action = "MUTE";

  txt = txt
    .replace(/\[(KICK|MUTE)\]/gi, "")
    .replace(/\*[^*]+\*/g, "")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .replace(/^(Ryuk|Admin):\s*/i, "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (txt.length > 210) {
    const cut = txt.slice(0, 210);
    const p = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("?"), cut.lastIndexOf("!"));
    txt = p > 25 ? cut.slice(0, p + 1) : cut.trim();
  }
  return { text: txt, action };
}

async function askAdminBrain(apiKey, chatId, userName, userText, isTargetAdmin, quotedText = "") {
  const history = chatMemory.get(chatId) || [];
  if (quotedText && (!history.length || history[history.length - 1].content !== quotedText)) {
    history.push({ role: "assistant", content: quotedText });
  }
  const roleTag = isTargetAdmin ? "[ADMIN/OWNER]" : "[MIEMBRO]";
  history.push({ role: "user", content: `${roleTag} ${userName}: ${userText}` });
  while (history.length > 14) history.shift();

  const messages = [{ role: "system", content: ADMIN_PROMPT }, ...history];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages,
        temperature: 0.8,
        max_tokens: 95
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) { console.error("[ADMINAI-GROQ]", res.status, await res.text().catch(() => "")); return { text: "", action: null }; }
    const data = await res.json().catch(() => null);
    const parsed = cleanReply(data?.choices?.[0]?.message?.content);
    if (parsed.text) {
      history.push({ role: "assistant", content: parsed.text });
      chatMemory.set(chatId, history);
    }
    return parsed;
  } catch {
    return { text: "", action: null };
  }
}

export default {
  command: "adminai",
  aliases: ["adminkey", "personalidad"],

  async handler(sock, msg, args, { chatId, text }) {
    if (!chatId.endsWith("@g.us")) return;
    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const db = readDB(DB_FILE);

    if (cmd === "adminkey" || (args[0] || "").toLowerCase() === "key") {
      const key = cmd === "adminkey" ? (args[0] || "").trim() : (args[1] || "").trim();
      if (!key.startsWith("gsk_")) {
        return sock.sendMessage(
          chatId,
          { text: toItalic('Clave inválida. Debe empezar con "gsk_...". Uso: !adminkey gsk_TU_CLAVE') },
          { quoted: msg }
        );
      }
      db._groqKey = key;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: statusNotice("on", "adminkey", "en este grupo") },
        { quoted: msg }
      );
    }

    const opt = (args[0] || "").toLowerCase();
    if (opt === "on" || opt === "activar") {
      if (!db._groqKey) {
        return sock.sendMessage(
          chatId,
          { text: toItalic('Falta configurar tu clave gratuita de Groq. Usa: !adminkey gsk_TU_CLAVE') },
          { quoted: msg }
        );
      }
      db[chatId] = true;
      chatMemory.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("on", "adminai") }, { quoted: msg });
    }

    if (opt === "off" || opt === "apagar") {
      db[chatId] = false;
      chatMemory.delete(chatId);
      writeDB(DB_FILE, db);
      return sock.sendMessage(chatId, { text: statusNotice("off", "adminai") }, { quoted: msg });
    }

    return sock.sendMessage(
      chatId,
      { text: statusNotice(db[chatId] ? "state_on" : "state_off", "adminai", "en este grupo") },
      { quoted: msg }
    );
  },

  async onMessage(sock, msg, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us") || !text || text.startsWith("!")) return false;
    const db = readDB(DB_FILE);
    if (!db[chatId] || !db._groqKey) return false;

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
    const callsAdmin = /\b(ryuk|admin|admins|moderador)\b/i.test(text);
    const isToxicOrConflict = /\b(puto|puta|mierda|estupido|idiota|imbecil|basura|perra|malparido|gonorrea|matate|pendejo|verga|hijo de puta|hdp)\b/i.test(text);

    if (!isReplyingToBot && !isMentioningBot && !callsAdmin && !isToxicOrConflict) {
      const h = chatMemory.get(chatId) || [];
      h.push({ role: "user", content: `${msg.pushName || "Miembro"}: ${text.slice(0, 120)}` });
      while (h.length > 14) h.shift();
      chatMemory.set(chatId, h);
      return false;
    }

    const now = Date.now();
    if (now - (lastReplyTs.get(chatId) || 0) < 2000) return false;
    lastReplyTs.set(chatId, now);

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, sender);
    const targetProtected = isOwner(sender) || isOwner(msg.key?.participantAlt || "") || isUserAdmin;

    const quotedMsg = unwrapMessage(ctx.quotedMessage);
    const quotedText = quotedMsg?.conversation || quotedMsg?.extendedTextMessage?.text || "";
    const cleanInput = text.replace(/@\d+/g, "").trim() || "Oye";
    const userName = msg.pushName || "Miembro";

    askAdminBrain(db._groqKey, chatId, userName, cleanInput, targetProtected, quotedText)
      .then(async ({ text: reply, action }) => {
        if (!reply) return;
        await sock.sendMessage(chatId, { text: reply }, { quoted: msg }).catch(() => {});

        if (!targetProtected && isBotAdmin && action) {
          const warnKey = `${chatId}:${cleanDigits(resolvedUserJid)}`;
          const warns = (userWarnings.get(warnKey) || 0) + 1;
          userWarnings.set(warnKey, warns);

          if (action === "KICK" && warns >= 2) {
            userWarnings.delete(warnKey);
            safeKickAndClean(sock, chatId, resolvedUserJid, [msg.key]);
          } else if (action === "MUTE" || action === "KICK") {
            const mutedDb = readDB("muted.json");
            if (!mutedDb[chatId]) mutedDb[chatId] = {};
            const d = cleanDigits(resolvedUserJid);
            mutedDb[chatId][d || resolvedUserJid] = { jid: resolvedUserJid, ts: Date.now() };
            if (resolvedUserJid) mutedDb[chatId][resolvedUserJid] = true;
            writeDB("muted.json", mutedDb);
          }
        }
      })
      .catch(() => {});

    return false;
  }
};
