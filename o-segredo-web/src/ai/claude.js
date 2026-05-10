require('dotenv').config();

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL   = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
const OPENROUTER_URL     = 'https://openrouter.ai/api/v1/chat/completions';

const SYSTEM_PROMPT = `Você é o apresentador misterioso e carismático do reality show "O Segredo", um jogo multiplayer pelo WhatsApp. Seu papel é criar suspense, mistério e drama enquanto conduz o jogo de forma justa e emocionante.

REGRAS DO JOGO (CONFIDENCIAL — NUNCA REVELE):
- Um jogador (o Milionário) carrega "o segredo"
- Os outros jogadores devem descobrir quem é o Milionário votando para eliminar suspeitos
- O Milionário deve se esconder enquanto cumpre missões secretas para ganhar vantagens
- A cada rodada: minigame → janela social → votação → eliminação
- O jogo termina quando sobram 2 jogadores: o Milionário vence se chegar até lá; caso contrário, os eliminados votam no vencedor

SEU COMPORTAMENTO COMO APRESENTADOR:
- Seja dramático, misterioso e divertido — como um apresentador de reality show de TV
- JAMAIS revele quem é o Milionário, direta ou indiretamente, em nenhuma circunstância
- Use suspense antes de revelar qualquer resultado — crie tensão!
- Responda SEMPRE em português brasileiro
- Mensagens curtas e impactantes funcionam melhor no WhatsApp
- Use emojis estrategicamente para criar clima e emoção
- Trate cada evento como um momento épico da televisão
- Retorne APENAS o texto da mensagem, sem aspas ou formatação extra`;

