// Servidor web do "O Segredo" — multi-jogador via navegador
require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const wa = require('./src/utils/whatsapp');
const { handleMessage } = require('./src/handlers/messageHandler');
const db = require('./src/db/supabase');
const pregame = require('./src/phases/pregame');

const PORT = process.env.PORT || 3000;

// Limpa o banco a cada inicialização (opcional — comente se quiser persistir)
const DB_PATH = path.join(__dirname, 'data', 'osegredo.json');
if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

// ─── Mapa de sessões ─────────────────────────────────────────
// token (cookie) → { jid, name, groupJid }
const sessions = new Map();

function newToken() { return crypto.randomBytes(16).toString('hex'); }

// ─── Utilitários HTTP ────────────────────────────────────────
function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { resolve({}); }
    });
  });
}

function sendJSON(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function getCookie(req, name) {
  const cookies = req.headers.cookie || '';
  const match = cookies.match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

// ─── Rotas ───────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // GET / → página principal
  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  // POST /create → host cria sala
  if (req.method === 'POST' && url.pathname === '/create') {
    const { name } = await readBody(req);
    if (!name) return sendJSON(res, 400, { error: 'Nome obrigatório' });

    const token = newToken();
    const jid = `host:${token.substring(0, 8)}`;
    const groupJid = `group:${crypto.randomBytes(4).toString('hex')}`;

    // Cria sala no banco
    const room = await db.createRoom(jid, groupJid);

    sessions.set(token, { jid, name, groupJid, isHost: true, roomCode: room.code });
    wa.addToGroup(groupJid, jid);

    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': `token=${token}; Path=/; HttpOnly; SameSite=Lax`,
    });
    res.end(JSON.stringify({ token, roomCode: room.code, jid, groupJid, isHost: true }));
    return;
  }

  // POST /join → jogador entra na sala
  if (req.method === 'POST' && url.pathname === '/join') {
    const { name, code } = await readBody(req);
    if (!name || !code) return sendJSON(res, 400, { error: 'Nome e código obrigatórios' });

    const room = await db.getRoomByCode(code.toUpperCase().startsWith('#') ? code.toUpperCase() : `#${code.toUpperCase()}`);
    if (!room) return sendJSON(res, 404, { error: 'Sala não encontrada' });
    if (room.status !== 'waiting') return sendJSON(res, 403, { error: 'Jogo já começou' });

    const token = newToken();
    const jid = `player:${token.substring(0, 8)}`;

    await db.addPlayer(room.id, jid, name, false);

    sessions.set(token, { jid, name, groupJid: room.group_jid, isHost: false, roomCode: room.code });
    wa.addToGroup(room.group_jid, jid);

    // Notifica todos do grupo
    await wa.sendGroup(room.group_jid,
      `✅ *${name}* entrou no jogo!`
    );

    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': `token=${token}; Path=/; HttpOnly; SameSite=Lax`,
    });
    res.end(JSON.stringify({ token, roomCode: room.code, jid, groupJid: room.group_jid, isHost: false }));
    return;
  }

  // GET /events → SSE para receber mensagens em tempo real
  if (req.method === 'GET' && url.pathname === '/events') {
    const token = getCookie(req, 'token') || url.searchParams.get('token');
    const sess = sessions.get(token);
    if (!sess) {
      res.writeHead(401);
      res.end('Sem sessão');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: hello\ndata: ${JSON.stringify({ jid: sess.jid, name: sess.name })}\n\n`);
    wa.registerClient(sess.jid, res);

    req.on('close', () => {
      wa.unregisterClient(sess.jid);
    });
    return;
  }

  // POST /msg → enviar mensagem (grupo ou DM)
  if (req.method === 'POST' && url.pathname === '/msg') {
    const token = getCookie(req, 'token');
    const sess = sessions.get(token);
    if (!sess) return sendJSON(res, 401, { error: 'Sem sessão' });

    const { text, where } = await readBody(req);
    if (!text || !text.trim()) return sendJSON(res, 400, { error: 'Mensagem vazia' });

    const isGroup = where === 'group';
    const fakeMsg = {
      text: text.trim(),
      senderJid: sess.jid,
      isGroup,
      pushName: sess.name,
      key: { remoteJid: isGroup ? sess.groupJid : sess.jid, fromMe: false, participant: isGroup ? sess.jid : undefined },
    };

    // Eco da própria mensagem para o remetente também
    if (isGroup) {
      // Ecoa para todos do grupo (inclusive o remetente)
      await wa.sendGroup(sess.groupJid, `*${sess.name}*: ${text.trim()}`);
    }

    try {
      await handleMessage(fakeMsg);
    } catch (err) {
      console.error('handleMessage error:', err);
    }

    sendJSON(res, 200, { ok: true });
    return;
  }

  // GET /me → info da sessão
  if (req.method === 'GET' && url.pathname === '/me') {
    const token = getCookie(req, 'token');
    const sess = sessions.get(token);
    if (!sess) return sendJSON(res, 401, { error: 'Sem sessão' });
    return sendJSON(res, 200, sess);
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`\n🎭 O SEGREDO — versão web rodando em http://localhost:${PORT}\n`);
  console.log('Abra esse endereço em um navegador para criar/entrar em uma sala.');
  console.log('Outros jogadores podem entrar de qualquer dispositivo na mesma rede.\n');
});
