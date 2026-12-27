import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore
} from "@whiskeysockets/baileys";
import pino from "pino";
import fs from "node:fs";
import readline from "node:readline";
import { unwrapMessage, isOwner, readDB } from "./lib/security2026.js";

const logger = pino({ level: "silent" });
const plugins = [];

for (const f of fs.readdirSync("./plugins").filter((x) => x.endsWith(".js"))) {
  const mod = await import(`./plugins/${f}`);
  if (mod.default) plugins.push(mod.default);
}

const ask = (q) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, (ans) => { rl.close(); res(ans.trim()); });
});

let cachedPhone = "";

async function startRyuk() {
  const { state, saveCreds } = await useMultiFileAuthState("./auth_info");
  const { version } = await fetchLatestBaileysVersion();

  if (!state.creds.registered && !cachedPhone) {
    cachedPhone = (await ask("\n🍎 Ingresa el numero de WhatsApp para RYUK-BOT (ej. 5939XXXXXXXX): ")).replace(/\D/g, "");
  }

  const sock = makeWASocket({
    version,
    logger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    browser: ["Ubuntu", "Chrome", "128.0.0"],
    markOnlineOnConnect: false
  });

  let pairingRequested = false;

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async ({ connection, lastDisconnect }) => {
    if (connection === "connecting" && !state.creds.registered && !pairingRequested && cachedPhone) {
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(cachedPhone);
          console.log(`\n🔑 CODIGO DE VINCULACION RYUK-BOT: ${code}\n`);
        } catch (err) {
          console.error("⚠️ Reintentando codigo de vinculacion:", err?.message || err);
        }
      }, 2500);
    }

    if (connection === "open") {
      for (const p of plugins) {
        if (typeof p.init === "function") p.init(sock);
      }
      console.log(`🍎 [RYUK-BOT LITE] Conectado y blindado (${plugins.length} modulos activos).`);
    } else if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code !== DisconnectReason.loggedOut) {
        setTimeout(startRyuk, 3000);
      } else {
        console.log("❌ Sesion cerrada. Borra ./auth_info para vincular de nuevo.");
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      const chatId = msg.key.remoteJid;
      const sender = msg.key.participant || chatId;
      const u = unwrapMessage(msg.message);
      const isSticker = Boolean(u?.stickerMessage);
      const text = (
        u?.conversation ||
        u?.extendedTextMessage?.text ||
        u?.imageMessage?.caption ||
        u?.videoMessage?.caption ||
        ""
      ).trim();

      const isGroup = chatId.endsWith("@g.us");
      const botEnabled = !isGroup || Boolean(readDB("bot_groups.json")[chatId]);

      if (isGroup && botEnabled) {
        sock.readMessages([msg.key]).catch(() => {});
      }

      if (botEnabled) {
        for (const p of plugins) {
          if (typeof p.onMessage === "function") {
            const blocked = await p.onMessage(sock, msg, { chatId, sender, text, isSticker }).catch(() => false);
            if (blocked) return;
          }
        }
      }

      if (!text.startsWith("!")) continue;
      const parts = text.slice(1).trim().split(/\s+/);
      const cmdName = (parts.shift() || "").toLowerCase();
      const isPublicVote = ["s", "sticker", "stiker", "ss", "stickersonido", "sound", "soundsticker", "stickeraudio", "wm", "take", "robar", "steal"].includes(cmdName);
      if (!isPublicVote && !isOwner(sender) && !isOwner(msg.key.participantAlt || "")) continue;
      if (!botEnabled && !["bot", "ryukbot", "estado"].includes(cmdName)) continue;

      const plugin = plugins.find((p) => p.command === cmdName || p.aliases?.includes(cmdName));
      if (plugin) {
        await plugin.handler(sock, msg, parts, { chatId, sender, text }).catch((e) => console.error("[RYUK]", e?.message));
      }
    }
  });
}

startRyuk();
