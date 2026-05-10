const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const ai = require('../ai/claude');
const timers = require('../utils/timers');

const FINALE_VOTE_TIMEOUT_MS = 3 * 60_000;

// ─── Iniciar confronto final ──────────────────────────────────
async function startFinale(room) {
  const activePlayers = await db.getActivePlayers(room.id);
  const allPlayers = await db.getPlayers(room.id);
  const holder = await db.getSecretHolder(room.id);

  await db.updateRoomStatus(room.id, 'finale');
  await db.setGameState(room.id, { phase: 'finale', finale_voting: false });

  const eliminatedPlayers = allPlayers.filter(p => p.is_eliminated);

  await wa.sendGroup(room.group_jid,
    `🚨 ━━━━━━━━━━━━━━━━━━━\n` +
    `  *CONFRONTO FINAL!*\n` +
    `━━━━━━━━━━━━━━━━━━━\n\n` +
    `Restam apenas *${activePlayers[0].name}* e *${activePlayers[1].name}*!\n\n` +
    `🔴 Um deles carrega o segredo...\n` +
    `⚪ O outro é inocente...\n\n` +
    `Quem revelará a verdade? 👁️`
  );

  await wa.sleep(3000);

  // Conduza o confronto via IA
  const gameHistory = `${eliminatedPlayers.length} jogadores eliminados durante ${allPlayers.length - 2} rodadas.`;
  const finaleText = await ai.conductFinale(
    activePlayers[0].name,
    activePlayers[1].name,
    gameHistory
  );

  await wa.sendGroup(room.group_jid, finaleText);

  // Pede justificativas a cada finalista
  await wa.sleep(2000);
  for (const player of activePlayers) {
    await wa.sendPrivate(player.jid,
      `🎤 *CONFRONTO FINAL*\n\n` +
      `É hora de se defender! Escreva aqui no privado a sua justificativa — ` +
      `por que você NÃO é o Milionário do segredo?\n\n` +
      `Vou compartilhar sua resposta com o grupo anonimamente. 🎭`
    );
    await wa.sleep(500);
  }

  // Coleta justificativas por 90 segundos
  await db.setGameState(room.id, {
    phase: 'finale_arguments',
    accusations: { arguments: {}, finalists: activePlayers.map(p => p.jid) },
  });

  timers.setTimer(room.id, 'finale_arguments', async () => {
    await openFinaleVoting(room, activePlayers, eliminatedPlayers);
  }, 90_000);
}

// ─── Processar justificativa do finalista ────────────────────
async function processFinalistArgument(text, playerJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'finale_arguments') return;

  const finalists = state.accusations?.finalists || [];
  if (!finalists.includes(playerJid)) return;

  const args = state.accusations?.arguments || {};
  if (args[playerJid]) return; // já enviou argumento

  const player = await db.getPlayerByJid(room.id, playerJid);
  if (!player) return;

  args[playerJid] = text;
  await db.setGameState(room.id, {
    accusations: { ...state.accusations, arguments: args },
  });

  await wa.sendPrivate(playerJid, `✅ Argumento registrado! Aguarde o voto final...`);

  // Posta argumento anonimamente no grupo
  await wa.sendGroup(room.group_jid,
    `💬 *Argumento de um finalista:*\n\n"${text}"`
  );

  // Se ambos enviaram, abre votação imediatamente
  const finalistCount = finalists.length;
  if (Object.keys(args).length >= finalistCount) {
    timers.clearTimer(room.id, 'finale_arguments');
    const activePlayers = await db.getActivePlayers(room.id);
    const allPlayers = await db.getPlayers(room.id);
    const eliminatedPlayers = allPlayers.filter(p => p.is_eliminated);
    await openFinaleVoting(room, activePlayers, eliminatedPlayers);
  }
}

// ─── Abrir votação final dos eliminados ─────────────────────
async function openFinaleVoting(room, finalists, eliminatedPlayers) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase === 'finale_vote' || state.finale_voting) return;

  await db.setGameState(room.id, { phase: 'finale_vote', finale_voting: true });

  if (eliminatedPlayers.length === 0) {
    // Sem eliminados → resolve aleatoriamente
    await resolveFinale(room, finalists);
    return;
  }

  const finalistNames = finalists.map(p => p.name).join(' ou ');
  const announcement = await ai.announceFinaleVoting(eliminatedPlayers.map(p => p.name));

  await wa.sendGroup(room.group_jid,
    `⚖️ *VOTO DECISIVO!*\n\n${announcement}\n\n` +
    `Elegíveis: *${finalistNames}*`
  );

  const roundNumber = state.round_number || 1;

  for (const eliminated of eliminatedPlayers) {
    const finalistList = finalists.map(p => p.name).join(', ');
    await wa.sendPrivate(eliminated.jid,
      `⚖️ *SEU VOTO DECIDE O JOGO!*\n\n` +
      `Você acha que quem tem o segredo é:\n${finalistList}\n\n` +
      `Me responda com o nome de quem você acha que é o *Milionário*! 🔍`
    );
    await wa.sleep(400);
  }

  // Timer para fechar votação
  timers.setTimer(room.id, 'finale_vote', async () => {
    const currentState = await db.getGameState(room.id);
    if (currentState?.phase === 'finale_vote') {
      await resolveFinale(room, finalists);
    }
  }, FINALE_VOTE_TIMEOUT_MS);
}