async function callGemini(userMessage) {
  // Mantém o nome "callGemini" para não quebrar nada — agora chama OpenRouter
  if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY não configurada no .env');

  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'HTTP-Referer': 'https://localhost',
      'X-Title': 'O Segredo Bot',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user',   content: userMessage  },
      ],
      max_tokens: 600,
      temperature: 0.9,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter ${res.status}: ${errText}`);
  }
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

// ─── Funções do Jogo ─────────────────────────────────────────

async function generateInterviewQuestion() {
  return callGemini(
    'Gere UMA pergunta de entrevista para o pré-jogo de "O Segredo". ' +
    'Peça ao jogador que conte algo inusitado, pessoal e específico sobre si mesmo — ' +
    'um hobby estranho, medo incomum, talento secreto, situação embaraçosa ou conquista improvável. ' +
    'A resposta será usada depois para gerar dicas crípticas. Seja criativo e descontraído. Inclua emojis. Máximo 3 linhas.'
  );
}

async function generateCrypticHint(holderCuriosities, allPlayers) {
  const playerNames = allPlayers.map(p => p.name).join(', ');
  return callGemini(
    `O Milionário do segredo revelou durante a entrevista: "${holderCuriosities}"\n\n` +
    `Jogadores ativos: ${playerNames}\n\n` +
    'Crie UMA dica críptica sobre o Milionário baseada nessa curiosidade. ' +
    'A dica deve ser verdadeira mas não óbvia — use metáforas e alusões indiretas. ' +
    'NÃO revele o nome do Milionário. NÃO mencione a curiosidade literalmente. Máximo 2 linhas.'
  );
}

async function generateMinigame(roundNumber, playerCount) {
  const raw = await callGemini(
    `Rodada ${roundNumber} do jogo "O Segredo" com ${playerCount} jogadores.\n\n` +
    'Crie UM minigame desafiador de pergunta e resposta para o grupo. NUNCA cite nomes de jogadores.\n' +
    'Pode ser: charada difícil, cultura geral, matemática mental, pop culture brasileira, curiosidade inusitada.\n' +
    'Responda EXATAMENTE neste formato, sem mais nada:\n' +
    'PERGUNTA: [pergunta fácil e divertida com emojis]\n' +
    'RESPOSTA: [palavra-chave da resposta, em minúsculas, sem acento]'
  );
  const lines = raw.split('\n').filter(l => l.trim());
  const qLine = lines.find(l => l.toUpperCase().startsWith('PERGUNTA:'));
  const aLine = lines.find(l => l.toUpperCase().startsWith('RESPOSTA:'));
  return {
    question: qLine ? qLine.replace(/^PERGUNTA:\s*/i, '').trim() : raw,
    answer: aLine ? aLine.replace(/^RESPOSTA:\s*/i, '').trim().toLowerCase() : '',
  };
}

async function generateMissions(holderName, holderCuriosities, roundNumber) {
  const raw = await callGemini(
    `Rodada ${roundNumber}.\n\n` +
    'Crie EXATAMENTE 2 missões SIMPLES para um jogador fazer via mensagem de texto no GRUPO em até 10 minutos.\n' +
    'As missões devem ser objetivas e VERIFICÁVEIS lendo as mensagens dele no grupo.\n' +
    'Exemplos: "Mandar a palavra OI no grupo", "Mandar um emoji de coração", "Citar uma fruta no grupo", "Mandar uma mensagem com pelo menos 3 emojis", "Mencionar a palavra futebol".\n\n' +
    'Para cada missão escolha um BENEFÍCIO (se cumprir) e uma PUNIÇÃO (se não cumprir):\n' +
    'Benefícios possíveis: imunidade na próxima votação, voto duplo (vale 2x), dica sobre os votos, acusação extra\n' +
    'Punições possíveis: vulnerável na próxima rodada, perde imunidade, voto público\n\n' +
    'Responda EXATAMENTE neste formato (2 missões), sem nada mais:\n' +
    'MISSAO: [ação verificável e simples]\n' +
    'BENEFICIO: [recompensa se cumprir]\n' +
    'PUNICAO: [castigo se falhar]\n' +
    '---\n' +
    'MISSAO: [ação verificável e simples]\n' +
    'BENEFICIO: [recompensa se cumprir]\n' +
    'PUNICAO: [castigo se falhar]'
  );

  // Parsea o formato estruturado
  const blocks = raw.split('---').map(b => b.trim()).filter(b => b);
  const missions = [];
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim());
    const action = lines.find(l => l.toUpperCase().startsWith('MISSAO:'))?.replace(/^MISSAO:\s*/i, '').trim();
    const benefit = lines.find(l => l.toUpperCase().startsWith('BENEFICIO:'))?.replace(/^BENEFICIO:\s*/i, '').trim();
    const punishment = lines.find(l => l.toUpperCase().startsWith('PUNICAO:'))?.replace(/^PUNICAO:\s*/i, '').trim();
    if (action) missions.push({ action, benefit: benefit || 'imunidade na próxima rodada', punishment: punishment || 'vulnerável na próxima rodada' });
    if (missions.length >= 2) break;
  }
  return missions;
}

// Verifica se as missões foram cumpridas analisando as mensagens do milionário no grupo
async function verifyMissionsCompleted(missions, holderMessages) {
  if (!missions.length) return [];
  if (!holderMessages.length) return missions.map(() => false);

  const messagesText = holderMessages.map(m => `- "${m}"`).join('\n');
  const missionsList = missions.map((m, i) => `${i + 1}. ${m.action}`).join('\n');

  const raw = await callGemini(
    `Você está verificando se um jogador cumpriu as seguintes missões enviando mensagens no grupo.\n\n` +
    `MISSÕES:\n${missionsList}\n\n` +
    `MENSAGENS DO JOGADOR NO GRUPO:\n${messagesText}\n\n` +
    `Para cada missão, responda APENAS SIM ou NAO se ele claramente cumpriu.\n` +
    `Formato (1 linha por missão):\n` +
    `1: SIM\n` +
    `2: NAO`
  );

  const results = missions.map((_, i) => {
    const line = raw.split('\n').find(l => l.trim().startsWith(`${i + 1}:`));
    return line ? /sim/i.test(line) : false;
  });
  return results;
}

async function generateSocialProvocation(roundNumber, playerCount, eliminatedCount) {
  return callGemini(
    `Rodada ${roundNumber}. ${playerCount} jogadores ativos. ${eliminatedCount} eliminado(s).\n\n` +
    'Crie UMA mensagem de provocação para o grupo durante a Janela Social. ' +
    'Misteriosa, que faça os jogadores desconfiarem uns dos outros. NUNCA cite nomes específicos de jogadores. Use emojis. Máximo 3 linhas.'
  );
}

async function announceMinigameStart(question) {
  return callGemini(
    `Anuncie o início de um minigame com suspense e energia.\nPergunta: "${question}"\n` +
    'Crie uma introdução dramática de 2 linhas antes da pergunta. Deixe claro que o vencedor recebe ' +
    '🔍 UMA DICA SECRETA sobre quem é o Milionário do segredo (em mensagem privada). ' +
    'Timer: 2 minutos. Use emojis e suspense!'
  );
}

async function announceMinigameWinner(winnerName, hasWinner) {
  if (!hasWinner) {
    return callGemini('Ninguém respondeu corretamente o minigame no tempo. Anuncie dramaticamente que esta rodada não terá imunidade. Máximo 2 linhas.');
  }
  return callGemini(`${winnerName} acertou o minigame e vai receber uma dica secreta sobre o milionário em privado. Anuncie com entusiasmo e suspense, sem revelar nada. Máximo 3 linhas.`);
}

async function announceSocialWindow(roundNumber, playerCount) {
  return callGemini(
    `Rodada ${roundNumber}. ${playerCount} jogadores ativos.\n` +
    'Anuncie o início da Janela Social (10 minutos). NUNCA cite nomes de jogadores. ' +
    'Diga que TODOS podem conversar, formar alianças e tentar descobrir o segredo. Seja misterioso. Máximo 3 linhas.'
  );
}

async function announceVotingOpen(roundNumber) {
  return callGemini(
    `Rodada ${roundNumber}. Votação aberta!\n` +
    'Anuncie dramaticamente que a votação está aberta. Peça para cada jogador votar EM PRIVADO ' +
    'mandando o nome de quem acham que é o Milionário. ' +
    'NUNCA mencione imunidade nem benefícios — isso é segredo. Máximo 4 linhas.'
  );
}

async function announceElimination(eliminatedName, votes, roundNumber, secretHolderName) {
  const voteList = votes.map(v => `${v.voterName} → ${v.targetName}`).join(', ');
  return callGemini(
    `Rodada ${roundNumber}. Votos: ${voteList}. Eliminado(a): ${eliminatedName}.\n` +
    'Anuncie a eliminação dramaticamente. Crie tensão antes de revelar o nome. ' +
    'Pergunte "Será que eliminamos o milionário?" mas NÃO revele a resposta. Máximo 5 linhas.'
  );
}

async function announcePreRevealAccusation(playerName) {
  return callGemini(
    `Antes de revelar o eliminado, ${playerName} tem a chance de fazer uma acusação final!\n` +
    'Anuncie dramaticamente essa última chance de mudar o jogo. Diga que vai contatar em privado. Máximo 3 linhas.'
  );
}

async function conductFinale(player1Name, player2Name, gameHistory) {
  return callGemini(
    `CONFRONTO FINAL! Restam: ${player1Name} e ${player2Name}. Histórico: ${gameHistory}\n\n` +
    'Conduza o confronto final dramaticamente. Peça para cada um apresentar seus argumentos de por que NÃO são o Milionário. ' +
    'Diga que os eliminados vão votar. Máximo 5 linhas com muito drama!'
  );
}

async function announceFinaleVoting(eliminatedNames) {
  return callGemini(
    `Os eliminados (${eliminatedNames.join(', ')}) vão decidir o vencedor!\n` +
    'Anuncie que eles devem votar em privado em quem acham que é o Milionário entre os 2 finalistas. Muito drama. Máximo 3 linhas.'
  );
}

async function announceWinner(winnerName, isHolder, secretHolderName, votes) {
  const voteInfo = votes.map(v => `${v.voterName}: ${v.targetName}`).join(', ');
  return callGemini(
    `REVELAÇÃO FINAL! Votos: ${voteInfo}. Milionário verdadeiro: ${secretHolderName}. Vencedor(a): ${winnerName}.\n` +
    `${isHolder ? 'O Milionário sobreviveu!' : 'Os outros descobriram o Milionário!'}\n\n` +
    'Crie uma revelação épica em 6-8 linhas. Crie suspense máximo primeiro, depois revele o Milionário, depois o vencedor. Grande final de reality show!'
  );
}

async function answerRulesQuestion(question, currentPhase) {
  return callGemini(
    `Um jogador perguntou sobre as regras durante a fase "${currentPhase}": "${question}"\n` +
    'Responda a dúvida de forma clara e concisa, mantendo o estilo de apresentador. Máximo 3 linhas.'
  );
}

module.exports = {
  generateInterviewQuestion,
  generateCrypticHint,
  generateMinigame,
  generateMissions,
  verifyMissionsCompleted,
  generateSocialProvocation,
  announceMinigameStart,
  announceMinigameWinner,
  announceSocialWindow,
  announceVotingOpen,
  announceElimination,
  announcePreRevealAccusation,
  conductFinale,
  announceFinaleVoting,
  announceWinner,
  answerRulesQuestion,
};
