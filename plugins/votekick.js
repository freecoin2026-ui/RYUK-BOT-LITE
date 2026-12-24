import crypto from "node:crypto";
import { getAggregateVotesInPollMessage, decryptPollVote } from "@whiskeysockets/baileys";
import {
  box,
  cleanDigits,
  getGroupRoles,
  isOwner,
  safeKickAndClean,
  unwrapMessage
} from "../lib/security2026.js";

const activePolls = new Map(); // chatId -> pollState
const pollByMsgId = new Map(); // pollMsgId -> pollState
const userCooldowns = new Map();

const VOTE_DURATION_MS = 120_000; // 2 minutos
const USER_COOLDOWN_MS = 180_000; // 3 minutos de cooldown

function calcRequiredVotes(participantCount = 15) {
  if (participantCount < 15) return 4;
  if (participantCount <= 35) return 5;
  if (participantCount <= 65) return 7;
  return 9;
}

function sha256Hex(text) {
  return crypto.createHash("sha256").update(text).digest("hex").toUpperCase();
}

async function executeKickFromPoll(sock, poll) {
  if (poll.resolved) return;
  poll.resolved = true;
  clearTimeout(poll.timer);
  activePolls.delete(poll.chatId);
  if (poll.pollMsgId) pollByMsgId.delete(poll.pollMsgId);

  safeKickAndClean(sock, poll.chatId, poll.targetJid, []);
  await sock.sendMessage(poll.chatId, {
    text: box("Encuesta Aprobada", [
      `Expulsado: @${poll.targetJid.split("@")[0]}`,
      `Votos a favor: ${poll.yesVoters.size}/${poll.required}`,
      "Accion: Expulsion ejecutada."
    ]),
    mentions: [poll.targetJid]
  }).catch(() => {});
}

let listenerAttached = false;
function attachPollVoteListener(sock) {
  if (listenerAttached) return;
  listenerAttached = true;

  sock.ev.on("messages.update", async (updates) => {
    for (const { key, update } of updates || []) {
      const pollUpdates = update?.pollUpdates;
      if (!Array.isArray(pollUpdates) || !pollUpdates.length) continue;

      const poll = pollByMsgId.get(key?.id);
      if (!poll || poll.resolved) continue;

      for (const pu of pollUpdates) {
        try {
          const voterJid = pu?.pollUpdateMessageKey?.participant || pu?.pollUpdateMessageKey?.remoteJid || "";
          const voterDigits = cleanDigits(voterJid);
          if (!voterDigits || voterDigits === poll.targetDigits) continue;

          // Descifrar voto usando el secreto de la encuesta (encKey)
          let selectedHashes = [];
          if (pu.vote?.selectedOptions?.length) {
            selectedHashes = pu.vote.selectedOptions.map((b) => Buffer.from(b).toString("hex").toUpperCase());
          } else if (poll.encKey && pu.vote) {
            const botId = sock.user?.id || "";
            const decrypted = decryptPollVote(pu.vote, {
              pollCreatorJid: botId,
              pollMsgId: poll.pollMsgId,
              pollEncKey: poll.encKey,
              voterJid
            });
            selectedHashes = (decrypted?.selectedOptions || []).map((b) => Buffer.from(b).toString("hex").toUpperCase());
          }

          if (selectedHashes.includes(poll.yesHash)) {
            poll.yesVoters.add(voterDigits);
          } else {
            poll.yesVoters.delete(voterDigits);
          }
        } catch {}
      }

      if (poll.yesVoters.size >= poll.required) {
        await executeKickFromPoll(sock, poll);
      }
    }
  });
}

