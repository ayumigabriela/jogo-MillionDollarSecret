require('dotenv').config();

const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const wa = require('../utils/whatsapp');
const { handleMessage } = require('../handlers/messageHandler');

const AUTH_DIR = path.join(__dirname, '../../.auth');
const logger = pino({ level: 'silent' }); // silencia logs verbosos do Baileys

let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;

async function startBot() {
  // Baileys é ESM-only — importa dinamicamente
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
  } = await import('@whiskeysockets/baileys');

  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  console.log(`\n🎭 O SEGREDO — Bot WhatsApp`);
  console.log(`📦 Baileys v${version.join('.')}\n`);

  const sock = makeWASocket({
    version,
    logger,
    auth: authState,
    printQRInTerminal: false,       // gerenciamos o QR manualmente
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
  });

  // Registra o socket como singleton
  wa.setSock(sock);

  // ── Eventos de conexão ────────────────────────────────────
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log('\n📱 Escaneie o QR Code abaixo com o WhatsApp:\n');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      reconnectAttempts = 0;
      console.log('\n✅ Bot conectado ao WhatsApp!\n');
      console.log('Comandos disponíveis:');
      console.log('  !criar   — Criar sala (no grupo)');
      console.log('  !entrar  — Entrar na sala');
      console.log('  !iniciar — Iniciar o jogo');
      console.log('  !ajuda   — Ver todos os comandos\n');
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

      console.log(`❌ Conexão encerrada. Código: ${statusCode}`);

      if (shouldReconnect && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts++;
        const delay = Math.min(5000 * reconnectAttempts, 30000);
        console.log(`🔄 Reconectando em ${delay / 1000}s... (tentativa ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);
        setTimeout(startBot, delay);
      } else if (statusCode === DisconnectReason.loggedOut) {
        console.log('🚫 Sessão encerrada. Delete a pasta .auth e reinicie o bot.');
      } else {
        console.log('🛑 Máximo de reconexões atingido. Reinicie manualmente.');
      }
    }
  });

  // ── Salvar credenciais ─────────────────────────────────────
  sock.ev.on('creds.update', saveCreds);

  // ── Processar mensagens ────────────────────────────────────
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      // Ignora mensagens do próprio bot, de status e vazias
      if (msg.key.fromMe) continue;
      if (msg.key.remoteJid === 'status@broadcast') continue;
      if (!msg.message) continue;

      try {
        await handleMessage(msg);
      } catch (err) {
        console.error('❌ Erro ao processar mensagem:', err.message);
        if (process.env.NODE_ENV === 'development') {
          console.error(err.stack);
        }
      }
    }
  });

  return sock;
}

// ── Tratamento global de erros ────────────────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('⚠️  Unhandled Rejection:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('💥 Uncaught Exception:', err.message);
  if (process.env.NODE_ENV !== 'production') {
    console.error(err.stack);
  }
});

startBot().catch(err => {
  console.error('💥 Falha ao iniciar o bot:', err);
  process.exit(1);
});
