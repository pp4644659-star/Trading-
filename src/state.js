// Shared connection state. The bot writes it, the dashboard reads it.
// status: starting | qr | connected | reconnecting | replaced
export const state = {
  status: 'starting',
  qr: null, // QR code as a data URL while waiting to be scanned
  me: null, // { id, name } once connected
  botName: process.env.BOT_NAME || 'TradeMentor',
};
