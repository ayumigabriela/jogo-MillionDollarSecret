// ============================================================
// SIMULADOR DE "O SEGREDO" — testa o jogo no terminal
// Sem WhatsApp, sem amigos, sem QR code.
// Comandos: digite no terminal como se fosse o WhatsApp.
// ============================================================
require('dotenv').config();
const readline = require('readline');
const fs = require('fs');
const path = require('path');

// Limpa o banco para começar do zero
const DB_PATH = path.join(__dirname, 'data', 'osegredo.json');
if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

// ─── Mock do WhatsApp ───────────────────────────────────────
const wa = require('./src/utils/whatsapp');

// Cores ANSI para o terminal
const c = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  green: '\x1b[32m', cyan: '\x1b[36m', yellow: '\x1b[33m',
  magenta: '\x1b[35m', red: '\x1b[31m', blue: '\x1b[34m',
};

const GROUP_JID = 'sala-teste@g.us';
const PLAYERS = {
  ana:    { jid: '5511111111111@s.whatsapp.net', name: 'Ana' },
  bruno:  { jid: '5522222222222@s.whatsapp.net', name: 'Bruno' },
  carla:  { jid: '5533333333333@s.whatsapp.net', name: 'Carla' },
  diego:  { jid: '5544444444444@s.whatsapp.net', name: 'Diego' },
  host:   { jid: '5500000000000@s.whatsapp.net', name: 'Host' },
};

// Substitui as funções de envio do WhatsApp para imprimir no terminal
const fakeSock = {
  sendMessage: async (jid, { text }) => {
    if (jid === GROUP_JID) {
      console.log(`\n${c.cyan}${c.bold}[GRUPO]${c.reset}\n${c.cyan}${text}${c.reset}\n`);
    } else {
      const player = Object.values(PLAYERS).find(p => p.jid === jid || jid.startsWith(p.jid.split('@')[0]));
      const name = player?.name || jid.split('@')[0];
      console.log(`\n${c.magenta}${c.bold}[DM → ${name}]${c.reset}\n${c.magenta}${text}${c.reset}\n`);
    }
  },
};
wa.setSock(fakeSock);

// ─── Simulador de mensagens ─────────────────────────────────
const { handleMessage } = require('./src/handlers/messageHandler');

async function simulateMessage(playerKey, text, where = 'group') {
  const player = playerKey === 'host' ? PLAYERS.host : PLAYERS[playerKey];
  if (!player) {
    console.log(`${c.red}❌ Jogador "${playerKey}" não existe. Use: ${Object.keys(PLAYERS).join(', ')}${c.reset}`);
    return;
  }

  const isGroup = where === 'group';
  const remoteJid = isGroup ? GROUP_JID : player.jid;

  const fakeMsg = {
    key: {
      remoteJid,
      fromMe: false,
      participant: isGroup ? player.jid : undefined,
      id: 'msg_' + Date.now(),
    },
    message: { conversation: text },
    pushName: player.name,
  };

  console.log(`${c.dim}${c.yellow}>>> ${player.name} ${isGroup ? 'no grupo' : 'em DM'}: ${text}${c.reset}`);
  await handleMessage(fakeMsg);
}

// ─── Comandos do simulador ──────────────────────────────────
const HELP = `
${c.bold}${c.green}🎮 SIMULADOR DE O SEGREDO${c.reset}

${c.bold}Jogadores disponíveis:${c.reset} host, ana, bruno, carla, diego

${c.bold}Como simular mensagens:${c.reset}
  ${c.yellow}<jogador> <comando>${c.reset}             → manda no grupo
  ${c.yellow}<jogador> dm <texto>${c.reset}             → manda no privado

${c.bold}Exemplos:${c.reset}
  ${c.dim}host !criar${c.reset}                          → host cria a sala no grupo
  ${c.dim}ana !entrar #ABC123${c.reset}                  → ana entra na sala
  ${c.dim}host !iniciar${c.reset}                        → host inicia o jogo
  ${c.dim}ana dm meu hobby é cantar no chuveiro${c.reset} → ana responde a entrevista no privado
  ${c.dim}bruno dm Carla${c.reset}                       → bruno vota em Carla no privado

${c.bold}Comandos do simulador:${c.reset}
  ${c.yellow}/cenario${c.reset}    → roda um cenário automático (4 jogadores até o fim)
  ${c.yellow}/banco${c.reset}      → mostra o estado atual do banco
  ${c.yellow}/limpar${c.reset}     → reseta o banco
  ${c.yellow}/ajuda${c.reset}      → mostra esta mensagem
  ${c.yellow}/sair${c.reset}       → encerra o simulador
`;

