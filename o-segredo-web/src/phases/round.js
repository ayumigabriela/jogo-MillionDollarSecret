const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const ai = require('../ai/claude');
const timers = require('../utils/timers');

const MINIGAME_DURATION_MS    = 2 * 60_000;   // 2 minutos
const SOCIAL_DURATION_MS      = 10 * 60_000;  // 10 minutos
const PROVOCATION_INTERVAL_MS = 2.5 * 60_000; // provocação a cada 2.5 min

// ─── Iniciar rodada ───────────────────────────────────────────
async function startRound(room) {
  const state = await db.getGameState(room.id);
  const roundNumber = (state?.round_number || 0) + 1;

  const activePlayers = await db.getActivePlayers(room.id);

  // Quando sobrarem só 2 jogadores, o Milionário vence automaticamente
  if (activePlayers.length <= 2 && roundNumber > 1) {
    await declareMillionaireWinner(room);
    return;
  }

  // Reseta imunidade e vulnerabilidade da rodada anterior
  for (const p of activePlayers) {
    await db.updatePlayer(p.id, { is_immune: false });
  }

  await db.setGameState(room.id, {
    phase: 'awaiting_minigame',
    round_number: roundNumber,
    minigame_winner_jid: null,
    minigame_question: null,
    minigame_answer: null,
    voting_open: false,
    accusations: {},
    holder_messages: [],     // reseta capturas da rodada anterior
    completed_missions: [],
  });

  await wa.sendGroup(room.group_jid,
    `\n🎮 ━━━━━━━━━━━━━━━━━━━\n` +
    `    *RODADA ${roundNumber}*\n` +
    `━━━━━━━━━━━━━━━━━━━\n\n` +
    `Quando todos estiverem prontos, o host manda *!minigame* para começar! 🎯`
  );

  // Gera e envia novas missões para o milionário a cada rodada
  await sendMissionsToHolder(room, roundNumber);
}

// Gera missões da rodada e manda em privado para o milionário
async function sendMissionsToHolder(room, roundNumber) {
  const holder = await db.getSecretHolder(room.id);
  if (!holder) return;

  let missions = [];
  try {
    missions = await ai.generateMissions(holder.name, holder.curiosities || '', roundNumber);
  } catch (err) {
    console.error(`[Mission] Erro gerando missões:`, err.message);
  }
  if (missions.length === 0) {
    missions = [
      { action: 'Mandar a palavra OI no grupo', benefit: 'imunidade na próxima rodada', punishment: 'vulnerável na próxima rodada' },
      { action: 'Mandar um emoji de coração no grupo', benefit: 'dica sobre os votos', punishment: 'perde imunidade se ganhar' },
    ];
  }

  await db.saveMissions(room.id, roundNumber, missions.map(m => JSON.stringify(m)));
  const missionText = missions.map((m, i) =>
    `*${i + 1}. ${m.action}*\n   ✅ Se cumprir: ${m.benefit}\n   ❌ Se falhar: ${m.punishment}`
  ).join('\n\n');

  await wa.sendPrivate(holder.jid,
    `🎯 *MISSÕES SECRETAS — Rodada ${roundNumber}:*\n\n${missionText}\n\n` +
    `_Tenho monitorando suas mensagens no grupo. Cumpra com sutileza!_ 🤫`
  );
  console.log(`[Mission] Missões da rodada ${roundNumber} enviadas para ${holder.name}`);
}

// ─── Minigame ─────────────────────────────────────────────────
async function startMinigame(room, roundNumber, playerCount) {
  const { question, answer } = await ai.generateMinigame(roundNumber, playerCount);

  await db.setGameState(room.id, {
    phase: 'minigame',
    minigame_question: question,
    minigame_answer: answer,
    minigame_end_time: new Date(Date.now() + MINIGAME_DURATION_MS).toISOString(),
    minigame_winner_jid: null,
  });

  const announcement = await ai.announceMinigameStart(question);

  await wa.sendGroup(room.group_jid,
    `⚡ *MINIGAME — DICA EM JOGO!*\n\n` +
    `${announcement}\n\n` +
    `⏱️ Você tem *2 minutos*! Primeiro a acertar ganha uma *dica secreta sobre o milionário*! 🔍`
  );

  timers.setTimer(room.id, 'minigame', async () => {
    await onMinigameTimeout(room);
  }, MINIGAME_DURATION_MS);
}

