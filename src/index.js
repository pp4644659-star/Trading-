import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { state } from './state.js';
import { startBot, resetSession } from './bot.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));

// Dashboard polls this every couple of seconds.
app.get('/api/status', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(state);
});

// "Disconnect" button: logs the bot out and shows a fresh QR code.
app.post('/api/logout', async (_req, res) => {
  await resetSession();
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[web] Dashboard running on http://localhost:${PORT}`);
});

process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

startBot().catch((err) => console.error('[bot] failed to start:', err));
