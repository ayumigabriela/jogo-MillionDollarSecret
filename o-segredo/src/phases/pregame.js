const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const ai = require('../ai/claude');

// ─── Criar sala ───────────────────────────────────────────────
async function createRoom(hostJid, groupJid, hostName) {
  // Verifica se já existe sala ativa nesse grupo
  const existing = await db.getRoomByGroupJid(groupJid);
  if (existing && existing.status !== 'finished') {
    await wa.sendGroup(groupJid,
      `⚠️ Já existe um jogo ativo neste grupo (${existing.code}).\n` +
      `Status: *${existing.status}*\n` +
      `Use *!cancelar* para encerrar o jogo atual antes de criar um novo.`
    );
    return null;
  }

  const room = await db.createRoom(hostJid, groupJid);
  await db.setGameState(room.id, { phase: 'waiting' });

  // Adiciona automaticamente todos os membros do grupo (exceto o bot/host)
  const sock = wa.getSock();
  let addedCount = 0;
  let addedNames = [];
  try {
    const metadata = await sock.groupMetadata(groupJid);
    const botJid = wa.normalizeJid(sock.user?.id);

    for (const participant of metadata.participants) {
      const pJid = wa.normalizeJid(participant.id);
      // Pula o próprio bot (host)
      if (pJid === botJid) continue;

      // Tenta pegar o nome de exibição (push name) ou usa o número
      const name = participant.notify || participant.name || pJid.split('@')[0];

      try {
        await db.addPlayer(room.id, pJid, name, false);
        addedNames.push(name);
        addedCount++;
      } catch (err) {
        // Ignora se já existe (UNIQUE constraint)
      }
    }
  } catch (err) {
    console.error('[createRoom] Erro ao buscar membros do grupo:', err.message);
  }

  await wa.sendGroup(groupJid,
    `🎭 *O SEGREDO* foi criado!\n\n` +
    `Código da sala: *${room.code}*\n\n` +
    `✅ ${addedCount} jogador(es) adicionado(s) automaticamente:\n` +
    `${addedNames.join(', ')}\n\n` +
    `Quando estiverem prontos, o host manda *!iniciar* 🎬\n\n` +
    `_Se quiser adicionar alguém manualmente: *!entrar ${room.code}*_`
  );

  return room;
}

// ─── Entrar na sala ───────────────────────────────────────────
async function joinRoom(code, playerJid, playerName, groupJid) {
  const room = await db.getRoomByCode(code);

  if (!room) {
    await wa.sendGroup(groupJid,
      `❌ Sala *${code}* não encontrada. Verifique o código e tente novamente.`
    );
    return false;
  }

  if (room.status !== 'waiting') {
    await wa.sendGroup(groupJid,
      `⚠️ Este jogo já começou. Não é possível entrar agora.`
    );
    return false;
  }

  const players = await db.getPlayers(room.id);

  if (players.length >= 6) {
    await wa.sendGroup(groupJid,
      `❌ A sala já está cheia (máximo 6 jogadores).`
    );
    return false;
  }

  const alreadyIn = players.find(p => p.jid === playerJid);
  if (alreadyIn) {
    await wa.sendGroup(groupJid,
      `⚠️ *${playerName}*, você já está na sala!`
    );
    return false;
  }

  await db.addPlayer(room.id, playerJid, playerName);

  const updatedPlayers = await db.getPlayers(room.id);
  const names = updatedPlayers.map(p => p.name).join(', ');

  await wa.sendGroup(groupJid,
    `✅ *${playerName}* entrou no jogo!\n\n` +
    `Jogadores (${updatedPlayers.length}/6): ${names}\n\n` +
    `${updatedPlayers.length < 4 ? `Aguardando mais ${4 - updatedPlayers.length} jogador(es)...` : 'Pronto para começar! Host mande *!iniciar* 🚀'}`
  );

  return true;
}