// ─── Verificar resposta do minigame (chamado pelo messageHandler) ─
async function checkMinigameAnswer(text, playerJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'minigame' || state.minigame_winner_jid) return;

  const player = await db.getPlayerByJid(room.id, playerJid);
  if (!player || player.is_eliminated) return;

  const expected = (state.minigame_answer || '').toLowerCase();
  const given = text.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // remove acentos
    .trim();

  const expectedNorm = expected
    .normalize('NFD').replace(/[̀-ͯ]/g, '');

  if (given === expectedNorm || given.includes(expectedNorm)) {
    timers.clearTimer(room.id, 'minigame');
    await onMinigameWinner(room, player, state.round_number);
  }
}

async function onMinigameWinner(room, player, roundNumber) {
  // Vencedor NÃO ganha imunidade — só recebe a dica secreta
  await db.setGameState(room.id, {
    phase: 'social',
    minigame_winner_jid: player.jid,
  });

  const winMsg = await ai.announceMinigameWinner(player.name, true);
  await wa.sendGroup(room.group_jid,
    `🏆 *${player.name.toUpperCase()} ACERTOU!*\n\n${winMsg}`
  );

  // Envia dica secreta críptica para o vencedor
  await wa.sleep(1000);
  await sendCrypticHintToWinner(room, player, roundNumber);
}

async function onMinigameTimeout(room) {
  const state = await db.getGameState(room.id);
  if (!state || state.minigame_winner_jid) return; // já foi resolvido

  await db.setGameState(room.id, { phase: 'social' });

  const msg = await ai.announceMinigameWinner('', false);
  await wa.sendGroup(room.group_jid,
    `⏱️ *Tempo esgotado!*\n\n${msg}`
  );

  await wa.sleep(1000);
  await startSocialWindow(room);
}

// ─── Dica críptica (Sala dos Troféus) ────────────────────────
async function sendCrypticHintToWinner(room, winner, roundNumber) {
  const holder = await db.getSecretHolder(room.id);
  if (!holder || !holder.curiosities) {
    await startSocialWindow(room);
    return;
  }

  const activePlayers = await db.getActivePlayers(room.id);
  const hint = await ai.generateCrypticHint(holder.curiosities, activePlayers);

  await wa.sendPrivate(winner.jid,
    `🏆 *SALA DOS TROFÉUS — Dica Exclusiva:*\n\n` +
    `"${hint}"\n\n` +
    `_Use essa informação com sabedoria. Ninguém mais sabe disso. 🤫_`
  );

  await startSocialWindow(room);
}

// ─── Janela Social ────────────────────────────────────────────
async function startSocialWindow(room) {
  const state = await db.getGameState(room.id);
  const roundNumber = state?.round_number || 1;

  await db.setGameState(room.id, {
    phase: 'social',
    social_end_time: new Date(Date.now() + SOCIAL_DURATION_MS).toISOString(),
    // NÃO resetar holder_messages aqui — capturas começam desde awaiting_minigame
  });

  const activePlayers = await db.getActivePlayers(room.id);
  const playerNames = activePlayers.map(p => p.name);

  const announcement = await ai.announceSocialWindow(roundNumber, activePlayers.length);
  await wa.sendGroup(room.group_jid,
    `💬 *JANELA SOCIAL ABERTA*\n\n` +
    `${announcement}\n\n` +
    `🗳️ Quando todos terminarem, o host manda *!votacao* para iniciar a votação.`
  );

  // Manda DM para TODOS os jogadores — milionário recebe missões, outros recebem dica de estratégia
  // (todos recebem DM para não revelar quem é o milionário)
  // Manda dica de investigação para TODOS (inclusive o milionário, para não revelar quem é)
  // Missões só foram enviadas UMA vez na distribuição inicial — não repete a cada rodada
  for (const player of activePlayers) {
    await wa.sendPrivate(player.jid,
      `🕵️ *Dica de Investigação — Rodada ${roundNumber}:*\n\n` +
      `Observe o comportamento de cada jogador no grupo durante os próximos 10 minutos.\n` +
      `Quem parece estar escondendo algo? Quem tenta desviar a atenção?\n\n` +
      `_Use a Janela Social com sabedoria!_ 👁️`
    );
    await wa.sleep(300);
  }

  // Provocações periódicas (continuam até o host fechar a janela)
  for (let i = 1; i <= 4; i++) {
    timers.setTimer(room.id, `provocation_${i}`, async () => {
      const currentState = await db.getGameState(room.id);
      if (currentState?.phase !== 'social') return;
      const activePl = await db.getActivePlayers(room.id);
      const eliminated = (await db.getPlayers(room.id)).filter(p => p.is_eliminated);
      const prov = await ai.generateSocialProvocation(roundNumber, activePl.length, eliminated.length);
      await wa.sendGroup(room.group_jid, `🔮 ${prov}`);
    }, PROVOCATION_INTERVAL_MS * i);
  }
  // Sem timer de fim — o host decide quando fechar com !votacao
}

