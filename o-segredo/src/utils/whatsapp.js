// Singleton que guarda o socket Baileys após inicialização
let _sock = null;

function setSock(sock) {
  _sock = sock;
}

function getSock() {
  return _sock;
}

// Remove sufixo de dispositivo multi-device (ex: :15) e garante formato correto
function normalizeJid(jid) {
  if (!jid) return null;
  // Remove sufixo de dispositivo: "5511999:15@s.whatsapp.net" → "5511999@s.whatsapp.net"
  const clean = jid.replace(/:\d+(@s\.whatsapp\.net)$/, '$1');
  if (clean.includes('@')) return clean;
  return `${clean}@s.whatsapp.net`;
}

// Garante JID de usuário individual
function toUserJid(jid) {
  return normalizeJid(jid);
}

// Envia mensagem de texto para qualquer JID (grupo ou privado)
async function send(jid, text) {
  if (!_sock) throw new Error('Socket não inicializado');
  try {
    await _sock.sendMessage(jid, { text });
  } catch (err) {
    console.error(`[WA] Erro ao enviar para ${jid}:`, err.message);
  }
}

// Envia mensagem privada para um usuário
async function sendPrivate(jid, text) {
  return send(toUserJid(jid), text);
}

// Envia para o grupo da sala
async function sendGroup(groupJid, text) {
  return send(groupJid, text);
}

// Envia para vários usuários em privado
async function broadcast(jids, text) {
  for (const jid of jids) {
    await sendPrivate(jid, text);
    await sleep(300); // pequeno delay para não ser bloqueado
  }
}

// Extrai o texto de uma mensagem Baileys
function extractText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

// Extrai o JID do remetente (sempre normalizado)
function extractSenderJid(msg) {
  if (msg.key.fromMe) return null;
  if (msg.key.remoteJid.endsWith('@g.us')) {
    return normalizeJid(msg.key.participant || msg.key.remoteJid);
  }
  return normalizeJid(msg.key.remoteJid);
}

// Verifica se é mensagem de grupo
function isGroupMessage(msg) {
  return msg.key.remoteJid.endsWith('@g.us');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
  setSock, getSock,
  send, sendPrivate, sendGroup, broadcast,
  extractText, extractSenderJid, isGroupMessage,
  toUserJid, normalizeJid, sleep,
};
