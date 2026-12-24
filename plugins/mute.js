import {
  box,
  cleanDigits,
  getGroupRoles,
  isOwner,
  readDB,
  writeDB,
  unwrapMessage
} from "../lib/security2026.js";

const DB_FILE = "muted.json";

function getTargetJid(msg, args) {
  const u = unwrapMessage(msg.message);
  const ctx = u?.extendedTextMessage?.contextInfo || {};
  return (
    ctx.mentionedJid?.[0] ||
    ctx.participant ||
    (args[0] ? `${args[0].replace(/\D/g, "")}@s.whatsapp.net` : null)
  );
}

async function resolveAllIds(sock, chatId, targetJid) {
  const ids = new Set();
  const d0 = cleanDigits(targetJid);
  if (d0) ids.add(d0);
  if (targetJid) ids.add(targetJid);

  try {
    const meta = await sock.groupMetadata(chatId);
    for (const p of meta.participants || []) {
      const pId = cleanDigits(p.id || "");
      const pPhone = cleanDigits(p.phoneNumber || "");
      const pLid = cleanDigits(p.lid || "");
      if (d0 && (pId === d0 || pPhone === d0 || pLid === d0)) {
        if (p.id) ids.add(p.id);
        if (pId) ids.add(pId);
        if (pPhone) ids.add(pPhone);
        if (pLid) ids.add(pLid);
        break;
      }
    }
  } catch {}
  return Array.from(ids);
}

export default {
  command: "mute",
  aliases: ["mutear", "unmute", "desmutear", "mutelist"],

  async onMessage(sock, msg, { chatId, sender }) {
    if (!chatId.endsWith("@g.us")) return false;
    if (isOwner(sender) || isOwner(msg.key?.participantAlt || "")) return false;

    const db = readDB(DB_FILE);
    const groupMuted = db[chatId];
    if (!groupMuted || !Object.keys(groupMuted).length) return false;

    const d1 = cleanDigits(sender);
    const d2 = cleanDigits(msg.key?.participantAlt || "");

    const isMuted =
      Boolean(groupMuted[sender]) ||
      (d1 && Boolean(groupMuted[d1])) ||
      (d2 && Boolean(groupMuted[d2]));

    if (!isMuted) return false;

    // Borra al instante cualquier mensaje, sticker, audio o media del usuario muteado
    sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});
    return true;
  },

  async handler(sock, msg, args, { chatId, text }) {
    if (!chatId.endsWith("@g.us")) return;
    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const db = readDB(DB_FILE);
    if (!db[chatId]) db[chatId] = {};

    // 1. Listar muteados (!mutelist)
    if (cmd === "mutelist") {
      const entries = Object.entries(db[chatId]).filter(([, v]) => v && typeof v === "object");
      if (!entries.length) {
        return sock.sendMessage(
          chatId,
          { text: box("Muteados", ["No hay usuarios muteados en este grupo."]) },
          { quoted: msg }
        );
      }
      const list = entries.map(([, info]) => `@${info.jid.split("@")[0]}`);
      return sock.sendMessage(
        chatId,
        {
          text: box(`Muteados (${entries.length})`, list),
          mentions: entries.map(([, info]) => info.jid)
        },
        { quoted: msg }
      );
    }

    const rawTarget = getTargetJid(msg, args);
    if (!rawTarget) {
      return sock.sendMessage(
        chatId,
        { text: box("Mute", ["Menciona a un usuario o responde a su mensaje.", "Uso: !mute @usuario | !unmute @usuario"]) },
        { quoted: msg }
      );
    }

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, rawTarget);
    const allIds = await resolveAllIds(sock, chatId, resolvedUserJid);

    // 2. Desmutear (!unmute / !desmutear)
    if (cmd === "unmute" || cmd === "desmutear") {
      for (const id of allIds) delete db[chatId][id];
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        {
          text: box("Usuario Desmuteado", [
            `Usuario: @${resolvedUserJid.split("@")[0]}`,
            "Estado: Ya puede escribir nuevamente."
          ]),
          mentions: [resolvedUserJid]
        },
        { quoted: msg }
      );
    }

    // 3. Mutear (!mute / !mutear)
    const botDigits = cleanDigits(sock.user?.id || "");
    const botLidDigits = cleanDigits(sock.user?.lid || "");
    const targetDigits = cleanDigits(resolvedUserJid);

    if (
      isOwner(resolvedUserJid) ||
      isUserAdmin ||
      (botDigits && targetDigits === botDigits) ||
      (botLidDigits && targetDigits === botLidDigits)
    ) {
      return sock.sendMessage(
        chatId,
        { text: box("Mute", ["No se puede mutear al Owner, a un admin ni al bot."]) },
        { quoted: msg }
      );
    }

    if (!isBotAdmin) {
      return sock.sendMessage(
        chatId,
        { text: box("Mute", ["Necesito ser administrador del grupo para borrar mensajes."]) },
        { quoted: msg }
      );
    }

    const primaryKey = targetDigits || resolvedUserJid;
    db[chatId][primaryKey] = { jid: resolvedUserJid, ts: Date.now() };
    for (const id of allIds) {
      if (id !== primaryKey) db[chatId][id] = true;
    }
    writeDB(DB_FILE, db);

    return sock.sendMessage(
      chatId,
      {
        text: box("Usuario Muteado", [
          `Usuario: @${resolvedUserJid.split("@")[0]}`,
          "Accion: Sus mensajes seran borrados al instante."
        ]),
        mentions: [resolvedUserJid]
      },
      { quoted: msg }
    );
  }
};
