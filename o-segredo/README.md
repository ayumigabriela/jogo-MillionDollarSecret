# 🎭 O Segredo — Bot WhatsApp

Reality show multiplayer para 4–6 jogadores, inspirado em *O Segredo do Milhão de Dólares*.  
Roda 100% pelo WhatsApp via bot com IA (Claude) como apresentador.

---

## Stack

| Camada | Tecnologia |
|--------|-----------|
| Bot WhatsApp | Node.js + Baileys (`@whiskeysockets/baileys`) |
| Banco de Dados | Supabase (PostgreSQL + Realtime) |
| IA Apresentadora | Anthropic API (`claude-sonnet-4-20250514`) |

---

## Estrutura de Pastas

```
o-segredo/
├── database/
│   └── schema.sql          # Schema completo do Supabase
├── src/
│   ├── ai/
│   │   └── claude.js       # Todas as interações com a Anthropic API
│   ├── bot/
│   │   └── index.js        # Entrada principal — setup do Baileys
│   ├── db/
│   │   └── supabase.js     # Cliente Supabase + todas as operações de banco
│   ├── handlers/
│   │   ├── commandHandler.js   # Processa comandos (!criar, !entrar, etc.)
│   │   └── messageHandler.js   # Roteador principal de mensagens
│   ├── phases/
│   │   ├── pregame.js      # Criação de sala, entrada, entrevistas
│   │   ├── distribution.js # Distribuição do segredo + missões
│   │   ├── round.js        # Minigame + Janela Social
│   │   ├── voting.js       # Votação + eliminação + acusação
│   │   └── finale.js       # Confronto final + revelação
│   └── utils/
│       ├── whatsapp.js     # Singleton do socket + helpers de envio
│       └── timers.js       # Gerenciamento centralizado de timers
├── .auth/                  # Gerado automaticamente — sessão do WhatsApp
├── .env                    # Suas chaves (não comite este arquivo!)
├── .env.example            # Template das variáveis de ambiente
└── package.json
```

---

## Pré-requisitos

- **Node.js 18+** — [nodejs.org](https://nodejs.org)
- **Conta Supabase** — [supabase.com](https://supabase.com) (plano gratuito funciona)
- **Chave Anthropic API** — [console.anthropic.com](https://console.anthropic.com)
- **WhatsApp** para escanear o QR Code

---

## Configuração

### 1. Instalar dependências

```bash
cd o-segredo
npm install
```

### 2. Configurar variáveis de ambiente

```bash
cp .env.example .env
```

Edite `.env` com suas chaves:

```env
ANTHROPIC_API_KEY=sk-ant-api03-...
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE_KEY=eyJ...
```

> **Importante:** Use a `SUPABASE_SERVICE_ROLE_KEY` para que o bot possa operar sem restrições de RLS.  
> Encontre-a em: *Supabase Dashboard → Project Settings → API → service_role key*

### 3. Criar as tabelas no Supabase

No **Supabase Dashboard**, vá em **SQL Editor** e execute o conteúdo de `database/schema.sql`.

### 4. Iniciar o bot

```bash
npm start
```

Na primeira execução, um **QR Code** aparecerá no terminal.  
Abra o WhatsApp no celular → **Configurações → Dispositivos conectados → Conectar dispositivo** → escaneie o QR.

A sessão fica salva em `.auth/`. Nas próximas execuções, o bot conecta automaticamente.

---

## Fluxo do Jogo

### Pré-Jogo

| Quem | Mensagem | Onde |
|------|----------|------|
| Host | `!criar` | No grupo do WhatsApp |
| Jogadores | `!entrar #CÓDIGO` | No grupo |
| Host | `!iniciar` | No grupo (mín. 4 jogadores) |

### Entrevista (privado)

Claude entrevista cada jogador via DM, coletando curiosidades pessoais que serão usadas para gerar dicas crípticas durante o jogo.

### Distribuição (privado)

- Claude sorteia o **Portador** aleatoriamente
- Cada jogador recebe sua função via DM
- O Portador recebe **2 missões secretas**

### Rodadas (grupo + privado)

```
Minigame (30s) → Dica Críptica (privado) → Janela Social (10min) → Votação (privado) → Eliminação
```

| Evento | Duração | Canal |
|--------|---------|-------|
| ⚡ Minigame | 30 segundos | Grupo |
| 🏆 Dica críptica (vencedor) | — | Privado |
| 💬 Janela Social | 10 minutos | Grupo + Privado |
| 🗳️ Votação | 3 minutos | Privado |
| ⚡ Acusação pré-eliminação | 60 segundos | Privado |

### Confronto Final (2 jogadores)

1. Claude conduz o confronto no grupo
2. Cada finalista envia sua justificativa em privado
3. Eliminados votam via DM
4. Claude revela dramaticamente quem tinha o segredo

---

## Comandos do Jogo

| Comando | Descrição | Canal |
|---------|-----------|-------|
| `!criar` | Cria uma sala (host) | Grupo |
| `!entrar #CÓDIGO` | Entra na sala | Grupo ou DM |
| `!iniciar` | Inicia o jogo (host) | Grupo |
| `!acusar [nome]` | Acusação direta — 1x por jogo | Grupo |
| `!status` | Mostra jogadores e fase atual | Qualquer |
| `!regras` | Explica as regras | Qualquer |
| `!cancelar` | Cancela o jogo atual (host) | Grupo |
| `!ajuda` | Lista todos os comandos | Qualquer |

---

## Mecânicas Especiais

### Acusação Direta (`!acusar [nome]`)
- Cada jogador pode usar **1 vez** por jogo
- Acertou o Portador → **vence o jogo imediatamente**
- Errou → fica **vulnerável** na próxima votação

### Acusação Pré-Eliminação
- O mais votado tem **60 segundos** para apontar o Portador antes de ser eliminado
- Acertou → **volta ao jogo**
- Errou → eliminado normalmente

### Imunidade
- O vencedor do minigame fica imune na rodada
- Imunes não podem ser votados nem acusados na votação regular

### Missões do Portador
- O Portador recebe 2–3 missões secretas a cada rodada
- Realizáveis via mensagem de texto durante a Janela Social

---

## Banco de Dados — Tabelas

| Tabela | Descrição |
|--------|-----------|
| `rooms` | Salas de jogo |
| `players` | Jogadores e seus estados |
| `game_state` | Estado atual do jogo por sala |
| `votes` | Votos por rodada |
| `missions` | Missões secretas do portador |
| `game_events` | Log de eventos do jogo |

---

## Troubleshooting

**QR Code não aparece:**
Delete a pasta `.auth/` e reinicie o bot.

**Bot desconecta frequentemente:**
Normal no WhatsApp Web. O bot reconecta automaticamente (até 10 tentativas com backoff exponencial).

**Erro de permissão no Supabase:**
Certifique-se de usar a `SUPABASE_SERVICE_ROLE_KEY`, não a `ANON_KEY`.

**Jogo travou em alguma fase:**
Use `!cancelar` (host) para encerrar e `!criar` para uma nova partida.

---

## Aviso

Este bot usa o WhatsApp de forma não oficial via engenharia reversa (Baileys).  
Use com responsabilidade e não o execute em escala — risco de ban da conta.  
Ideal para jogos privados com amigos.
