// ============================================================
// SIMULADOR WEB DE "O SEGREDO"
// Abre no navegador http://localhost:3000
// ============================================================
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');

// Limpa o banco para começar zerado
const DB_PATH = path.join(__dirname, 'data', 'osegredo.json');
if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

const wa = require('./src/utils/whatsapp');

const GROUP_JID = 'sala-teste@g.us';
const PLAYERS = {
  ana:    { jid: '5511111111111@s.whatsapp.net', name: 'Ana',   color: '#e74c3c' },
  bruno:  { jid: '5522222222222@s.whatsapp.net', name: 'Bruno', color: '#3498db' },
  carla:  { jid: '5533333333333@s.whatsapp.net', name: 'Carla', color: '#2ecc71' },
  diego:  { jid: '5544444444444@s.whatsapp.net', name: 'Diego', color: '#f39c12' },
  host:   { jid: '5500000000000@s.whatsapp.net', name: 'Host',  color: '#9b59b6' },
};

const sseClients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(payload);
}

// ─── Mock do socket Baileys ─────────────────────────────────
const fakeSock = {
  user: { id: '5500000000000@s.whatsapp.net' },
  sendMessage: async (jid, { text }) => {
    let target = 'unknown';
    let targetName = '?';
    if (jid === GROUP_JID) {
      target = 'group';
      targetName = 'GRUPO';
    } else {
      const player = Object.values(PLAYERS).find(p =>
        p.jid === jid || jid.startsWith(p.jid.split('@')[0])
      );
      if (player) {
        target = Object.keys(PLAYERS).find(k => PLAYERS[k].jid === player.jid);
        targetName = player.name;
      }
    }
    broadcast('message', { target, targetName, text, ts: Date.now() });
    console.log(`[→ ${targetName}] ${text.substring(0, 100)}`);
  },
  groupMetadata: async (gJid) => ({
    id: gJid,
    subject: 'Sala Teste',
    participants: Object.values(PLAYERS).map(p => ({
      id: p.jid,
      notify: p.name,
      name: p.name,
    })),
  }),
};
wa.setSock(fakeSock);

const { handleMessage } = require('./src/handlers/messageHandler');

async function simulateMessage(playerKey, text, where) {
  const player = PLAYERS[playerKey];
  if (!player) return;
  const isGroup = where === 'group';
  const remoteJid = isGroup ? GROUP_JID : player.jid;
  const fakeMsg = {
    key: { remoteJid, fromMe: false, participant: isGroup ? player.jid : undefined, id: 'msg_' + Date.now() },
    message: { conversation: text },
    pushName: player.name,
  };
  broadcast('sent', { from: playerKey, fromName: player.name, where, text, ts: Date.now() });
  await handleMessage(fakeMsg);
}

