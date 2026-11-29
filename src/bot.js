import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getContentType,
  Browsers,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';

import { state } from './state.js';
import { askAI } from './ai.js';
import { isGreeting, greetingReply, toWhatsApp } from './prompt.js';

const AUTH_DIR = process.env.AUTH_DIR || 'auth_info';
const MAX_HISTORY = 14; // messages remembered per chat
const logger = pino({ level: 'silent' });

let sock = null;
let restartTimer = null;
let pendingWipe = false;

const histories = new Map(); // jid -> [{ role, content }]
const queues = new Map(); // jid -> promise chain (one reply at a time per chat)

/* ---------- connection ---------- */

function scheduleRestart(ms, wipe = false) {
  pendingWipe ||= wipe;
  if (restartTimer) return;
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    if (pendingWipe) {
      pendingWipe = false;
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    try {
      await startBot();
    } catch (err) {
      console.error('[bot] restart failed:', err.message);
      scheduleRestart(5000);
    }
  }, ms);
}

export async function startBot() {
  state.status = 'starting';
  state.qr = null;

  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    /* offline lookup failed, Baileys falls back to its bundled version */
  }

  const s = makeWASocket({
    version,
    auth: authState,
    logger,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock = s;

  s.ev.on('creds.update', saveCreds);

  s.ev.on('connection.update', async (update) => {
    if (s !== sock) return; // ignore events from an old socket
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      state.status = 'qr';
      state.qr = await QRCode.toDataURL(qr, { width: 320, margin: 1 });
      console.log('[bot] QR ready. Open the dashboard to scan it.');
    }

    if (connection === 'open') {
      state.status = 'connected';
      state.qr = null;
      state.me = { id: s.user?.id || '', name: s.user?.name || '' };
      console.log('[bot] WhatsApp connected.');
    }

    if (connection === 'close') {
      state.qr = null;
      state.me = null;
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log(`[bot] connection closed (code ${code ?? 'unknown'})`);

      if (code === DisconnectReason.loggedOut) {
        // Logged out from the phone or from the dashboard: wipe session, show a fresh QR.
        state.status = 'starting';
        scheduleRestart(1000, true);
      } else if (code === DisconnectReason.connectionReplaced) {
        // Another instance took over this session. Don't fight it.
        state.status = 'replaced';
      } else {
        state.status = 'reconnecting';
        scheduleRestart(code === DisconnectReason.restartRequired ? 500 : 3000);
      }
    }
  });

  s.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) enqueue(s, msg);
  });
}

/** Called by the dashboard "Disconnect" button. */
export async function resetSession() {
  state.status = 'starting';
  state.qr = null;
  state.me = null;
  try {
    await sock?.logout(); // triggers 'close' with loggedOut, which wipes and restarts
  } catch {
    try {
      sock?.end(undefined);
    } catch {
      /* already closed */
    }
    scheduleRestart(500, true);
  }
}

/* ---------- messages ---------- */

function enqueue(s, msg) {
  const jid = msg.key?.remoteJid;
  if (!jid || msg.key.fromMe || !msg.message) return;
  if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;

  const prev = queues.get(jid) || Promise.resolve();
  const next = prev
    .then(() => handleMessage(s, msg))
    .catch((err) => console.error('[bot] handler error:', err))
    .finally(() => {
      if (queues.get(jid) === next) queues.delete(jid);
    });
  queues.set(jid, next);
}

function unwrap(message) {
  return message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
}

function extractText(inner) {
  return (
    inner.conversation ||
    inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption ||
    inner.videoMessage?.caption ||
    ''
  );
}

const MEDIA_TYPES = new Set([
  'audioMessage',
  'imageMessage',
  'videoMessage',
  'documentMessage',
  'stickerMessage',
]);

async function handleMessage(s, msg) {
  const jid = msg.key.remoteJid;
  const inner = unwrap(msg.message);
  const text = extractText(inner).trim();
  const name = (msg.pushName || '').trim() || 'there';

  if (!text) {
    // Ignore system messages, reactions, etc. Only answer real media.
    if (MEDIA_TYPES.has(getContentType(inner))) {
      await s.sendMessage(jid, {
        text: "I can only read text messages for now. Please type your question and I'll help! ✍️",
      });
    }
    return;
  }

  await s.readMessages([msg.key]).catch(() => {});
  const lower = text.toLowerCase();

  if (lower === '/reset') {
    histories.delete(jid);
    await s.sendMessage(jid, { text: 'Done, we are starting fresh. What would you like to learn? 📈' });
    return;
  }

  if (isGreeting(text) || lower === '/start' || lower === '/help') {
    await s.sendMessage(jid, { text: greetingReply(name) });
    return;
  }

  await s.sendPresenceUpdate('composing', jid).catch(() => {});

  const history = histories.get(jid) || [];
  history.push({ role: 'user', content: text });
  while (history.length > MAX_HISTORY) history.shift();
  while (history.length && history[0].role !== 'user') history.shift();
  histories.set(jid, history);

  let reply;
  try {
    reply = toWhatsApp(await askAI(history, { userName: name }));
    history.push({ role: 'assistant', content: reply });
  } catch (err) {
    console.error('[bot] AI failed:', err.message);
    history.pop(); // drop the unanswered question so it doesn't pollute context
    reply = "Sorry, I'm having trouble thinking right now. Please try again in a moment. 🙏";
  }

  for (const part of chunk(reply)) {
    await s.sendMessage(jid, { text: part });
  }
  await s.sendPresenceUpdate('paused', jid).catch(() => {});
}

// Split long answers on paragraph boundaries so WhatsApp messages stay readable.
function chunk(text, max = 3500) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
