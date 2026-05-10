const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const ai = require('../ai/claude');
const timers = require('../utils/timers');

const VOTING_TIMEOUT_MS = 3 * 60_000; // 3 minutos para votar

// ─── Abrir votação ────────────────────────────────────────────
async function openVoting(room) {
  const state = await db.getGameState(room.id);
  const roundNumber = state?.round_number || 1;
  const activePlayers = await db.getActivePlayers(room.id);

  await db.setGameState(room.id, { phase: 'voting', voting_open: true });

  const announcement = await ai.announceVotingOpen(roundNumber);

  await wa.sendGroup(room.group_jid,
    `🗳️ ━━━━━━━━━━━━━━━━━━━\n` +
    `    *HORA DA VOTAÇÃO!*\n` +
    `━━━━━━━━━━━━━━━━━━━\n\n` +
    `${announcement}\n\n` +
    `📩 Mande uma mensagem *PRIVADA* com o nome de quem você acha que é o Milionário.\n` +
    `⏱️ Você tem *3 minutos*!`
  );

  // DM para TODOS os jogadores ativos (mesmo imunes podem votar — não revela quem é imune)
  for (const player of activePlayers) {
    const eligibleTargets = activePlayers
      .filter(p => p.jid !== player.jid)
      .map(p => p.name)
      .join(', ');

    let extra = '';
    if (player.vote_weight && player.vote_weight > 1) {
      extra = `\n\n💎 *Bônus secreto:* seu voto vale ${player.vote_weight}x nesta rodada!`;
    }

    await wa.sendPrivate(player.jid,
      `🗳️ *Votação Aberta — Rodada ${roundNumber}*\n\n` +
      `Responda aqui com o nome de quem você acha que é o Milionário!\n\n` +
      `Jogadores: ${eligibleTargets}\n\n` +
      `_Escreva apenas o nome do jogador._ ✍️${extra}`
    );
    await wa.sleep(400);
  }

  // Timer para fechar votação automaticamente
  timers.setTimer(room.id, 'voting', async () => {
    const currentState = await db.getGameState(room.id);
    if (currentState?.phase === 'voting' && currentState?.voting_open) {
      await closeVoting(room);
    }
  }, VOTING_TIMEOUT_MS);
}

// ─── Processar voto individual ────────────────────────────────
async function processVote(text, voterJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'voting' || !state.voting_open) return;

  const voter = await db.getPlayerByJid(room.id, voterJid);
  if (!voter || voter.is_eliminated) return;

  const alreadyVoted = await db.hasVoted(room.id, state.round_number, voterJid);
  if (alreadyVoted) {
    await wa.sendPrivate(voterJid,
      `⚠️ Você já votou nesta rodada! Seu voto não pode ser alterado.`
    );
    return;
  }

  // Encontra o alvo pelo nome
  const target = await db.getPlayerByName(room.id, text.trim());

  if (!target) {
    await wa.sendPrivate(voterJid,
      `❌ Jogador "*${text.trim()}*" não encontrado.\n` +
      `Verifique o nome e tente novamente.`
    );
    return;
  }

  if (target.jid === voterJid) {
    await wa.sendPrivate(voterJid,
      `😅 Você não pode votar em si mesmo!`
    );
    return;
  }
  // Voto em jogador imune é ACEITO silenciosamente (não revela imunidade) — será descartado na contagem

  await db.castVote(room.id, state.round_number, voterJid, target.jid);

  await wa.sendPrivate(voterJid,
    `✅ Voto registrado! Você votou em *${target.name}*.\n` +
    `Aguarde os outros votarem... 🤐`
  );

  // Verifica se todos votaram
  const activePlayers = await db.getActivePlayers(room.id);
  const votingPlayers = activePlayers.filter(p => !p.is_immune);
  const votes = await db.getVotes(room.id, state.round_number);
  const roundVotes = votes.filter(v => !v.is_final_vote);

  if (roundVotes.length >= votingPlayers.length) {
    timers.clearTimer(room.id, 'voting');
    await closeVoting(room);
  }
}

