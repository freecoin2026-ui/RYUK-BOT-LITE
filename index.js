import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore
} from "@whiskeysockets/baileys";
import pino from "pino";
import fs from "node:fs";
import http from "node:http";
import readline from "node:readline";
import { unwrapMessage } from "./lib/security2026.js";

const PORT = Number(process.env.PORT || 7860);
http.createServer((_, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("RYUK-BOT LITE ACTIVE");
}).listen(PORT, "0.0.0.0", () => {
  console.log(`🌐 Keep-Alive HTTP escuchando en puerto ${PORT}`);
});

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

let cachedPhone = (process.env.PHONE_NUMBER || "").replace(/\D/g, "");

async function startRyuk() {
  const { state, saveCreds } = await useMultiFileAuthState("./auth_info");
  const { version } = await fetchLatestBaileysVersion();

  if (!state.creds.registered && !cachedPhone) {
    if (process.stdin.isTTY) {
      cachedPhone = (await ask("\n🍎 Ingresa el numero de WhatsApp para RYUK-BOT (ej. 5939XXXXXXXX): ")).replace(/\D/g, "");
    } else {
      console.log("⚠️ Configura la variable PHONE_NUMBER en Hugging Face Secrets para vincular WhatsApp.");
      return;
    }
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
          console.log(`\n=========================================\n🔑 CODIGO DE VINCULACION RYUK-BOT: ${code}\n=========================================\n`);
        } catch (err) {
          console.error("⚠️ Reintentando codigo de vinculacion:", err?.message || err);
        }
      }, 2500);
    }

    if (connection === "open") {
      console.log(`🍎 [RYUK-BOT LITE] Conectado y blindado (${plugins.length} modulos activos).`);
    } else if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code !== DisconnectReason.loggedOut) {
        setTimeout(startRyuk, 3000);
      } else {
        console.log("❌ Sesion cerrada. Reinicia el Space para volver a vincular.");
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

      for (const p of plugins) {
        if (typeof p.onMessage === "function") {
          const blocked = await p.onMessage(sock, msg, { chatId, sender, text, isSticker }).catch(() => false);
          if (blocked) return;
        }
      }

      if (!text.startsWith("!")) continue;
      if (!isOwner(sender) && !isOwner(msg.key.participantAlt || "")) continue;
      const parts = text.slice(1).trim().split(/\s+/);
      const cmdName = (parts.shift() || "").toLowerCase();
      const plugin = plugins.find((p) => p.command === cmdName || p.aliases?.includes(cmdName));
      if (plugin) {
        await plugin.handler(sock, msg, parts, { chatId, sender, text }).catch((e) => console.error("[RYUK]", e?.message));
      }
    }
  });
}

startRyuk();
