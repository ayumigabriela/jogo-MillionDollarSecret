const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const pregame = require('../phases/pregame');

const HELP_TEXT = `🎭 *O SEGREDO — Comandos:*

*Pré-jogo:*
!criar — Cria uma sala (use no grupo)
!entrar #CÓDIGO — Entra em uma sala
!iniciar — Inicia o jogo (apenas o host)

*Durante o jogo:*
!minigame — Host inicia o minigame da rodada (no grupo)
!votacao — Host fecha a janela social e abre a votação (no grupo)
!acusar [nome] — Acusa um jogador (1x por jogo)
!missao — Confirma que cumpriu uma missão (apenas o milionário, via DM)
!status — Mostra o status atual da sala
!regras — Explica as regras
!ajuda — Esta mensagem`;

// ─── Roteador de comandos ─────────────────────────────────────
async function handleCommand(command, args, senderJid, senderName, chatJid, isGroup) {
  switch (command) {
    case '!criar':
      return handleCreate(senderJid, senderName, chatJid, isGroup);
    case '!entrar':
      return handleJoin(args, senderJid, senderName, chatJid, isGroup);
    case '!iniciar':
      return handleStart(senderJid, chatJid, isGroup);
    case '!acusar':
      return handleAccuse(args, senderJid, senderName, chatJid, isGroup);
    case '!missao':
    case '!missão':
      return handleMissionDone(senderJid, chatJid, isGroup);
    case '!minigame':
      return handleMinigame(senderJid, chatJid, isGroup);
    case '!votacao':
    case '!votação':
      return handleStartVoting(senderJid, chatJid, isGroup);
    case '!status':
      return handleStatus(senderJid, chatJid, isGroup);
    case '!regras':
      return handleRules(chatJid, isGroup);
    case '!ajuda':
    case '!help':
      return wa.send(chatJid, HELP_TEXT);
    case '!cancelar':
      return handleCancel(senderJid, chatJid, isGroup);
  }
}

// ─── !criar ───────────────────────────────────────────────────
async function handleCreate(hostJid, hostName, chatJid, isGroup) {
  if (!isGroup) {
    await wa.sendPrivate(hostJid,
      `⚠️ O comando *!criar* deve ser enviado em um *grupo* do WhatsApp.\n` +
      `Adicione o bot ao grupo e tente novamente!`
    );
    return;
  }
  await pregame.createRoom(hostJid, chatJid, hostName);
}

// ─── !entrar ──────────────────────────────────────────────────
async function handleJoin(args, playerJid, playerName, chatJid, isGroup) {
  const code = args.trim().toUpperCase();

  if (!code || !code.startsWith('#')) {
    await wa.send(chatJid,
      `❌ Use o formato correto: *!entrar #CÓDIGO*\nEx: *!entrar #ABC123*`
    );
    return;
  }

  if (!isGroup) {
    // Enviado em DM — tenta localizar o grupo da sala
    const room = await db.getRoomByCode(code);
    if (!room) {
      await wa.sendPrivate(playerJid,
        `❌ Sala *${code}* não encontrada. Verifique o código.`
      );
      return;
    }
    await pregame.joinRoom(code, playerJid, playerName, room.group_jid);
  } else {
    await pregame.joinRoom(code, playerJid, playerName, chatJid);
  }
}

// ─── !iniciar ─────────────────────────────────────────────────
async function handleStart(hostJid, chatJid, isGroup) {
  if (!isGroup) {
    await wa.sendPrivate(hostJid, `⚠️ Use *!iniciar* no grupo do jogo.`);
    return;
  }

  const room = await db.getRoomByGroupJid(chatJid);
  if (!room) {
    await wa.sendGroup(chatJid, `❌ Nenhum jogo ativo neste grupo. Use *!criar* para começar.`);
    return;
  }

  if (room.host_jid !== hostJid) {
    await wa.sendGroup(chatJid,
      `⚠️ Apenas o host pode iniciar o jogo.`
    );
    return;
  }

  if (room.status !== 'waiting') {
    await wa.sendGroup(chatJid, `⚠️ O jogo já foi iniciado!`);
    return;
  }

  await pregame.startGame(room, hostJid);
}