// ─── Fechar votação e apurar resultado ───────────────────────
async function closeVoting(room) {
  const state = await db.getGameState(room.id);
  if (!state) return;

  await db.setGameState(room.id, { voting_open: false, phase: 'accusation' });

  const votes = await db.getVotes(room.id, state.round_number);
  const roundVotes = votes.filter(v => !v.is_final_vote);
  const allPlayersForTally = await db.getPlayers(room.id);

  // Contagem de votos: descarta votos em imunes; aplica peso (vote_weight) do votante
  const tally = {};
  for (const vote of roundVotes) {
    const target = allPlayersForTally.find(p => p.jid === vote.target_jid);
    if (!target || target.is_immune) continue; // imune não computa
    const voter = allPlayersForTally.find(p => p.jid === vote.voter_jid);
    const weight = (voter?.vote_weight && voter.vote_weight > 1) ? voter.vote_weight : 1;
    tally[vote.target_jid] = (tally[vote.target_jid] || 0) + weight;
  }

  // Limpa pesos e imunidade após apuração (efeitos só duram a rodada)
  for (const p of allPlayersForTally) {
    if (p.is_immune || (p.vote_weight && p.vote_weight > 1)) {
      await db.updatePlayer(p.id, { is_immune: false, vote_weight: 1 });
    }
  }

  if (Object.keys(tally).length === 0) {
    await wa.sendGroup(room.group_jid,
      `😶 *Nenhum voto registrado!*\n\nA rodada continua sem eliminação...`
    );
    await startNextRound(room);
    return;
  }

  // Encontra o mais votado
  const maxVotes = Math.max(...Object.values(tally));
  const topJids = Object.keys(tally).filter(jid => tally[jid] === maxVotes);

  // Empate → sorteia
  const eliminatedJid = topJids[Math.floor(Math.random() * topJids.length)];
  const eliminated = await db.getPlayerByJid(room.id, eliminatedJid);

  await wa.sendGroup(room.group_jid,
    `🗳️ *Votação encerrada!*\n\n` +
    `Apurando os votos com muito suspense...\n` +
    `🔮 O destino de alguém está prestes a ser revelado...`
  );

  await wa.sleep(3000);

  // Eliminação direta — sem chance de acusação reversa
  await executeElimination(room, eliminated, state.round_number, tally, false);
}

// ─── Acusação pré-revelação ──────────────────────────────────
async function processPreRevealAccusation(room, eliminated, roundNumber, tally) {
  const state = await db.getGameState(room.id);

  // Pergunta ao eliminado se quer fazer acusação
  const announcement = await ai.announcePreRevealAccusation(eliminated.name);
  await wa.sendGroup(room.group_jid, `⚡ ${announcement}`);

  await wa.sendPrivate(eliminated.jid,
    `⚡ *ÚLTIMA CHANCE!*\n\n` +
    `Você foi o mais votado nesta rodada.\n\n` +
    `Antes de ser eliminado, você pode apontar quem você acha que é o Milionário!\n\n` +
    `Me responda aqui com o nome do suspeito.\n` +
    `✅ Acertou = volta ao jogo!\n` +
    `❌ Errou = sai normalmente.\n\n` +
    `_(Responda em 60 segundos ou será eliminado automaticamente)_`
  );

  // Armazena contexto da acusação pendente
  await db.setGameState(room.id, {
    phase: 'accusation',
    accusations: { pending_jid: eliminated.jid, tally: JSON.stringify(tally) },
  });

  // Timer de 60s para resposta
  timers.setTimer(room.id, 'accusation', async () => {
    const currentState = await db.getGameState(room.id);
    if (currentState?.phase === 'accusation') {
      await executeElimination(room, eliminated, roundNumber, tally, false);
    }
  }, 60_000);
}

// ─── Processar resposta de acusação ──────────────────────────
async function processAccusationResponse(text, accuserJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'accusation') return;

  const pendingJid = state.accusations?.pending_jid;
  if (accuserJid !== pendingJid) return;

  timers.clearTimer(room.id, 'accusation');

  const accuser = await db.getPlayerByJid(room.id, accuserJid);
  const target = await db.getPlayerByName(room.id, text.trim());
  const holder = await db.getSecretHolder(room.id);

  const roundNumber = state.round_number;
  const tally = {};

  if (target && holder && target.jid === holder.jid) {
    // Acertou! Volta ao jogo
    await wa.sendGroup(room.group_jid,
      `💥 *ACUSAÇÃO CORRETA!*\n\n` +
      `*${accuser.name}* apontou o Milionário!\n` +
      `${accuser.name} *VOLTA AO JOGO!* 🎉\n\n` +
      `Mas o Milionário *${holder.name}* ainda não foi eliminado...`
    );

    // Acusador voltou, mas o milionário agora fica vulnerável
    await db.updatePlayer(accuser.id, { is_eliminated: false });
    await db.updatePlayer(holder.id, { vulnerable: true });

    // Elimina o milionário agora
    await executeElimination(room, holder, roundNumber, {}, true);
  } else {
    // Errou, sai normalmente
    const targetName = target?.name || text.trim();
    await wa.sendGroup(room.group_jid,
      `❌ *ACUSAÇÃO ERRADA!*\n\n` +
      `*${accuser.name}* apontou *${targetName}* mas estava errado(a).\n` +
      `A eliminação segue normalmente...`
    );

    await executeElimination(room, accuser, roundNumber, tally, false);
  }
}

