import fs from "node:fs";
import path from "node:path";

export const OWNER_NUM = "593968205273";
export const OWNER_LID = "60572125130880";
export const OWNER_LINK = "https://wa.me";

const metaCache = new Map();
const META_TTL_MS = 45000;
const activeLocks = new Set();
let kickChain = Promise.resolve();

export function box(title, lines = []) {
  const body = lines.map((l) => `┃ 🍎 › ⛧ ${l}`).join("\n");
  return `╭═══❐ 「 ${title} 」\n${body}\n╰═══❐`;
}

export function cleanDigits(jid = "") {
  return String(jid).split("@")[0].split(":")[0].replace(/\D/g, "");
}

export function isOwner(jid = "") {
  const d = cleanDigits(jid);
  return d === OWNER_NUM || d === OWNER_LID;
}

export function unwrapMessage(msg) {
  if (!msg) return null;
  if (msg.ephemeralMessage?.message) return unwrapMessage(msg.ephemeralMessage.message);
  if (msg.viewOnceMessage?.message) return unwrapMessage(msg.viewOnceMessage.message);
  if (msg.viewOnceMessageV2?.message) return unwrapMessage(msg.viewOnceMessageV2.message);
  if (msg.documentWithCaptionMessage?.message) return unwrapMessage(msg.documentWithCaptionMessage.message);
  return msg;
}

const memDB = new Map();
export function readDB(file) {
  if (memDB.has(file)) return memDB.get(file);
  const full = path.join("./data", file);
  try {
    const parsed = fs.existsSync(full) ? JSON.parse(fs.readFileSync(full, "utf8")) : {};
    memDB.set(file, parsed);
    return parsed;
  } catch {
    return {};
  }
}

export function writeDB(file, data) {
  memDB.set(file, data);
  const full = path.join("./data", file);
  const tmp = `${full}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, full);
}

export function safeKickAndClean(sock, chatId, userJid, msgKeys = []) {
  const lockKey = `${chatId}:${cleanDigits(userJid) || userJid}`;
  const validKeys = msgKeys.filter(Boolean);

  // Borrado inmediato en paralelo (no bloquea la cola de expulsiones)
  if (validKeys.length) {
    Promise.allSettled(validKeys.map((k) => sock.sendMessage(chatId, { delete: k }))).catch(() => {});
  }

  // Evita expulsiones duplicadas simultaneas al mismo infractor
  if (activeLocks.has(lockKey)) return;
  activeLocks.add(lockKey);

  // Cola espaciada cada 350ms para evitar rate-limit de WhatsApp en raids masivos
  kickChain = kickChain
    .then(async () => {
      await sock.groupParticipantsUpdate(chatId, [userJid], "remove").catch(() => {});
      await new Promise((r) => setTimeout(r, 350));
    })
    .catch(() => {})
    .finally(() => {
      setTimeout(() => activeLocks.delete(lockKey), 5000);
    });
}

export async function getGroupRoles(sock, chatId, userJid) {
  try {
    let entry = metaCache.get(chatId);
    if (!entry || Date.now() - entry.ts > META_TTL_MS) {
      const meta = await sock.groupMetadata(chatId);
      if (metaCache.size > 200) metaCache.clear();
      entry = { ts: Date.now(), meta };
      metaCache.set(chatId, entry);
    }
    const meta = entry.meta;
    const botId = cleanDigits(sock.user?.id || "");
    const botLid = cleanDigits(sock.user?.lid || "");
    const userDigits = cleanDigits(userJid);

    let isBotAdmin = false;
    let isUserAdmin = isOwner(userJid);
    let resolvedUserJid = userJid;

    for (const p of meta.participants || []) {
      const pIdDigits = cleanDigits(p.id || "");
      const pPhoneDigits = cleanDigits(p.phoneNumber || "");
      const pLidDigits = cleanDigits(p.lid || "");
      const admin = p.admin === "admin" || p.admin === "superadmin";

      if (admin && ((botId && (pIdDigits === botId || pPhoneDigits === botId || pLidDigits === botId)) || (botLid && (pIdDigits === botLid || pPhoneDigits === botLid || pLidDigits === botLid)))) {
        isBotAdmin = true;
      }
      if (userDigits && (pIdDigits === userDigits || pPhoneDigits === userDigits || pLidDigits === userDigits)) {
        resolvedUserJid = p.id || userJid;
        if (admin) isUserAdmin = true;
      }
    }
    return { isBotAdmin, isUserAdmin, resolvedUserJid };
  } catch {
    return { isBotAdmin: false, isUserAdmin: isOwner(userJid), resolvedUserJid: userJid };
  }
}
