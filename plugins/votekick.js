import {
  box,
  cleanDigits,
  getGroupRoles,
  isOwner,
  safeKickAndClean,
  unwrapMessage
} from "../lib/security2026.js";

const activePolls = new Map();
const userCooldowns = new Map();

const VOTE_DURATION_MS = 120_000; // 120 segundos (2 minutos)
const USER_COOLDOWN_MS = 180_000; // 3 minutos de espera por usuario

function calcRequiredVotes(participantCount = 15) {
  if (participantCount < 15) return 4;
  if (participantCount <= 35) return 5;
  if (participantCount <= 65) return 7;
  return 9;
}

export default {
  command: "votekick",
  aliases: ["vk", "votar", "si", "cancelvoto"],

  async handler(sock, msg, args, { chatId, sender, text }) {
    if (!chatId.endsWith("@g.us")) return;

    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const senderDigits = cleanDigits(sender);
    const senderAltDigits = cleanDigits(msg.key?.participantAlt || "");
    const voterKey = senderDigits || senderAltDigits || sender;

    // 1. Cancelacion rapida por Owner o Admin
    if (cmd === "cancelvoto") {
      const poll = activePolls.get(chatId);
      if (!poll) return;
      const { isUserAdmin } = await getGroupRoles(sock, chatId, sender);
      if (!isUserAdmin && !isOwner(sender)) return;
      clearTimeout(poll.timer);
      activePolls.delete(chatId);
      return sock.sendMessage(
        chatId,
        { text: box("Votacion Cancelada", ["Un administrador detuvo la votacion."]) },
        { quoted: msg }
      );
    }

    // 2. Sumar voto (!votar o !si)
    if (cmd === "votar" || cmd === "si") {
      const poll = activePolls.get(chatId);
      if (!poll) return;

      if (voterKey === poll.targetDigits) return;
      if (poll.voters.has(voterKey)) return;

      poll.voters.add(voterKey);
      const count = poll.voters.size;

      if (count >= poll.required) {
        clearTimeout(poll.timer);
        activePolls.delete(chatId);
        safeKickAndClean(sock, chatId, poll.targetJid, []);
        return sock.sendMessage(chatId, {
          text: box("Votacion Aprobada", [
            `Expulsado: @${poll.targetJid.split("@")[0]}`,
            `Votos alcanzados: ${count}/${poll.required}`,
            "Accion: Expulsion ejecutada."
          ]),
          mentions: [poll.targetJid]
        });
      }

      return sock.sendMessage(
        chatId,
        {
          text: box("Voto Registrado", [
            `Objetivo: @${poll.targetJid.split("@")[0]}`,
            `Progreso: ${count}/${poll.required} votos`,
            "Escribe !votar para apoyar."
          ]),
          mentions: [poll.targetJid]
        },
        { quoted: msg }
      );
    }

    // 3. Iniciar nueva votacion (!votekick @usuario o respondiendo)
    if (activePolls.has(chatId)) {
      const current = activePolls.get(chatId);
      return sock.sendMessage(
        chatId,
        {
          text: box("Votacion en Curso", [
            `Objetivo actual: @${current.targetJid.split("@")[0]}`,
            `Votos: ${current.voters.size}/${current.required}`,
            "Escribe !votar para sumar tu voto."
          ]),
          mentions: [current.targetJid]
        },
        { quoted: msg }
      );
    }

    const lastStart = userCooldowns.get(`${chatId}:${voterKey}`) || 0;
    if (!isOwner(sender) && Date.now() - lastStart < USER_COOLDOWN_MS) {
      const waitSec = Math.ceil((USER_COOLDOWN_MS - (Date.now() - lastStart)) / 1000);
      return sock.sendMessage(
        chatId,
        { text: box("Cooldown", [`Espera ${waitSec}s antes de abrir otra votacion.`]) },
        { quoted: msg }
      );
    }

    const u = unwrapMessage(msg.message);
    const ctx = u?.extendedTextMessage?.contextInfo || {};
    const rawTarget =
      ctx.mentionedJid?.[0] ||
      ctx.participant ||
      (args[0] ? `${args[0].replace(/\D/g, "")}@s.whatsapp.net` : null);

    if (!rawTarget) {
      return sock.sendMessage(
        chatId,
        { text: box("VoteKick", ["Menciona a un usuario o responde a su mensaje.", "Uso: !votekick @usuario"]) },
        { quoted: msg }
      );
    }

    const botDigits = cleanDigits(sock.user?.id || "");
    const botLidDigits = cleanDigits(sock.user?.lid || "");
    const rawDigits = cleanDigits(rawTarget);

    if (
      isOwner(rawTarget) ||
      (botDigits && rawDigits === botDigits) ||
      (botLidDigits && rawDigits === botLidDigits)
    ) {
      return sock.sendMessage(
        chatId,
        { text: box("VoteKick", ["No se puede abrir votacion contra el Owner ni el bot."]) },
        { quoted: msg }
      );
    }

    const { isBotAdmin, isUserAdmin, resolvedUserJid } = await getGroupRoles(sock, chatId, rawTarget);
    if (isUserAdmin) {
      return sock.sendMessage(
        chatId,
        { text: box("VoteKick", ["No se puede expulsar a un administrador del grupo."]) },
        { quoted: msg }
      );
    }
    if (!isBotAdmin) {
      return sock.sendMessage(
        chatId,
        { text: box("VoteKick", ["Necesito ser administrador del grupo para ejecutar expulsiones."]) },
        { quoted: msg }
      );
    }

    let memberCount = 15;
    try {
      const meta = await sock.groupMetadata(chatId);
      memberCount = meta.participants?.length || 15;
    } catch {}

    const required = calcRequiredVotes(memberCount);
    const targetDigits = cleanDigits(resolvedUserJid) || rawDigits;
    const voters = new Set([voterKey]);

    userCooldowns.set(`${chatId}:${voterKey}`, Date.now());

    const timer = setTimeout(() => {
      if (!activePolls.has(chatId)) return;
      activePolls.delete(chatId);
      sock.sendMessage(chatId, {
        text: box("Votacion Expirada", [
          `Objetivo: @${resolvedUserJid.split("@")[0]}`,
          "No se alcanzaron los votos necesarios en 2 minutos."
        ]),
        mentions: [resolvedUserJid]
      }).catch(() => {});
    }, VOTE_DURATION_MS);
    if (typeof timer.unref === "function") timer.unref();

    activePolls.set(chatId, {
      targetJid: resolvedUserJid,
      targetDigits,
      voters,
      required,
      timer
    });

    return sock.sendMessage(
      chatId,
      {
        text: box("Votacion de Expulsion", [
          `Objetivo: @${resolvedUserJid.split("@")[0]}`,
          `Iniciada por: @${sender.split("@")[0]}`,
          `Votos: 1/${required} (2 minutos)`,
          "Responde con !votar para expulsar."
        ]),
        mentions: [resolvedUserJid, sender]
      },
      { quoted: msg }
    );
  }
};