// ─── Executar eliminação ─────────────────────────────────────
async function executeElimination(room, eliminated, roundNumber, tally, forcedByAccusation) {
  await db.updatePlayer(eliminated.id, { is_eliminated: true, is_immune: false });
  await db.updateRoomStatus(room.id, 'playing');

  const holder = await db.getSecretHolder(room.id);
  const activePlayers = await db.getActivePlayers(room.id);
  const allPlayers = await db.getPlayers(room.id);

  // Monta lista de votos para o anúncio
  const votes = await db.getVotes(room.id, roundNumber);
  const voteList = [];
  for (const vote of votes.filter(v => !v.is_final_vote)) {
    const voter = allPlayers.find(p => p.jid === vote.voter_jid);
    const target = allPlayers.find(p => p.jid === vote.target_jid);
    if (voter && target) voteList.push({ voterName: voter.name, targetName: target.name });
  }

  const announcement = await ai.announceElimination(
    eliminated.name,
    voteList,
    roundNumber,
    holder?.name || '???'
  );

  await wa.sendGroup(room.group_jid, `🔔 ${announcement}`);

  await wa.sendPrivate(eliminated.jid,
    `😢 *Você foi eliminado(a) em "O Segredo"!*\n\n` +
    `Acompanhe o jogo pelo grupo e torcida pelo seu favorito!`
  );

  await wa.sleep(3000);

  // Verifica se o milionário foi descoberto
  if (eliminated.jid === holder?.jid) {
    await wa.sendGroup(room.group_jid,
      `💡 *REVELAÇÃO:* O Milionário foi descoberto!\n\n` +
      `*${eliminated.name}* carregava o milhão!\n\n` +
      `💰 Mas o dinheiro não some... ele agora muda de cofre! 🔄`
    );
    await wa.sleep(3000);

    // Transfere o milhão para outro jogador aleatório (entre os ativos restantes)
    const remaining = (await db.getActivePlayers(room.id)).filter(p => p.jid !== eliminated.jid);
    if (remaining.length === 0) {
      await endGame(room, null, false);
      return;
    }
    const newHolder = remaining[Math.floor(Math.random() * remaining.length)];
    await db.updatePlayer(eliminated.id, { has_secret: false });
    await db.updatePlayer(newHolder.id, { has_secret: true });

    await wa.sendGroup(room.group_jid,
      `💰 *O MILHÃO MUDOU DE COFRE!*\n\n` +
      `Alguém entre os jogadores restantes acaba de receber o milhão...\n` +
      `🤫 Quem será? O jogo continua!`
    );
    await wa.sendPrivate(newHolder.jid,
      `💰 *VOCÊ AGORA TEM O MILHÃO!*\n\n` +
      `O Milionário anterior foi descoberto. O dinheiro foi transferido para o seu cofre.\n\n` +
      `Agora VOCÊ é o Milionário. Esconda-se, cumpra missões e sobreviva! 🔴`
    );
    // Avisa os demais (sem revelar quem é)
    const others = remaining.filter(p => p.jid !== newHolder.jid);
    for (const p of others) {
      await wa.sendPrivate(p.jid,
        `💰 *O milhão mudou de mãos!*\n\n` +
        `O Milionário anterior caiu, mas o dinheiro foi transferido para outro jogador entre vocês.\n` +
        `Continue investigando — agora é outro alvo! 🕵️`
      );
      await wa.sleep(300);
    }

    // Próxima rodada com novo milionário
    await wa.sleep(2000);
    await db.setGameState(room.id, { phase: 'playing' });
    const round = require('./round');
    await round.startRound(room);
    return;
  }

  // Próxima rodada ou confronto final
  await wa.sleep(2000);
  await db.setGameState(room.id, { phase: 'playing' });
  const round = require('./round');
  await round.startRound(room);
}

async function startNextRound(room) {
  await db.setGameState(room.id, { phase: 'playing' });
  const round = require('./round');
  await round.startRound(room);
}

async function endGame(room, winnerId, holderWon) {
  await db.updateRoomStatus(room.id, 'finished');
  await db.setGameState(room.id, { phase: 'finished' });
  const timersUtil = require('../utils/timers');
  timersUtil.clearAllRoomTimers(room.id);
}

module.exports = {
  openVoting,
  processVote,
  processAccusationResponse,
  executeElimination,
};
