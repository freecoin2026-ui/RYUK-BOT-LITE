import { box, getGroupRoles, isOwner, readDB, writeDB } from "../lib/security2026.js";

const LINK_REGEX = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/|discord\.gg\/)/i;

export default {
  command: "antilink",
  aliases: ["al"],
  async handler(sock, msg, args, { chatId, sender }) {
    if (!chatId.endsWith("@g.us")) return;
    const { isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (!isUserAdmin) return;

    const opt = (args[0] || "").toLowerCase();
    const db = readDB("antilink.json");
    if (opt === "on") {
      db[chatId] = true;
      writeDB("antilink.json", db);
      return sock.sendMessage(chatId, { text: box("Anti-Link", ["Estado: ACTIVADO ✅", "Todo enlace no autorizado sera eliminado + expulsion."]) }, { quoted: msg });
    }
    if (opt === "off") {
      db[chatId] = false;
      writeDB("antilink.json", db);
      return sock.sendMessage(chatId, { text: box("Anti-Link", ["Estado: DESACTIVADO ❌"]) }, { quoted: msg });
    }
    return sock.sendMessage(chatId, { text: box("Anti-Link", ["Uso: !antilink on / off", `Actual: ${db[chatId] ? "ON" : "OFF"}`]) }, { quoted: msg });
  },

  async onMessage(sock, msg, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us") || !text || isOwner(sender)) return false;
    const db = readDB("antilink.json");
    if (!db[chatId]) return false;
    if (!LINK_REGEX.test(text)) return false;

    const { isBotAdmin, isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (isUserAdmin || !isBotAdmin) return false;

    await sock.sendMessage(chatId, { delete: msg.key }).catch(() => {});
    await sock.groupParticipantsUpdate(chatId, [sender], "remove").catch(() => {});
    await sock.sendMessage(chatId, {
      text: box("Anti-Link Activado", [`Infractor: @${sender.split("@")[0]}`, "Accion: Mensaje eliminado y expulsado."]),
      mentions: [sender]
    }).catch(() => {});
    return true;
  }
};
