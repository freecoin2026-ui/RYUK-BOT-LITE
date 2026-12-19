import fs from "node:fs";
import path from "node:path";

export const OWNER_NUM = "593968205273";
export const OWNER_LID = "60572125130880";
export const OWNER_LINK = "https://wa.me";

export function box(title, lines = []) {
  const body = lines.map((l) => `┃ 🍎 › ⛤ ${l}`).join("\n");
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

export function readDB(file, fallback = {}) {
  const full = path.join("/root/RYUK-BOT/data", file);
  try {
    if (!fs.existsSync(full)) return fallback;
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeDB(file, data) {
  const full = path.join("/root/RYUK-BOT/data", file);
  const tmp = `${full}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, full);
}

export async function getGroupRoles(sock, chatId, userJid) {
  try {
    const meta = await sock.groupMetadata(chatId);
    const botId = cleanDigits(sock.user?.id || "");
    const botLid = cleanDigits(sock.user?.lid || "");
    const userDigits = cleanDigits(userJid);

    let isBotAdmin = false;
    let isUserAdmin = isOwner(userJid);

    for (const p of meta.participants || []) {
      const pNum = cleanDigits(p.id || p.phoneNumber || "");
      const pLid = cleanDigits(p.lid || "");
      const admin = p.admin === "admin" || p.admin === "superadmin";

      if (admin && ((botId && (pNum === botId || pLid === botId)) || (botLid && (pNum === botLid || pLid === botLid)))) {
        isBotAdmin = true;
      }
      if (admin && userDigits && (pNum === userDigits || pLid === userDigits)) {
        isUserAdmin = true;
      }
    }
    return { isBotAdmin, isUserAdmin, meta };
  } catch {
    return { isBotAdmin: false, isUserAdmin: isOwner(userJid), meta: null };
  }
}
