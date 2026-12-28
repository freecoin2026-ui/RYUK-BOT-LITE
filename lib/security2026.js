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

const SANS_ITALIC_MAP = {
  A:"𝘈",B:"𝘉",C:"𝘊",D:"𝘋",E:"𝘌",F:"𝘍",G:"𝘎",H:"𝘏",I:"𝘐",J:"𝘑",K:"𝘒",L:"𝘓",M:"𝘔",
  N:"𝘕",O:"𝘖",P:"𝘗",Q:"𝘘",R:"𝘙",S:"𝘚",T:"𝘛",U:"𝘜",V:"𝘝",W:"𝘞",X:"𝘟",Y:"𝘠",Z:"𝘡",
  a:"𝘢",b:"𝘣",c:"𝘤",d:"𝘥",e:"𝘦",f:"𝘧",g:"𝘨",h:"𝘩",i:"𝘪",j:"𝘫",k:"𝘬",l:"𝘭",m:"𝘮",
  n:"𝘯",o:"𝘰",p:"𝘱",q:"𝘲",r:"𝘳",s:"𝘴",t:"𝘵",u:"𝘶",v:"𝘷",w:"𝘸",x:"𝘹",y:"𝘺",z:"𝘻"
};
const SANS_BOLD_ITALIC_MAP = {
  A:"𝘼",B:"𝘽",C:"𝘾",D:"𝘿",E:"𝙀",F:"𝙁",G:"𝙂",H:"𝙃",I:"𝙄",J:"𝙅",K:"𝙆",L:"𝙇",M:"𝙈",
  N:"𝙉",O:"𝙊",P:"𝙋",Q:"𝙌",R:"𝙍",S:"𝙎",T:"𝙏",U:"𝙐",V:"𝙑",W:"𝙒",X:"𝙓",Y:"𝙔",Z:"𝙕",
  a:"𝙖",b:"𝙗",c:"𝙘",d:"𝙙",e:"𝙚",f:"𝙛",g:"𝙜",h:"𝙝",i:"𝙞",j:"𝙟",k:"𝙠",l:"𝙡",m:"𝙢",
  n:"𝙣",o:"𝙤",p:"𝙥",q:"𝙦",r:"𝙧",s:"𝙨",t:"𝙩",u:"𝙪",v:"𝙫",w:"𝙬",x:"𝙭",y:"𝙮",z:"𝙯"
};
export function toItalic(str = "") {
  return String(str).split("").map((c) => SANS_ITALIC_MAP[c] || c).join("");
}
export function toBoldItalic(str = "") {
  return String(str).split("").map((c) => SANS_BOLD_ITALIC_MAP[c] || c).join("");
}
export function statusNotice(action, featureName, scopeText = "para este grupo") {
  const actMap = {
    on: "Se activó",
    off: "Se desactivó",
    state_on: "El estado actual de",
    state_off: "El estado actual de"
  };
  if (action === "state_on" || action === "state_off") {
    const st = action === "state_on" ? toBoldItalic("activado") : toBoldItalic("desactivado");
    return `${toItalic(actMap[action])} "${toBoldItalic(featureName)}" ${toItalic(scopeText + " es:")} ${st}.`;
  }
  return `${toItalic(actMap[action] || action)} "${toBoldItalic(featureName)}" ${toItalic(scopeText)}.`;
}