// Disparado pelo comando !votacao do host
async function triggerVoting(room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'social') return false;
  await onSocialWindowEnd(room);
  return true;
}

async function onSocialWindowEnd(room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'social') return;

  for (let i = 1; i <= 4; i++) timers.clearTimer(room.id, `provocation_${i}`);

  // Verifica missões cumpridas pelo milionário
  await verifyHolderMissions(room, state);

  const voting = require('./voting');
  await voting.openVoting(room);
}

// Captura mensagens do milionário no grupo (chamado pelo messageHandler)
async function captureHolderMessage(text, playerJid, room) {
  const state = await db.getGameState(room.id);
  if (!state) return;
  const monitorPhases = ['awaiting_minigame', 'minigame', 'social'];
  if (!monitorPhases.includes(state.phase)) return;

  const holder = await db.getSecretHolder(room.id);
  if (!holder) return;
  // Compara JIDs normalizados
  const normHolderJid = wa.normalizeJid(holder.jid);
  const normSenderJid = wa.normalizeJid(playerJid);
  if (normHolderJid !== normSenderJid) return;

  const messages = state.holder_messages || [];
  messages.push(text);
  const completed = state.completed_missions || []; // índices de missões já cumpridas

  // Verifica se essa mensagem cumpriu alguma missão pendente
  const allMissions = await getMissionsForRound(room.id, state.round_number);
  const missions = allMissions.map(m => {
    try { return JSON.parse(m.mission_text); } catch { return null; }
  }).filter(Boolean);

  const newCompleted = [...completed];
  for (let i = 0; i < missions.length; i++) {
    if (newCompleted.includes(i)) continue;
    // Pergunta ao Gemini se essa mensagem específica cumpre a missão i
    try {
      const result = await ai.verifyMissionsCompleted([missions[i]], [text]);
      if (result[0]) {
        newCompleted.push(i);
        await wa.sendPrivate(holder.jid,
          `✨ *MISSÃO ${i + 1} CUMPRIDA!*\n\n` +
          `_"${missions[i].action}"_\n\n` +
          `🎁 Você garantiu: *${missions[i].benefit}*\n\n` +
          `Continue jogando normalmente. 🤫`
        );
        console.log(`[Mission] ${holder.name} cumpriu missão ${i + 1}`);
      }
    } catch (err) {
      console.error(`[Mission] erro verificando missão ${i + 1}:`, err.message);
    }
  }

  await db.setGameState(room.id, {
    holder_messages: messages,
    completed_missions: newCompleted,
  });
  console.log(`[Mission] Mensagem capturada (${messages.length} total). Cumpridas: ${newCompleted.length}/${missions.length}`);
}

// Verifica missões e aplica benefícios/punições
async function verifyHolderMissions(room, state) {
  const holder = await db.getSecretHolder(room.id);
  if (!holder) return;

  // Recupera missões salvas (estão como JSON strings)
  const dbModule = require('../db/supabase');
  const allMissions = await getMissionsForRound(room.id, state.round_number);
  if (!allMissions.length) return;

  const missions = allMissions.map(m => {
    try { return JSON.parse(m.mission_text); } catch { return null; }
  }).filter(Boolean);
  if (!missions.length) return;

  const holderMessages = state.holder_messages || [];
  console.log(`[Mission] Verificando ${missions.length} missões com ${holderMessages.length} mensagens do milionário`);

  // Usa o que já foi marcado como cumprido em tempo real
  const completedSet = new Set(state.completed_missions || []);

  let summary = '';
  for (let i = 0; i < missions.length; i++) {
    const m = missions[i];
    if (completedSet.has(i)) {
      summary += `✅ Missão ${i + 1}: ${m.action}\n   Benefício aplicado: ${m.benefit}\n\n`;
      await applyBenefit(room, holder, m.benefit);
    } else {
      summary += `❌ Missão ${i + 1}: ${m.action}\n   Punição aplicada: ${m.punishment}\n\n`;
      await applyPunishment(room, holder, m.punishment);
    }
  }

  await wa.sendPrivate(holder.jid,
    `🎯 *Resultado final das missões — Rodada ${state.round_number}:*\n\n${summary}`
  );
}

