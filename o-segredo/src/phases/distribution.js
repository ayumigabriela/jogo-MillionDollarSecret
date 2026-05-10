const db = require('../db/supabase');
const wa = require('../utils/whatsapp');
const ai = require('../ai/claude');

async function distributeSecret(room) {
  const players = await db.getActivePlayers(room.id);

  // Sorteia aleatoriamente o milionário
  const holderIndex = Math.floor(Math.random() * players.length);
  const holder = players[holderIndex];

  // Marca o milionário no banco
  await db.updatePlayer(holder.id, { has_secret: true });

  // Notifica cada jogador em privado
  for (const player of players) {
    if (player.jid === holder.jid) {
      await wa.sendPrivate(player.jid,
        `🔴 *VOCÊ TEM O SEGREDO!*\n\n` +
        `Você é o *Milionário*. Não revele isso a ninguém.\n` +
        `Sua missão: chegar ao final sem ser descoberto.\n\n` +
        `Suas missões secretas chegam em instantes... 🎯`
      );
    } else {
      await wa.sendPrivate(player.jid,
        `⚪ *Você NÃO tem o segredo.*\n\n` +
        `Sua missão: descobrir quem é o Milionário antes de ser eliminado.\n\n` +
        `Use a Janela Social, observe comportamentos e vote com sabedoria. 🕵️`
      );
    }
    await wa.sleep(500);
  }

  console.log(`[Distribution] Milionário sorteado: ${holder.name}`);
  // Missões agora são geradas no início de cada rodada (em round.startRound)

  await db.updateRoomStatus(room.id, 'playing');
  await db.setGameState(room.id, { phase: 'playing' });

  // Anuncia início das rodadas
  await wa.sendGroup(room.group_jid,
    `🎭 *Papéis distribuídos!*\n\n` +
    `Cada jogador sabe seu papel. O jogo começa AGORA!\n\n` +
    `🔴 Alguém entre vocês guarda o segredo...\n` +
    `⚪ Os outros devem descobri-lo antes do fim.\n\n` +
    `*Que o melhor jogador vença!* 🏆`
  );

  await wa.sleep(2000);

  // Inicia a primeira rodada
  const round = require('./round');
  await round.startRound(room);
}

module.exports = { distributeSecret };