export default {
  command: "votekick",
  aliases: ["vk", "votar", "si", "cancelvoto"],

  init(sock) {
    attachPollVoteListener(sock);
  },

  async handler(sock, msg, args, { chatId, sender, text }) {
    attachPollVoteListener(sock);
    if (!chatId.endsWith("@g.us")) return;

    const cmd = text.slice(1).trim().split(/\s+/)[0].toLowerCase();
    const senderDigits = cleanDigits(sender);
    const senderAltDigits = cleanDigits(msg.key?.participantAlt || "");
    const voterKey = senderDigits || senderAltDigits || sender;

    // 1. Cancelar encuesta (!cancelvoto)
    if (cmd === "cancelvoto") {
      const poll = activePolls.get(chatId);
      if (!poll) return;
      const { isUserAdmin } = await getGroupRoles(sock, chatId, sender);
      if (!isUserAdmin && !isOwner(sender)) return;
      poll.resolved = true;
      clearTimeout(poll.timer);
      activePolls.delete(chatId);
      if (poll.pollMsgId) pollByMsgId.delete(poll.pollMsgId);
      return sock.sendMessage(
        chatId,
        { text: box("Encuesta Cancelada", ["Un administrador detuvo la votacion."]) },
        { quoted: msg }
      );
    }

    // 2. Respaldo por texto (!votar / !si)
    if (cmd === "votar" || cmd === "si") {
      const poll = activePolls.get(chatId);
      if (!poll || poll.resolved) return;
      if (voterKey === poll.targetDigits || poll.yesVoters.has(voterKey)) return;

      poll.yesVoters.add(voterKey);
      if (poll.yesVoters.size >= poll.required) {
        return executeKickFromPoll(sock, poll);
      }
      return sock.sendMessage(
        chatId,
        {
          text: box("Voto Registrado", [
            `Objetivo: @${poll.targetJid.split("@")[0]}`,
            `Progreso: ${poll.yesVoters.size}/${poll.required} votos`,
            "Toca 'Si, expulsarlo' en la encuesta de arriba."
          ]),
          mentions: [poll.targetJid]
        },
        { quoted: msg }
      );
    }

    // 3. Validar si ya hay una encuesta activa en este grupo
    if (activePolls.has(chatId)) {
      const current = activePolls.get(chatId);
      return sock.sendMessage(
        chatId,
        {
          text: box("Encuesta en Curso", [
            `Objetivo: @${current.targetJid.split("@")[0]}`,
            `Votos a favor: ${current.yesVoters.size}/${current.required}`,
            "Toca la opcion en la encuesta de arriba para votar."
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
        { text: box("Cooldown", [`Espera ${waitSec}s antes de abrir otra encuesta.`]) },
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
        { text: box("VoteKick", ["No se puede abrir encuesta contra el Owner ni el bot."]) },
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
    let displayTarget = "";
    try {
      const meta = await sock.groupMetadata(chatId);
      memberCount = meta.participants?.length || 15;
      const found = (meta.participants || []).find((p) => {
        const d = cleanDigits(resolvedUserJid) || rawDigits;
        return cleanDigits(p.id) === d || cleanDigits(p.phoneNumber) === d || cleanDigits(p.lid) === d;
      });
      const realPhone = cleanDigits(found?.phoneNumber || "");
      const visibleName = (found?.notify || found?.name || "").trim();
      displayTarget = visibleName || (realPhone ? `+${realPhone}` : `@${resolvedUserJid.split("@")[0]}`);
    } catch {}

    const required = calcRequiredVotes(memberCount);
    const targetDigits = cleanDigits(resolvedUserJid) || rawDigits;
    const targetTag = displayTarget || `@${targetDigits}`;

    const optYes = "✅ Sí, expulsarlo";
    const optNo = "❌ No, que se quede";
    const pollName = `🍎 ¿Expulsamos a ${targetTag} del grupo? (Meta: ${required} votos • 2 min)`;

    userCooldowns.set(`${chatId}:${voterKey}`, Date.now());

    const sentPoll = await sock.sendMessage(chatId, {
      poll: {
        name: pollName,
        values: [optYes, optNo],
        selectableCount: 1
      }
    });

    await sock.sendMessage(
      chatId,
      {
        text: box("Votacion Abierta", [
          `Objetivo: @${resolvedUserJid.split("@")[0]}`,
          `Meta: ${required} votos en 2 minutos`
        ]),
        mentions: [resolvedUserJid]
      },
      sentPoll ? { quoted: sentPoll } : {}
    ).catch(() => {});

    const pollMsgId = sentPoll?.key?.id || "";
    const encKey =
      sentPoll?.message?.pollCreationMessage?.encKey ||
      sentPoll?.message?.pollCreationMessageV3?.encKey ||
      sentPoll?.message?.messageContextInfo?.messageSecret ||
      null;

    const pollState = {
      chatId,
      pollMsgId,
      encKey,
      targetJid: resolvedUserJid,
      targetDigits,
      yesHash: sha256Hex(optYes),
      yesVoters: new Set([voterKey]),
      required,
      resolved: false,
      timer: null
    };

    pollState.timer = setTimeout(() => {
      if (pollState.resolved) return;
      pollState.resolved = true;
      activePolls.delete(chatId);
      if (pollMsgId) pollByMsgId.delete(pollMsgId);
      sock.sendMessage(chatId, {
        text: box("Encuesta Expirada", [
          `Objetivo: @${resolvedUserJid.split("@")[0]}`,
          `Votos alcanzados: ${pollState.yesVoters.size}/${required}`,
          "No se alcanzo la meta en 2 minutos."
        ]),
        mentions: [resolvedUserJid]
      }).catch(() => {});
    }, VOTE_DURATION_MS);
    if (typeof pollState.timer.unref === "function") pollState.timer.unref();

    activePolls.set(chatId, pollState);
    if (pollMsgId) pollByMsgId.set(pollMsgId, pollState);
  }
};
