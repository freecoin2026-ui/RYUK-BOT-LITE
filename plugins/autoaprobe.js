import { box, getGroupRoles, readDB, writeDB } from "../lib/security2026.js";

const DB_FILE = "autoaprobe.json";
const MIN_REQUESTS = 10;
const CHECK_INTERVAL_MS = 12_000;
const processingGroups = new Set();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function processGroupQueue(sock, chatId) {
  if (processingGroups.has(chatId)) return;
  const cfg = readDB(DB_FILE)[chatId];
  if (!cfg || !cfg.enabled || !cfg.link) return;

  processingGroups.add(chatId);
  try {
    const { isBotAdmin } = await getGroupRoles(sock, chatId, sock.user?.id || "");
    if (!isBotAdmin) return;

    const pending = await sock.groupRequestParticipantsList(chatId).catch(() => []);
    if (!Array.isArray(pending) || pending.length < MIN_REQUESTS) return;

    // 1. Desactivar aprobacion de admins (WhatsApp aprueba automaticamente todas las solicitudes en cola)
    await sock.groupJoinApprovalMode(chatId, "off").catch(() => {});
    await sleep(1200);

    // 2. Volver a activar aprobacion de admins para cerrar el acceso
    await sock.groupJoinApprovalMode(chatId, "on").catch(() => {});
    await sleep(1000);

    // 3. Obtener lista actualizada de participantes para mencion oculta (hidetag)
    const meta = await sock.groupMetadata(chatId).catch(() => null);
    const allParticipants = (meta?.participants || [])
      .map((p) => p.id)
      .filter(Boolean);

    const inviteLink = cfg.link;
    const customText = cfg.text || "Entren aquí estamos activos full ahora";

    // 4. Enviar enlace del grupo destino
    const sentLink = await sock.sendMessage(chatId, { text: inviteLink }).catch(() => null);
    await sleep(600);

    // 5. Enviar mensaje limpio mencionando ocultamente a todos (sin @todos visible)
    await sock.sendMessage(
      chatId,
      {
        text: customText,
        mentions: allParticipants
      },
      sentLink ? { quoted: sentLink } : {}
    ).catch(() => {});
  } finally {
    processingGroups.delete(chatId);
  }
}

let loopStarted = false;
function ensureBackgroundLoop(sock) {
  if (loopStarted) return;
  loopStarted = true;
  const timer = setInterval(() => {
    const db = readDB(DB_FILE);
    for (const [chatId, cfg] of Object.entries(db)) {
      if (cfg?.enabled && cfg?.link) {
        processGroupQueue(sock, chatId).catch(() => {});
      }
    }
  }, CHECK_INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

export default {
  command: "autoaprobe",
  init(sock) {
    ensureBackgroundLoop(sock);
  },
  aliases: ["aprobe", "lote10", "autoaprobar"],

  async onMessage(sock, msg, { chatId }) {
    ensureBackgroundLoop(sock);
    if (chatId.endsWith("@g.us")) {
      const cfg = readDB(DB_FILE)[chatId];
      if (cfg?.enabled && cfg?.link) {
        processGroupQueue(sock, chatId).catch(() => {});
      }
    }
    return false;
  },

  async handler(sock, msg, args, { chatId }) {
    ensureBackgroundLoop(sock);
    if (!chatId.endsWith("@g.us")) return;

    const sub = (args[0] || "").toLowerCase();
    const db = readDB(DB_FILE);
    if (!db[chatId]) db[chatId] = { enabled: false, link: "", text: "Entren aquí estamos activos full ahora" };

    if (sub === "off" || sub === "apagar") {
      db[chatId].enabled = false;
      writeDB(DB_FILE, db);
      return sock.sendMessage(
        chatId,
        { text: box("Auto-Aprobe 10x", ["Estado: DESACTIVADO ❌"]) },
        { quoted: msg }
      );
    }

    if (sub === "on" || sub === "activar") {
      const maybeLink = args.find((a) => /https?:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+/i.test(a));
      if (maybeLink) db[chatId].link = maybeLink.trim();

      const textStartIdx = maybeLink ? args.indexOf(maybeLink) + 1 : 1;
      const customMsg = args.slice(textStartIdx).join(" ").trim();
      if (customMsg) db[chatId].text = customMsg;

      if (!db[chatId].link) {
        return sock.sendMessage(
          chatId,
          {
            text: box("Auto-Aprobe 10x", [
              "Falta el enlace del grupo destino.",
              "Uso: !autoaprobe on https://whatsapp.com... Entren aquí estamos activos full ahora"
            ])
          },
          { quoted: msg }
        );
      }

      db[chatId].enabled = true;
      writeDB(DB_FILE, db);
      processGroupQueue(sock, chatId).catch(() => {});

      return sock.sendMessage(
        chatId,
        {
          text: box("Auto-Aprobe 10x", [
            "Estado: ACTIVADO ✅",
            "Disparador: Al juntar 10 solicitudes",
            `Destino: ${db[chatId].link}`,
            `Mensaje oculto: ${db[chatId].text}`
          ])
        },
        { quoted: msg }
      );
    }

    if (sub === "now" || sub === "forzar") {
      processGroupQueue(sock, chatId).catch(() => {});
      return sock.sendMessage(
        chatId,
        { text: box("Auto-Aprobe 10x", ["Revisando cola de solicitudes ahora..."]) },
        { quoted: msg }
      );
    }

    return sock.sendMessage(
      chatId,
      {
        text: box("Auto-Aprobe 10x", [
          `Estado: ${db[chatId].enabled ? "ON ✅" : "OFF ❌"}`,
          `Enlace: ${db[chatId].link || "No configurado"}`,
          `Mensaje: ${db[chatId].text}`,
          "Activar: !autoaprobe on <enlace> [mensaje]",
          "Apagar: !autoaprobe off"
        ])
      },
      { quoted: msg }
    );
  }
};