async function getMissionsForRound(roomId, roundNumber) {
  const fs = require('fs');
  const path = require('path');
  const DB_PATH = path.join(__dirname, '../../data/osegredo.json');
  if (!fs.existsSync(DB_PATH)) return [];
  const dbData = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  return (dbData.missions || []).filter(m => m.room_id === roomId && m.round_number === roundNumber);
}

async function applyBenefit(room, holder, benefit) {
  const lower = benefit.toLowerCase();
  if (lower.includes('imunidade')) {
    await db.updatePlayer(holder.id, { is_immune: true });
  }
  if (lower.includes('voto duplo') || lower.includes('voto 2x') || lower.includes('vale 2')) {
    await db.updatePlayer(holder.id, { vote_weight: 2 });
  }
  if (lower.includes('dica')) {
    await wa.sendPrivate(holder.jid, `🔍 *Dica bônus:* observe quem evita falar nas próximas votações.`);
  }
}

async function applyPunishment(room, holder, punishment) {
  const lower = punishment.toLowerCase();
  if (lower.includes('vulnerável') || lower.includes('vulneravel')) {
    await db.updatePlayer(holder.id, { vulnerable: true });
  }
  if (lower.includes('perde imunidade')) {
    await db.updatePlayer(holder.id, { is_immune: false });
  }
}

// Disparado pelo comando !minigame do host
async function triggerMinigame(room) {
  const state = await db.getGameState(room.id);
  console.log(`[triggerMinigame] phase=${state?.phase}`);
  if (!state) return false;
  if (state.phase !== 'awaiting_minigame') return false;
  const activePlayers = await db.getActivePlayers(room.id);
  await db.setGameState(room.id, { phase: 'minigame' });
  try {
    await startMinigame(room, state.round_number, activePlayers.length);
  } catch (err) {
    console.error(`[triggerMinigame] erro:`, err.message);
    await wa.sendGroup(room.group_jid,
      `❌ Erro ao gerar o minigame: ${err.message}\nTente *!minigame* de novo em alguns segundos.`
    );
    await db.setGameState(room.id, { phase: 'awaiting_minigame' });
    return false;
  }
  return true;
}

// Vitória automática quando sobram só 2 jogadores
async function declareMillionaireWinner(room) {
  const holder = await db.getSecretHolder(room.id);
  const activePlayers = await db.getActivePlayers(room.id);

  await db.updateRoomStatus(room.id, 'finished');
  await db.setGameState(room.id, { phase: 'finished' });
  timers.clearAllRoomTimers(room.id);

  if (!holder) {
    await wa.sendGroup(room.group_jid,
      `🎭 *FIM DE JOGO!* Restaram apenas ${activePlayers.length} jogador(es). Sem Milionário definido — empate técnico!`
    );
    return;
  }

  await wa.sendGroup(room.group_jid,
    `🎭 ━━━━━━━━━━━━━━━━━━━\n` +
    `       *FIM DE JOGO!*\n` +
    `━━━━━━━━━━━━━━━━━━━\n\n` +
    `Restaram apenas 2 jogadores e ninguém descobriu o Milionário!\n\n` +
    `💰 *${holder.name.toUpperCase()}* É O MILIONÁRIO! 💰\n\n` +
    `🏆 Vitória do Milionário — fugiu de todos até o fim!\n\n` +
    `Obrigado a todos por jogar "O Segredo"! 🎉`
  );

  await wa.sendPrivate(holder.jid,
    `🏆 *VOCÊ VENCEU "O SEGREDO"!*\n\n` +
    `Você manteve o milhão em segredo até o fim. Que jogada genial! 💰`
  );
}

module.exports = { startRound, checkMinigameAnswer, startSocialWindow, captureHolderMessage, triggerMinigame, triggerVoting };