// ─── HTML do simulador ──────────────────────────────────────
const HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>O Segredo — Simulador</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, sans-serif; }
  body { background: #1a1a2e; color: #eee; min-height: 100vh; padding: 12px; }
  h1 { text-align: center; color: #f39c12; margin-bottom: 12px; font-size: 22px; }
  h1 small { color: #888; font-size: 12px; font-weight: normal; }
  .grid { display: grid; grid-template-columns: 1.5fr 1fr 1fr 1fr 1fr 1fr; gap: 10px; height: calc(100vh - 80px); }
  .pane {
    background: #16213e; border-radius: 8px; display: flex; flex-direction: column;
    border: 2px solid #2a3f5f; overflow: hidden;
  }
  .pane.group { border-color: #00d9ff; }
  .pane-header {
    padding: 8px 12px; font-weight: bold; font-size: 13px;
    background: rgba(0,0,0,0.3); border-bottom: 1px solid rgba(255,255,255,0.1);
    display: flex; justify-content: space-between; align-items: center;
  }
  .pane-header .badge { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.1); }
  .messages {
    flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px;
    font-size: 12px;
  }
  .msg {
    padding: 6px 10px; border-radius: 8px; word-break: break-word; white-space: pre-wrap; line-height: 1.3;
  }
  .msg.received { background: #2c3e50; }
  .msg.sent { background: #27ae60; align-self: flex-end; max-width: 85%; }
  .msg .ts { font-size: 9px; color: rgba(255,255,255,0.4); margin-top: 2px; }
  .input-area {
    padding: 6px; border-top: 1px solid rgba(255,255,255,0.1); background: rgba(0,0,0,0.2);
    display: flex; gap: 4px; flex-direction: column;
  }
  .input-area input {
    background: #0f1729; color: #eee; border: 1px solid #2a3f5f; padding: 6px 8px;
    border-radius: 4px; font-size: 12px; outline: none;
  }
  .input-area input:focus { border-color: #00d9ff; }
  .input-area .btns { display: flex; gap: 4px; }
  .input-area button {
    flex: 1; padding: 5px; font-size: 11px; border: none; border-radius: 4px;
    cursor: pointer; color: white; font-weight: bold;
  }
  .btn-group { background: #00d9ff; color: #000; }
  .btn-dm { background: #e91e63; }
  .quick-cmds {
    display: flex; flex-wrap: wrap; gap: 4px; padding: 6px;
    border-top: 1px solid rgba(255,255,255,0.1); background: rgba(0,0,0,0.4);
  }
  .quick-cmds button {
    font-size: 10px; padding: 3px 6px; border: 1px solid rgba(255,255,255,0.2);
    background: rgba(255,255,255,0.05); color: #eee; border-radius: 3px; cursor: pointer;
  }
  .quick-cmds button:hover { background: rgba(0,217,255,0.2); }
  .controls { text-align: center; margin-bottom: 10px; }
  .controls button {
    padding: 6px 12px; margin: 0 4px; background: #c0392b; color: white;
    border: none; border-radius: 4px; cursor: pointer; font-size: 12px;
  }
  .empty { color: #555; text-align: center; padding: 20px; font-style: italic; font-size: 11px; }
</style>
</head>
<body>
  <h1>🎭 O Segredo — Simulador <small>(http://localhost:3000)</small></h1>
  <div class="controls">
    <button onclick="resetGame()">🗑️ Resetar Jogo</button>
    <button onclick="quickStart()">⚡ Setup Rápido (criar + iniciar)</button>
  </div>
  <div class="grid" id="grid"></div>

<script>
  const PLAYERS = ${JSON.stringify(PLAYERS)};
  const panes = {};

  function makePane(key, name, color, isGroup) {
    const div = document.createElement('div');
    div.className = 'pane' + (isGroup ? ' group' : '');
    div.style.borderColor = color;
    div.innerHTML = \`
      <div class="pane-header" style="color:\${color}">
        \${isGroup ? '👥 ' : '📱 '}\${name}
        <span class="badge">\${isGroup ? 'GRUPO' : 'DM'}</span>
      </div>
      <div class="messages" id="msgs-\${key}">
        <div class="empty">sem mensagens ainda...</div>
      </div>
      <div class="input-area">
        <input type="text" id="input-\${key}" placeholder="\${isGroup ? 'mensagem no grupo' : 'mensagem privada'}" />
        \${!isGroup ? \`
          <div class="btns">
            <button class="btn-group" onclick="sendAs('\${key}', 'group')">No grupo</button>
            <button class="btn-dm" onclick="sendAs('\${key}', 'dm')">No DM</button>
          </div>\` : ''}
      </div>
      \${isGroup ? '' : \`
      <div class="quick-cmds">
        <button onclick="setInput('\${key}', '!entrar #')">!entrar</button>
        <button onclick="setInput('\${key}', '!status')">!status</button>
        <button onclick="setInput('\${key}', '!acusar ')">!acusar</button>
        <button onclick="setInput('\${key}', '!missao')">!missao</button>
      </div>\`}
    \`;
    return div;
  }

  function buildGrid() {
    const grid = document.getElementById('grid');
    grid.innerHTML = '';
    const groupPane = makePane('group', 'Grupo', '#00d9ff', true);
    grid.appendChild(groupPane);
    panes.group = groupPane;
    for (const [key, p] of Object.entries(PLAYERS)) {
      const pane = makePane(key, p.name, p.color, false);
      grid.appendChild(pane);
      panes[key] = pane;
    }
  }

  function setInput(playerKey, text) {
    document.getElementById('input-' + playerKey).value = text;
    document.getElementById('input-' + playerKey).focus();
  }

  function addMessage(paneKey, text, isSent) {
    const container = document.getElementById('msgs-' + paneKey);
    if (!container) return;
    const empty = container.querySelector('.empty');
    if (empty) empty.remove();
    const msg = document.createElement('div');
    msg.className = 'msg ' + (isSent ? 'sent' : 'received');
    const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    msg.innerHTML = '<div>' + escapeHtml(text) + '</div><div class="ts">' + time + '</div>';
    container.appendChild(msg);
    container.scrollTop = container.scrollHeight;
  }

  function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  async function sendAs(playerKey, where) {
    const input = document.getElementById('input-' + playerKey);
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    await fetch('/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: playerKey, text, where }),
    });
  }

  // Suporte a Enter no input do grupo
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id.startsWith('input-')) {
      const key = e.target.id.replace('input-', '');
      if (key === 'group') {
        // Mensagens no grupo precisam de remetente — escolhe o primeiro jogador como padrão
        return;
      }
      sendAs(key, 'group'); // Enter envia no grupo por padrão
    }
  });

  async function resetGame() {
    if (!confirm('Resetar o jogo?')) return;
    await fetch('/reset', { method: 'POST' });
    for (const key of Object.keys(panes)) {
      const c = document.getElementById('msgs-' + key);
      if (c) c.innerHTML = '<div class="empty">sem mensagens ainda...</div>';
    }
  }

  async function quickStart() {
    await fetch('/quick-start', { method: 'POST' });
  }

  // SSE para receber mensagens em tempo real
  const evtSource = new EventSource('/events');
  evtSource.addEventListener('message', (e) => {
    const data = JSON.parse(e.data);
    addMessage(data.target, data.text, false);
  });
  evtSource.addEventListener('sent', (e) => {
    const data = JSON.parse(e.data);
    if (data.where === 'group') addMessage('group', data.fromName + ': ' + data.text, true);
    else addMessage(data.from, data.text, true);
  });

  buildGrid();
</script>
</body>
</html>`;

// ─── Servidor HTTP ──────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML);
    return;
  }

  if (req.method === 'GET' && req.url === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    res.write('retry: 1000\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'POST' && req.url === '/send') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { player, text, where } = JSON.parse(body);
        await simulateMessage(player, text, where);
        res.writeHead(200); res.end('ok');
      } catch (err) {
        res.writeHead(500); res.end(err.message);
      }
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/reset') {
    if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    res.writeHead(200); res.end('ok');
    return;
  }

  if (req.method === 'POST' && req.url === '/quick-start') {
    if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    await simulateMessage('host', '!criar', 'group');
    setTimeout(async () => {
      await simulateMessage('host', '!iniciar', 'group');
    }, 1500);
    res.writeHead(200); res.end('ok');
    return;
  }

  res.writeHead(404); res.end('not found');
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`\n🎭 Simulador rodando: http://localhost:${PORT}\n`);
  console.log('Abra esse endereço no navegador para ver a interface.\n');
});
