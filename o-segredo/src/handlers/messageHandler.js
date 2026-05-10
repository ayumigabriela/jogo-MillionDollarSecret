const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const { handleCommand } = require('./commandHandler');
const pregame = require('../phases/pregame');
const round = require('../phases/round');
const voting = require('../phases/voting');
const finale = require('../phases/finale');

// ─── Entrada principal — chamado para cada mensagem ──────────
async function handleMessage(msg) {
  // Ignora mensagens próprias e sem texto
  if (msg.key.fromMe) return;

  const text = wa.extractText(msg);
  if (!text) return;

  const senderJid = wa.extractSenderJid(msg);
  if (!senderJid) return;

  const isGroup = wa.isGroupMessage(msg);
  const chatJid = msg.key.remoteJid;
  const senderName = msg.pushName || senderJid.split('@')[0];

  // Loga para debugging
  const prefix = isGroup ? `[GRP]` : `[DM]`;
  console.log(`${prefix} ${senderName}: ${text.substring(0, 80)}`);

  // Comandos (!criar, !entrar, etc.)
  if (text.startsWith('!')) {
    const parts = text.split(' ');
    const command = parts[0].toLowerCase();
    const args = parts.slice(1).join(' ');
    await handleCommand(command, args, senderJid, senderName, chatJid, isGroup);
    return;
  }

  // Mensagens sem comando — roteadas pelo estado do jogo
  if (isGroup) {
    await handleGroupMessage(text, senderJid, senderName, chatJid);
  } else {
    await handlePrivateMessage(text, senderJid, senderName, chatJid);
  }
}

// ─── Mensagem em grupo ────────────────────────────────────────
async function handleGroupMessage(text, senderJid, senderName, groupJid) {
  const room = await db.getRoomByGroupJid(groupJid);
  if (!room) return;

  const state = await db.getGameState(room.id);
  if (!state) return;

  // Resposta ao minigame
  if (state.phase === 'minigame') {
    await round.checkMinigameAnswer(text, senderJid, room);
  }

  // Captura mensagens do milionário em TODAS as fases ativas (para verificar missões em tempo real)
  const monitorPhases = ['awaiting_minigame', 'minigame', 'social'];
  if (monitorPhases.includes(state.phase)) {
    await round.captureHolderMessage(text, senderJid, room);
  }

  // Palavras-chave de dúvida sobre regras durante o jogo
  if (state.phase !== 'waiting' && state.phase !== 'finished') {
    const lowerText = text.toLowerCase();
    if (lowerText.includes('como funciona') || lowerText.includes('qual a regra') || lowerText.includes('!regras')) {
      // Tratado pelo commandHandler
    }
  }
}

// ─── Mensagem privada (DM) ────────────────────────────────────
async function handlePrivateMessage(text, senderJid, senderName, chatJid) {
  console.log(`[DM] de ${senderName} (${senderJid}): "${text.substring(0, 50)}"`);

  const room = await db.getPlayerRoom(senderJid);
  if (!room) {
    console.log(`[DM] Nenhuma sala encontrada para ${senderJid}`);
    await wa.sendPrivate(senderJid,
      `👋 Olá! Para jogar "O Segredo", peça ao host para criar uma sala com *!criar* no grupo e entre com *!entrar #CÓDIGO*.\n\nUse *!ajuda* para ver os comandos.`
    );
    return;
  }

  const state = await db.getGameState(room.id);
  console.log(`[DM] Sala encontrada: ${room.code} | Fase: ${state?.phase} | current_jid: ${state?.interview_current_jid}`);
  if (!state) return;

  switch (state.phase) {
    case 'interview':
      await handleInterviewResponse(text, senderJid, room, state);
      break;

    case 'voting':
      await voting.processVote(text, senderJid, room);
      break;

    case 'finale_arguments':
      await finale.processFinalistArgument(text, senderJid, room);
      break;

    case 'finale_vote':
      await finale.processFinaleVote(text, senderJid, room);
      break;

    default:
      // Ignora mensagens em outras fases (ou responde com status)
      break;
  }
}

// ─── Resposta de entrevista ───────────────────────────────────
async function handleInterviewResponse(text, senderJid, room, state) {
  console.log(`[Interview] resposta de ${senderJid}: "${text.substring(0, 40)}..."`);
  await pregame.processInterviewResponse(text, senderJid, room);
}

// ─── Resposta de acusação pré-eliminação ─────────────────────
async function handleAccusationResponse(text, senderJid, room, state) {
  const wa = require('../utils/whatsapp');
  const pendingJid = state.accusations?.pending_jid;
  if (!pendingJid || wa.normalizeJid(pendingJid) !== wa.normalizeJid(senderJid)) return;
  await voting.processAccusationResponse(text, senderJid, room);
}

module.exports = { handleMessage };
