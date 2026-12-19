import { box, getGroupRoles, isOwner, unwrapMessage } from "../lib/security2026.js";

export default {
  command: "kick",
  aliases: ["ban", "expulsar"],
  async handler(sock, msg, args, { chatId, sender }) {
    if (!chatId.endsWith("@g.us")) return;
    const { isBotAdmin, isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (!isUserAdmin) return;
    if (!isBotAdmin) {
      return sock.sendMessage(chatId, { text: box("Kick", ["Necesito ser administrador del grupo para expulsar."]) }, { quoted: msg });
    }

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const target = ctx.mentionedJid?.[0] || ctx.participant || (args[0] ? `${args[0].replace(/\D/g, "")}@s.whatsapp.net` : null);

    if (!target) {
      return sock.sendMessage(chatId, { text: box("Kick", ["Menciona a un usuario o responde a su mensaje.", "Ejemplo: !kick @usuario"]) }, { quoted: msg });
    }
    if (isOwner(target)) {
      return sock.sendMessage(chatId, { text: box("Kick", ["No se puede expulsar al Owner."]) }, { quoted: msg });
    }

    await sock.groupParticipantsUpdate(chatId, [target], "remove").catch(() => {});
    await sock.sendMessage(chatId, {
      text: box("Usuario Expulsado", [`Objetivo: @${target.split("@")[0]}`, `Por: @${sender.split("@")[0]}`]),
      mentions: [target, sender]
    }, { quoted: msg });
  }
};