// ─── Iniciar jogo + Entrevista ────────────────────────────────
async function startGame(room, hostJid) {
  const players = await db.getPlayers(room.id);

  const MIN_PLAYERS = process.env.TEST_MODE === 'true' ? parseInt(process.env.MIN_PLAYERS || '1') : 4;
  if (players.length < MIN_PLAYERS) {
    await wa.sendGroup(room.group_jid,
      `⚠️ Precisamos de pelo menos *${MIN_PLAYERS} jogador(es)* para começar.\n` +
      `Atualmente: ${players.length} jogador(es).`
    );
    return false;
  }

  await db.updateRoomStatus(room.id, 'interview');

  const queue = players.map(p => p.jid);
  await db.setGameState(room.id, {
    phase: 'interview',
    interview_queue: queue,
    interview_current_jid: null,
  });

  const names = players.map(p => p.name).join(', ');
  await wa.sendGroup(room.group_jid,
    `🎬 *O SEGREDO* começa agora!\n\n` +
    `Jogadores: ${names}\n\n` +
    `📱 Vou contatar cada jogador em *privado* para uma entrevista rápida.\n` +
    `Não deixe de responder a mensagem do bot! 🎭`
  );

  // Gera a pergunta UMA vez (com fallback) e DM para TODOS em paralelo
  console.log(`[startGame] Gerando pergunta de entrevista...`);
  let question;
  try {
    question = await ai.generateInterviewQuestion();
    console.log(`[startGame] Pergunta gerada: "${question.substring(0, 60)}..."`);
  } catch (err) {
    console.error(`[startGame] Erro ao gerar pergunta, usando fallback:`, err.message);
    question = '🎭 Me conta algo inusitado sobre você que seus amigos não sabem? Pode ser um hobby estranho, medo, talento secreto ou situação engraçada!';
  }

  // Manda DM para TODOS os jogadores ao mesmo tempo (em paralelo)
  console.log(`[startGame] Enviando entrevista para ${players.length} jogadores...`);
  for (const player of players) {
    console.log(`[startGame] DM → ${player.name} (${player.jid})`);
    await wa.sendPrivate(player.jid,
      `🎤 *Entrevista Secreta — O Segredo*\n\n` +
      `${question}\n\n` +
      `_Sua resposta é confidencial e será usada durante o jogo. Seja criativo!_`
    );
    await wa.sleep(300);
  }

  // Salva a pergunta e marca todos como fila de entrevista
  await db.setGameState(room.id, {
    interview_queue: queue,
    interview_question: question,
    interview_current_jid: null, // qualquer um pode responder
  });

  return true;
}

// ─── Mantida para compatibilidade ─────────────────────────────
async function conductNextInterview(roomId, groupJid, question) {
  // Não usado mais — agora todos recebem ao mesmo tempo no startGame
}

// ─── Processar resposta da entrevista ────────────────────────
async function processInterviewResponse(text, playerJid, room) {
  const state = await db.getGameState(room.id);
  if (!state || state.phase !== 'interview') return;

  const player = await db.getPlayerByJid(room.id, playerJid);
  if (!player || player.interview_done) return;

  // Salva curiosidades
  await db.updatePlayer(player.id, {
    curiosities: text,
    interview_done: true,
  });

  await wa.sendPrivate(playerJid,
    `✅ Anotei! Obrigado pela sua resposta, *${player.name}*.\n` +
    `Aguarde os outros jogadores responderem... 🤫`
  );

  // Verifica se todos já responderam
  const allPlayers = await db.getPlayers(room.id);
  const pending = allPlayers.filter(p => !p.interview_done);
  console.log(`[Interview] ${player.name} respondeu. Pendentes: ${pending.length}`);

  if (pending.length === 0) {
    await allInterviewsDone(room.id, room.group_jid);
  }
}

async function allInterviewsDone(roomId, groupJid) {
  await db.setGameState(roomId, { phase: 'distribution' });
  await db.updateRoomStatus(roomId, 'distribution');

  await wa.sendGroup(groupJid,
    `✅ *Entrevistas concluídas!*\n\n` +
    `🔮 Agora vou distribuir os papéis secretamente...\n` +
    `Fiquem atentos às suas mensagens privadas! 👁️`
  );

  // Dispara a fase de distribuição
  const distribution = require('./distribution');
  const room = await require('../db/supabase').getRoomByGroupJid(groupJid);
  if (room) await distribution.distributeSecret(room);
}

module.exports = { createRoom, joinRoom, startGame, processInterviewResponse };
