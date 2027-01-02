import {
  box,
  cleanDigits,
  getGroupRoles,
  isOwner,
  readDB,
  writeDB,
  safeKickAndClean,
  toItalic
} from "../lib/security2026.js";

const DB_FILE = "activity.json";
const DEFAULT_DAYS = 7;
let dirty = false;

setInterval(() => {
  if (!dirty) return;
  dirty = false;
  writeDB(DB_FILE, readDB(DB_FILE));
}, 15000).unref();

function recordActivity(chatId, sender, senderAlt = "") {
  if (!chatId || !chatId.endsWith("@g.us")) return;
  const db = readDB(DB_FILE);
  if (!db[chatId]) db[chatId] = {};
  const now = Date.now();

  const d1 = cleanDigits(sender);
  const d2 = cleanDigits(senderAlt);
  if (d1) db[chatId][d1] = now;
  if (d2) db[chatId][d2] = now;
  if (sender) db[chatId][sender] = now;
  dirty = true;
}

async function findGhosts(sock, chatId, days) {
  const meta = await sock.groupMetadata(chatId);
  const db = readDB(DB_FILE)[chatId] || {};
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;

  const botId = cleanDigits(sock.user?.id || "");
  const botLid = cleanDigits(sock.user?.lid || "");

  const ghosts = [];

  for (const p of meta.participants || []) {
    const isAdmin = p.admin === "admin" || p.admin === "superadmin";
    if (isAdmin) continue;

    const pId = p.id || "";
    const dId = cleanDigits(pId);
    const dPhone = cleanDigits(p.phoneNumber || "");
    const dLid = cleanDigits(p.lid || "");

    if (isOwner(pId) || isOwner(dPhone) || isOwner(dLid)) continue;
    if ((botId && (dId === botId || dPhone === botId || dLid === botId)) ||
        (botLid && (dId === botLid || dPhone === botLid || dLid === botLid))) {
      continue;
    }

    const lastSeen = Math.max(
      Number(db[pId] || 0),
      Number(db[dId] || 0),
      Number(db[dPhone] || 0),
      Number(db[dLid] || 0)
    );

    if (lastSeen < cutoff) {
      ghosts.push({
        jid: pId,
        tag: dPhone || dId || pId.split("@")[0],
        neverSpoke: lastSeen === 0
      });
    }
  }

  return ghosts;
}

export default {
  command: "fantasmas",
  aliases: ["inactivos", "kickfantasmas", "limpiarfantasmas"],

  async onMessage(sock, msg, { chatId, sender }) {
    if (chatId.endsWith("@g.us")) {
      recordActivity(chatId, sender, msg.key?.participantAlt || "");
    }
    return false;
  },

  async handler(sock, msg, args, { chatId, text }) {
    if (!chatId.endsWith("@g.us")) return;

    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const days = Math.max(1, Math.min(365, parseInt(args[0], 10) || DEFAULT_DAYS));

    const ghosts = await findGhosts(sock, chatId, days).catch(() => []);

    if (!ghosts.length) {
      return sock.sendMessage(
        chatId,
        { text: `${toItalic(`No hay miembros inactivos (+${days} días) en este grupo`)}.` },
        { quoted: msg }
      );
    }

    // Modo expulsion masiva segura (!kickfantasmas)
    if (cmd === "kickfantasmas" || cmd === "limpiarfantasmas") {
      const { isBotAdmin } = await getGroupRoles(sock, chatId, sock.user?.id || "");
      if (!isBotAdmin) {
        return sock.sendMessage(
          chatId,
          { text: ["Necesito ser administrador del grupo para expulsar."].map(l => toItalic(l)).join("\n") },
          { quoted: msg }
        );
      }

      for (const g of ghosts) {
        safeKickAndClean(sock, chatId, g.jid, []);
      }

      return sock.sendMessage(
        chatId,
        {
          text: `${toItalic("Se inició la expulsión de")} ${ghosts.length} ${toItalic(`fantasmas (+${days} días) en este grupo`)}.`
        },
        { quoted: msg }
      );
    }

    // Modo listado (!fantasmas) con el mismo estilo limpio
    const lines = ghosts.slice(0, 60).map((g) => `@${g.jid.split("@")[0]} ${toItalic(`(${g.neverSpoke ? "0 msgs" : `+${days}d`})`)}`);
    if (ghosts.length > 60) {
      lines.push(toItalic(`...y ${ghosts.length - 60} fantasmas más.`));
    }

    const header = `${toItalic("Fantasmas detectados")} (+${days} ${toItalic("días:")} ${ghosts.length}):`;
    const footer = `${toItalic("Usa")} !kickfantasmas ${days} ${toItalic("para expulsarlos")}.`;

    return sock.sendMessage(
      chatId,
      {
        text: `${header}\n\n${lines.join("\n")}\n\n${footer}`,
        mentions: ghosts.slice(0, 60).map((g) => g.jid)
      },
      { quoted: msg }
    );
  }
};