// ─── Processar voto final ─────────────────────────────────────
async function processFinaleVote(text, voterJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'finale_vote' || !state.finale_voting) return;

  const voter = await db.getPlayerByJid(room.id, voterJid);
  if (!voter || !voter.is_eliminated) return;

  const roundNumber = state.round_number || 1;
  const alreadyVoted = await db.hasVoted(room.id, roundNumber, voterJid, true);
  if (alreadyVoted) {
    await wa.sendPrivate(voterJid, `⚠️ Você já votou! Não é possível alterar.`);
    return;
  }

  const target = await db.getPlayerByName(room.id, text.trim());
  if (!target || target.is_eliminated) {
    await wa.sendPrivate(voterJid,
      `❌ Jogador não encontrado entre os finalistas. Tente novamente.`
    );
    return;
  }

  await db.castVote(room.id, roundNumber, voterJid, target.jid, true);
  await wa.sendPrivate(voterJid, `✅ Voto registrado! Você votou em *${target.name}*.`);

  // Verifica se todos os eliminados votaram
  const allPlayers = await db.getPlayers(room.id);
  const eliminatedPlayers = allPlayers.filter(p => p.is_eliminated);
  const votes = await db.getVotes(room.id, roundNumber, true);

  if (votes.length >= eliminatedPlayers.length) {
    timers.clearTimer(room.id, 'finale_vote');
    const activePlayers = await db.getActivePlayers(room.id);
    await resolveFinale(room, activePlayers);
  }
}

// ─── Resolver e revelar o final ───────────────────────────────
async function resolveFinale(room, finalists) {
  const state = await db.getGameState(room.id);
  const holder = await db.getSecretHolder(room.id);
  const roundNumber = state?.round_number || 1;
  const allPlayers = await db.getPlayers(room.id);

  const finalVotes = await db.getVotes(room.id, roundNumber, true);

  // Contagem: votes apontam para quem acreditam ser o milionário
  const tally = {};
  for (const vote of finalVotes) {
    tally[vote.target_jid] = (tally[vote.target_jid] || 0) + 1;
  }

  // O milionário é eliminado se a maioria apontar corretamente
  const holderVotes = holder ? (tally[holder.jid] || 0) : 0;
  const totalVotes = finalVotes.length;
  const holderFound = totalVotes > 0 && holderVotes > totalVotes / 2;

  const voteList = finalVotes.map(v => {
    const voter = allPlayers.find(p => p.jid === v.voter_jid);
    const target = allPlayers.find(p => p.jid === v.target_jid);
    return { voterName: voter?.name || '?', targetName: target?.name || '?' };
  });

  let winner;
  if (holderFound) {
    // Detectores ganharam: vence o finalista inocente
    winner = finalists.find(p => p.jid !== holder?.jid) || finalists[0];
  } else {
    // Milionário sobreviveu: vence o milionário
    winner = holder || finalists[0];
  }

  await wa.sendGroup(room.group_jid,
    `🎭 *O MOMENTO MAIS AGUARDADO...*\n\n` +
    `Os votos foram contabilizados.\n` +
    `O destino está traçado.\n\n` +
    `*Preparem-se para a GRANDE REVELAÇÃO!* 🔮`
  );

  await wa.sleep(4000);

  const revelation = await ai.announceWinner(
    winner.name,
    winner.jid === holder?.jid,
    holder?.name || '???',
    voteList
  );

  await wa.sendGroup(room.group_jid, revelation);

  // Finaliza o jogo
  await db.updateRoomStatus(room.id, 'finished');
  await db.setGameState(room.id, { phase: 'finished', finale_voting: false });
  timers.clearAllRoomTimers(room.id);

  await wa.sleep(3000);
  await wa.sendGroup(room.group_jid,
    `🎉 *Obrigado por jogar "O Segredo"!*\n\n` +
    `Para criar uma nova partida, mande *!criar* no grupo.\n` +
    `Até a próxima! 🎭`
  );
}

module.exports = {
  startFinale,
  processFinalistArgument,
  processFinaleVote,
};