// ─── !acusar ──────────────────────────────────────────────────
async function handleAccuse(args, accuserJid, accuserName, chatJid, isGroup) {
  if (!isGroup) {
    await wa.sendPrivate(accuserJid, `⚠️ Use *!acusar [nome]* no grupo.`);
    return;
  }

  const room = await db.getRoomByGroupJid(chatJid);
  if (!room || room.status !== 'playing') {
    await wa.sendGroup(chatJid, `❌ Nenhum jogo ativo para acusar.`);
    return;
  }

  const accuser = await db.getPlayerByJid(room.id, accuserJid);
  if (!accuser || accuser.is_eliminated) {
    await wa.sendGroup(chatJid, `❌ Você não está ativo neste jogo.`);
    return;
  }

  if (accuser.direct_accusation_used) {
    await wa.sendGroup(chatJid,
      `⚠️ *${accuserName}*, você já usou sua acusação direta neste jogo!`
    );
    return;
  }

  const targetName = args.trim();
  if (!targetName) {
    await wa.sendGroup(chatJid, `❌ Use: *!acusar [nome do suspeito]*`);
    return;
  }

  const target = await db.getPlayerByName(room.id, targetName);
  if (!target) {
    await wa.sendGroup(chatJid,
      `❌ Jogador "*${targetName}*" não encontrado ou já eliminado.`
    );
    return;
  }

  // Marca acusação como usada
  await db.updatePlayer(accuser.id, { direct_accusation_used: true });

  const holder = await db.getSecretHolder(room.id);
  const isCorrect = holder && target.jid === holder.jid;

  await wa.sendGroup(chatJid,
    `⚡ *ACUSAÇÃO DIRETA!*\n\n` +
    `*${accuserName}* aponta o dedo para *${target.name}*!\n\n` +
    `🔮 Verificando... aguardem!`
  );

  await wa.sleep(3000);

  if (isCorrect) {
    await wa.sendGroup(chatJid,
      `💥 *ACUSAÇÃO CORRETA!*\n\n` +
      `*${target.name}* TEM O SEGREDO!\n\n` +
      `🏆 *${accuserName}* VENCEU O JOGO! Parabéns!\n\n` +
      `Obrigado a todos por jogar "O Segredo"! 🎭`
    );

    await db.updateRoomStatus(room.id, 'finished');
    const timers = require('../utils/timers');
    timers.clearAllRoomTimers(room.id);
    await db.setGameState(room.id, { phase: 'finished' });
  } else {
    await wa.sendGroup(chatJid,
      `❌ *ACUSAÇÃO ERRADA!*\n\n` +
      `*${target.name}* não tem o segredo!\n\n` +
      `*${accuserName}* está *VULNERÁVEL* na próxima votação! ⚠️`
    );
    await db.updatePlayer(accuser.id, { vulnerable: true });
  }
}

// ─── !status ──────────────────────────────────────────────────
async function handleStatus(senderJid, chatJid, isGroup) {
  let room;
  if (isGroup) {
    room = await db.getRoomByGroupJid(chatJid);
  } else {
    room = await db.getPlayerRoom(senderJid);
  }

  if (!room) {
    await wa.send(chatJid, `❌ Nenhum jogo encontrado.`);
    return;
  }

  const players = await db.getPlayers(room.id);
  const active = players.filter(p => !p.is_eliminated);
  const eliminated = players.filter(p => p.is_eliminated);
  const state = await db.getGameState(room.id);

  const activeList = active.map(p =>
    `${p.is_immune ? '🛡️' : '👤'} ${p.name}${p.vulnerable ? ' ⚠️' : ''}`
  ).join('\n');

  const eliminatedList = eliminated.length > 0
    ? eliminated.map(p => `💀 ${p.name}`).join('\n')
    : 'Nenhum';

  await wa.send(chatJid,
    `📊 *Status — O Segredo*\n\n` +
    `Sala: ${room.code} | Fase: ${state?.phase || room.status}\n` +
    `Rodada: ${state?.round_number || 0}\n\n` +
    `*Jogadores ativos (${active.length}):*\n${activeList}\n\n` +
    `*Eliminados:*\n${eliminatedList}`
  );
}

// ─── !regras ──────────────────────────────────────────────────
async function handleRules(chatJid, isGroup) {
  await wa.send(chatJid,
    `📜 *REGRAS — O Segredo*\n\n` +
    `1️⃣ Um jogador é o *Milionário do Segredo* — só ele sabe quem é.\n` +
    `2️⃣ Os outros tentam descobrir o Milionário ao longo das rodadas.\n` +
    `3️⃣ Cada rodada tem: Minigame → Janela Social → Votação.\n` +
    `4️⃣ O mais votado é eliminado — mas pode fazer uma acusação de última hora!\n` +
    `5️⃣ Se acusar corretamente: volta ao jogo. Errou: sai normalmente.\n` +
    `6️⃣ *!acusar [nome]*: acusação direta (1x por jogo). Acertou = vença. Errou = fica vulnerável.\n` +
    `7️⃣ Com 2 jogadores restantes: confronto final + voto dos eliminados.\n\n` +
    `🏆 *Milionário vence* se chegar ao final sem ser descoberto.\n` +
    `🏆 *Outros vencem* se identificarem o Milionário.`
  );
}

