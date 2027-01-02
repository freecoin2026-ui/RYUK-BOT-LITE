import { box, getGroupRoles, isOwner, unwrapMessage, toItalic } from "../lib/security2026.js";

export default {
  command: "kick",
  aliases: ["ban", "expulsar"],
  async handler(sock, msg, args, { chatId, sender }) {
    if (!chatId.endsWith("@g.us")) return;
    const { isBotAdmin, isUserAdmin } = await getGroupRoles(sock, chatId, sender);
    if (!isUserAdmin) return;
    if (!isBotAdmin) {
      return sock.sendMessage(chatId, { text: ["Necesito ser administrador del grupo para expulsar."].map(l => toItalic(l)).join("\n") }, { quoted: msg });
    }

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const target = ctx.mentionedJid?.[0] || ctx.participant || (args[0] ? `${args[0].replace(/\D/g, "")}@s.whatsapp.net` : null);

    if (!target) {
      return sock.sendMessage(chatId, { text: ["Menciona a un usuario o responde a su mensaje.", "Ejemplo: !kick @usuario"].map(l => toItalic(l)).join("\n") }, { quoted: msg });
    }
    if (isOwner(target)) {
      return sock.sendMessage(chatId, { text: ["No se puede expulsar al Owner."].map(l => toItalic(l)).join("\n") }, { quoted: msg });
    }

    await sock.groupParticipantsUpdate(chatId, [target], "remove").catch(() => {});

    const userTag = target.split("@")[0];
    return sock.sendMessage(
      chatId,
      {
        text: `${toItalic("Se expulsó a")} @${userTag} ${toItalic("de este grupo")}.`,
        mentions: [target]
      },
      { quoted: msg }
    );
  }
};
