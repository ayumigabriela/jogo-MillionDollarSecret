const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Banco salvo como JSON na pasta data/
const DATA_DIR = path.join(__dirname, '../../data');
const DB_PATH  = path.join(DATA_DIR, 'osegredo.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Estrutura inicial
const EMPTY_DB = {
  rooms: [],
  players: [],
  game_state: [],
  votes: [],
  missions: [],
  game_events: [],
};

function readDB() {
  if (!fs.existsSync(DB_PATH)) return JSON.parse(JSON.stringify(EMPTY_DB));
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    return JSON.parse(JSON.stringify(EMPTY_DB));
  }
}

function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function uuid() { return crypto.randomUUID(); }

// Normaliza JID removendo sufixo de dispositivo multi-device (:15)
function normalizeJid(jid) {
  if (!jid) return jid;
  return jid.replace(/:\d+(@s\.whatsapp\.net)$/, '$1');
}

function jidMatch(a, b) {
  return normalizeJid(a) === normalizeJid(b);
}

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return `#${code}`;
}

function now() { return new Date().toISOString(); }

// ─── Salas ────────────────────────────────────────────────────
async function createRoom(hostJid, groupJid) {
  const db = readDB();
  const room = { id: uuid(), code: generateCode(), host_jid: hostJid, group_jid: groupJid, status: 'waiting', created_at: now(), updated_at: now() };
  db.rooms.push(room);
  writeDB(db);
  return room;
}

async function getRoomByCode(code) {
  const db = readDB();
  return db.rooms.find(r => r.code === code.toUpperCase()) || null;
}

async function getRoomByGroupJid(groupJid) {
  const db = readDB();
  return db.rooms.find(r => r.group_jid === groupJid && r.status !== 'finished') || null;
}

async function updateRoomStatus(roomId, status) {
  const db = readDB();
  const room = db.rooms.find(r => r.id === roomId);
  if (room) { room.status = status; room.updated_at = now(); }
  writeDB(db);
}

// ─── Jogadores ────────────────────────────────────────────────
async function addPlayer(roomId, jid, name, isHost = false) {
  const db = readDB();
  const player = {
    id: uuid(), room_id: roomId, jid: normalizeJid(jid), name,
    is_host: isHost, is_eliminated: false, is_immune: false, has_secret: false,
    curiosities: null, interview_done: false, direct_accusation_used: false, vulnerable: false,
    vote_weight: 1,
    created_at: now(),
  };
  db.players.push(player);
  writeDB(db);
  return player;
}

async function getPlayers(roomId) {
  const db = readDB();
  return db.players.filter(p => p.room_id === roomId).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function getActivePlayers(roomId) {
  const db = readDB();
  return db.players.filter(p => p.room_id === roomId && !p.is_eliminated).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function getPlayerByJid(roomId, jid) {
  const db = readDB();
  return db.players.find(p => p.room_id === roomId && jidMatch(p.jid, jid)) || null;
}

async function getPlayerByName(roomId, name) {
  const db = readDB();
  const lower = name.toLowerCase();
  return db.players.find(p => p.room_id === roomId && !p.is_eliminated && p.name.toLowerCase().includes(lower)) || null;
}

async function getSecretHolder(roomId) {
  const db = readDB();
  return db.players.find(p => p.room_id === roomId && p.has_secret) || null;
}

async function updatePlayer(playerId, updates) {
  const db = readDB();
  const player = db.players.find(p => p.id === playerId);
  if (player) Object.assign(player, updates);
  writeDB(db);
}

async function getPlayerRoom(playerJid) {
  const db = readDB();
  const playerRow = db.players.find(p => jidMatch(p.jid, playerJid));
  if (!playerRow) return null;
  return db.rooms.find(r => r.id === playerRow.room_id && r.status !== 'finished') || null;
}

// ─── Estado do jogo ───────────────────────────────────────────
async function getGameState(roomId) {
  const db = readDB();
  return db.game_state.find(s => s.room_id === roomId) || null;
}

async function setGameState(roomId, updates) {
  const db = readDB();
  let state = db.game_state.find(s => s.room_id === roomId);
  if (state) {
    Object.assign(state, updates, { updated_at: now() });
  } else {
    state = { id: uuid(), room_id: roomId, phase: 'waiting', round_number: 0,
      minigame_question: null, minigame_answer: null, minigame_winner_jid: null,
      minigame_end_time: null, social_end_time: null, voting_open: false,
      finale_voting: false, interview_queue: [], interview_current_jid: null,
      accusations: {}, updated_at: now(), ...updates };
    db.game_state.push(state);
  }
  writeDB(db);
}

// ─── Votos ───────────────────────────────────────────────────
async function castVote(roomId, roundNumber, voterJid, targetJid, isFinalVote = false) {
  const db = readDB();
  const existing = db.votes.find(v =>
    v.room_id === roomId && v.round_number === roundNumber &&
    v.voter_jid === voterJid && v.is_final_vote === isFinalVote
  );
  if (existing) {
    existing.target_jid = targetJid;
  } else {
    db.votes.push({ id: uuid(), room_id: roomId, round_number: roundNumber, voter_jid: voterJid, target_jid: targetJid, is_final_vote: isFinalVote, created_at: now() });
  }
  writeDB(db);
}

async function getVotes(roomId, roundNumber, isFinalVote = false) {
  const db = readDB();
  return db.votes.filter(v => v.room_id === roomId && v.round_number === roundNumber && v.is_final_vote === isFinalVote);
}

async function hasVoted(roomId, roundNumber, voterJid, isFinalVote = false) {
  const db = readDB();
  return !!db.votes.find(v =>
    v.room_id === roomId && v.round_number === roundNumber &&
    v.voter_jid === voterJid && v.is_final_vote === isFinalVote
  );
}

// ─── Missões ─────────────────────────────────────────────────
async function saveMissions(roomId, roundNumber, missionTexts) {
  const db = readDB();
  for (const text of missionTexts) {
    db.missions.push({ id: uuid(), room_id: roomId, round_number: roundNumber, mission_text: text, completed: false, created_at: now() });
  }
  writeDB(db);
}

// ─── Log ─────────────────────────────────────────────────────
async function logEvent(roomId, eventType, payload = {}) {
  const db = readDB();
  db.game_events.push({ id: uuid(), room_id: roomId, event_type: eventType, payload, created_at: now() });
  writeDB(db);
}

console.log(`💾 Banco de dados: ${DB_PATH}`);

module.exports = {
  generateCode,
  createRoom, getRoomByCode, getRoomByGroupJid, updateRoomStatus,
  addPlayer, getPlayers, getActivePlayers, getPlayerByJid, getPlayerByName,
  getSecretHolder, updatePlayer, getPlayerRoom,
  getGameState, setGameState,
  castVote, getVotes, hasVoted,
  saveMissions,
  logEvent,
};