// ─── !cancelar ────────────────────────────────────────────────
async function handleCancel(hostJid, chatJid, isGroup) {
  if (!isGroup) return;

  const room = await db.getRoomByGroupJid(chatJid);
  if (!room) {
    await wa.sendGroup(chatJid, `❌ Nenhum jogo ativo para cancelar.`);
    return;
  }

  if (room.host_jid !== hostJid) {
    await wa.sendGroup(chatJid, `⚠️ Apenas o host pode cancelar o jogo.`);
    return;
  }

  await db.updateRoomStatus(room.id, 'finished');
  await db.setGameState(room.id, { phase: 'finished' });
  const timers = require('../utils/timers');
  timers.clearAllRoomTimers(room.id);

  await wa.sendGroup(chatJid,
    `🛑 *Jogo cancelado pelo host.*\n\nUse *!criar* para iniciar um novo jogo.`
  );
}

// ─── !minigame ───────────────────────────────────────────────
async function handleMinigame(hostJid, chatJid, isGroup) {
  console.log(`[!minigame] sender=${hostJid} chat=${chatJid} isGroup=${isGroup}`);

  if (!isGroup) {
    await wa.sendPrivate(hostJid, `⚠️ Use *!minigame* no grupo do jogo.`);
    return;
  }

  const room = await db.getRoomByGroupJid(chatJid);
  if (!room) {
    console.log(`[!minigame] sala não encontrada para grupo ${chatJid}`);
    await wa.sendGroup(chatJid, `❌ Nenhum jogo ativo neste grupo.`);
    return;
  }

  console.log(`[!minigame] room.host_jid=${room.host_jid} sender=${hostJid}`);
  if (wa.normalizeJid(room.host_jid) !== wa.normalizeJid(hostJid)) {
    await wa.sendGroup(chatJid, `⚠️ Apenas o host pode iniciar o minigame.`);
    return;
  }

  const state = await db.getGameState(room.id);
  console.log(`[!minigame] fase atual=${state?.phase}`);

  const round = require('../phases/round');
  const ok = await round.triggerMinigame(room);
  if (!ok) {
    await wa.sendGroup(chatJid,
      `⚠️ Não é hora do minigame agora. Fase atual: *${state?.phase}*`
    );
  }
}

// ─── !votacao ────────────────────────────────────────────────
async function handleStartVoting(hostJid, chatJid, isGroup) {
  if (!isGroup) {
    await wa.sendPrivate(hostJid, `⚠️ Use *!votacao* no grupo do jogo.`);
    return;
  }
  const room = await db.getRoomByGroupJid(chatJid);
  if (!room) {
    await wa.sendGroup(chatJid, `❌ Nenhum jogo ativo neste grupo.`);
    return;
  }
  if (wa.normalizeJid(room.host_jid) !== wa.normalizeJid(hostJid)) {
    await wa.sendGroup(chatJid, `⚠️ Apenas o host pode iniciar a votação.`);
    return;
  }
  const round = require('../phases/round');
  const ok = await round.triggerVoting(room);
  if (!ok) {
    const state = await db.getGameState(room.id);
    await wa.sendGroup(chatJid, `⚠️ Não é hora da votação. Fase atual: *${state?.phase}*`);
  }
}

// ─── !missao ─────────────────────────────────────────────────
async function handleMissionDone(senderJid, chatJid, isGroup) {
  if (isGroup) {
    // Ignora silenciosamente se enviado no grupo — não revela nada
    return;
  }

  const room = await db.getPlayerRoom(senderJid);
  if (!room) return;

  const player = await db.getPlayerByJid(room.id, senderJid);
  if (!player) return;

  if (!player.has_secret) {
    await wa.sendPrivate(senderJid,
      `🤔 Esse comando é só para o Milionário do segredo.`
    );
    return;
  }

  // Feedback apenas em privado — nunca no grupo
  await wa.sendPrivate(senderJid,
    `✅ *Missão registrada!*\n\nBoa jogada. Continue assim e ninguém vai desconfiar de você. 🤫`
  );
}

module.exports = { handleCommand };
