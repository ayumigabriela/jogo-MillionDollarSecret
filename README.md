# 🎭 O Segredo

Reality show multiplayer inspirado em "O Segredo do Milhão de Dólares", com IA como apresentador.

Funciona em **duas versões** que compartilham a mesma lógica:

## 📂 Versões

### `o-segredo/` — WhatsApp
Bot para WhatsApp usando Baileys. Conecta via QR Code no seu celular.

```bash
cd o-segredo
npm install
node src/bot/index.js
```

### `o-segredo-web/` — Web
Aplicação web onde cada jogador entra pelo navegador.

```bash
cd o-segredo-web
npm install
node server.js
# Abre http://localhost:3000
```

## 🛠️ Tecnologias

- **Node.js** (HTTP + SSE para web, Baileys para WhatsApp)
- **OpenRouter API** (GPT-4o-mini como apresentador IA)
- **JSON local** para banco de dados

## 🔑 Configuração

Crie um arquivo `.env` em cada pasta com:

```
OPENROUTER_API_KEY=sua-chave-aqui
OPENROUTER_MODEL=openai/gpt-4o-mini
```

Pegue uma chave gratuita em [openrouter.ai](https://openrouter.ai).

## 🎮 Como jogar

1. **Host**: cria a sala (`!criar` no WhatsApp ou clica "Criar" na web)
2. **Jogadores**: entram com o código (`!entrar #ABC123` ou pelo formulário)
3. **Host**: inicia o jogo (`!iniciar`)
4. Cada rodada:
   - Bot envia missões secretas pro Milionário em privado
   - `!minigame` → desafio de pergunta e resposta
   - Janela social → todos conversam, IA monitora
   - `!votacao` → todos votam em quem acham que é o Milionário
   - Mais votado é eliminado
5. Sobraram 2 jogadores → Milionário vence!

## 📜 Comandos

| Comando | Descrição |
|---------|-----------|
| `!criar` | Host cria sala |
| `!iniciar` | Host inicia o jogo |
| `!minigame` | Host inicia o minigame |
| `!votacao` | Host fecha janela social e abre votação |
| `!acusar [nome]` | Acusação direta (1x por jogo) |
| `!missao` | Milionário confirma missão (DM) |
| `!status` | Vê fase atual e jogadores |
| `!regras` | Explica as regras |