async function runScenario() {
  console.log(`\n${c.green}${c.bold}🎬 Rodando cenário automático com 4 jogadores...${c.reset}\n`);
  await simulateMessage('host', '!criar');
  await sleep(500);

  // Pega o código gerado
  const dbStr = fs.readFileSync(DB_PATH, 'utf8');
  const db = JSON.parse(dbStr);
  const code = db.rooms[0].code;
  console.log(`${c.dim}Código capturado: ${code}${c.reset}`);

  await simulateMessage('ana',   `!entrar ${code}`);    await sleep(300);
  await simulateMessage('bruno', `!entrar ${code}`);    await sleep(300);
  await simulateMessage('carla', `!entrar ${code}`);    await sleep(300);
  await simulateMessage('diego', `!entrar ${code}`);    await sleep(300);

  await simulateMessage('host', '!iniciar'); await sleep(2000);

  console.log(`\n${c.green}🎯 Jogo iniciado! Agora simule respostas das entrevistas:${c.reset}`);
  console.log(`${c.dim}  ana dm <resposta>${c.reset}`);
  console.log(`${c.dim}  bruno dm <resposta>${c.reset}`);
  console.log(`${c.dim}  carla dm <resposta>${c.reset}`);
  console.log(`${c.dim}  diego dm <resposta>${c.reset}\n`);
}

function showBanco() {
  if (!fs.existsSync(DB_PATH)) {
    console.log(`${c.red}Banco vazio (nenhum jogo iniciado).${c.reset}`);
    return;
  }
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  console.log(`\n${c.bold}═══ ESTADO DO BANCO ═══${c.reset}`);
  console.log(`${c.cyan}Salas:${c.reset}`, db.rooms.map(r => `${r.code} (${r.status})`).join(', ') || 'nenhuma');
  console.log(`${c.cyan}Jogadores:${c.reset}`);
  for (const p of db.players) {
    const flags = [
      p.has_secret && '🔴 PORTADOR',
      p.is_eliminated && '💀 eliminado',
      p.is_immune && '🛡️ imune',
      p.interview_done && '✅ entrevistado',
    ].filter(Boolean).join(' ');
    console.log(`  - ${p.name}: ${flags || 'ativo'}`);
  }
  if (db.game_state.length) {
    const s = db.game_state[0];
    console.log(`${c.cyan}Estado:${c.reset} fase=${s.phase}, rodada=${s.round_number}`);
    if (s.interview_current_jid) {
      const p = db.players.find(p => p.jid === s.interview_current_jid);
      console.log(`${c.cyan}Entrevistando agora:${c.reset} ${p?.name || s.interview_current_jid}`);
    }
  }
  console.log();
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── Loop interativo ─────────────────────────────────────────
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: `${c.green}> ${c.reset}` });

console.log(HELP);
rl.prompt();

rl.on('line', async (line) => {
  const input = line.trim();
  if (!input) { rl.prompt(); return; }

  try {
    if (input === '/sair' || input === '/exit') {
      console.log(`${c.green}👋 Até mais!${c.reset}`);
      process.exit(0);
    }
    if (input === '/ajuda' || input === '/help') {
      console.log(HELP);
    } else if (input === '/cenario') {
      await runScenario();
    } else if (input === '/banco') {
      showBanco();
    } else if (input === '/limpar') {
      if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
      console.log(`${c.green}✅ Banco limpo${c.reset}`);
    } else {
      // Parse: <player> [dm] <texto>
      const parts = input.split(' ');
      const player = parts[0].toLowerCase();
      let where = 'group';
      let textParts = parts.slice(1);
      if (textParts[0]?.toLowerCase() === 'dm') {
        where = 'dm';
        textParts = textParts.slice(1);
      }
      const text = textParts.join(' ');
      if (!text) {
        console.log(`${c.red}❌ Faltou o texto da mensagem.${c.reset}`);
      } else {
        await simulateMessage(player, text, where);
      }
    }
  } catch (err) {
    console.error(`${c.red}❌ Erro: ${err.message}${c.reset}`);
  }

  await sleep(200);
  rl.prompt();
});
