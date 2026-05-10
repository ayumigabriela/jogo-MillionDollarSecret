// Adapter para a versão web — substitui o socket Baileys por SSE
// Mantém a mesma API que o módulo original para reaproveitar o resto do código

const sseClients = new Map(); // jid → res (response do SSE)
const groupMembers = new Map(); // groupJid → Set<jid>

function setSock(_) { /* no-op no web */ }
function getSock() { return null; }

function registerClient(jid, res) {
  sseClients.set(jid, res);
}

function unregisterClient(jid) {
  sseClients.delete(jid);
}

function addToGroup(groupJid, playerJid) {
  if (!groupMembers.has(groupJid)) groupMembers.set(groupJid, new Set());
  groupMembers.get(groupJid).add(playerJid);
}

function removeFromGroup(groupJid, playerJid) {
  if (groupMembers.has(groupJid)) groupMembers.get(groupJid).delete(playerJid);
}

function getGroupMembers(groupJid) {
  return groupMembers.has(groupJid) ? Array.from(groupMembers.get(groupJid)) : [];
}

function pushSSE(jid, event, data) {
  const res = sseClients.get(jid);
  if (!res) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (err) {
    console.error(`[SSE] erro ao enviar para ${jid}:`, err.message);
  }
}

// Identifica se é um JID de grupo
function isGroupJid(jid) {
  return jid && jid.startsWith('group:');
}

async function send(jid, text) {
  if (isGroupJid(jid)) {
    // Envia para todos os membros do grupo
    const members = getGroupMembers(jid);
    for (const memberJid of members) {
      pushSSE(memberJid, 'group', { groupJid: jid, text, ts: Date.now() });
    }
    console.log(`[GRUPO ${jid}] ${text.substring(0, 80)}`);
  } else {
    pushSSE(jid, 'private', { text, ts: Date.now() });
    console.log(`[DM → ${jid}] ${text.substring(0, 80)}`);
  }
}

async function sendPrivate(jid, text) { return send(jid, text); }
async function sendGroup(groupJid, text) { return send(groupJid, text); }

async function broadcast(jids, text) {
  for (const jid of jids) {
    await sendPrivate(jid, text);
    await sleep(100);
  }
}

// Compatibilidade com o messageHandler original
function extractText(msg) { return (msg.text || '').trim(); }
function extractSenderJid(msg) { return msg.senderJid; }
function isGroupMessage(msg) { return msg.isGroup === true; }
function toUserJid(jid) { return jid; }
function normalizeJid(jid) { return jid; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = {
  setSock, getSock,
  send, sendPrivate, sendGroup, broadcast,
  extractText, extractSenderJid, isGroupMessage,
  toUserJid, normalizeJid, sleep,
  // funções específicas da versão web
  registerClient, unregisterClient,
  addToGroup, removeFromGroup, getGroupMembers,
  pushSSE,
};
