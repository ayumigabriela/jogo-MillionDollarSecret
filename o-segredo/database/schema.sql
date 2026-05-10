-- ============================================================
-- O Segredo - Schema do Banco de Dados Supabase
-- Execute este SQL no SQL Editor do Supabase
-- ============================================================

-- Salas de jogo
CREATE TABLE IF NOT EXISTS rooms (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code          VARCHAR(10) UNIQUE NOT NULL,
  host_jid      TEXT NOT NULL,
  group_jid     TEXT NOT NULL,
  status        TEXT DEFAULT 'waiting'
                CHECK (status IN ('waiting','interview','distribution','playing','finale','finished')),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- Jogadores
CREATE TABLE IF NOT EXISTS players (
  id                       UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  room_id                  UUID REFERENCES rooms(id) ON DELETE CASCADE,
  jid                      TEXT NOT NULL,
  name                     TEXT NOT NULL,
  is_host                  BOOLEAN DEFAULT FALSE,
  is_eliminated            BOOLEAN DEFAULT FALSE,
  is_immune                BOOLEAN DEFAULT FALSE,
  has_secret               BOOLEAN DEFAULT FALSE,
  curiosities              TEXT,
  interview_done           BOOLEAN DEFAULT FALSE,
  direct_accusation_used   BOOLEAN DEFAULT FALSE,
  vulnerable               BOOLEAN DEFAULT FALSE,
  created_at               TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(room_id, jid)
);

-- Estado do jogo — um registro por sala
CREATE TABLE IF NOT EXISTS game_state (
  id                    UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  room_id               UUID REFERENCES rooms(id) ON DELETE CASCADE UNIQUE,
  phase                 TEXT DEFAULT 'waiting',
  round_number          INTEGER DEFAULT 0,
  minigame_question     TEXT,
  minigame_answer       TEXT,
  minigame_winner_jid   TEXT,
  minigame_end_time     TIMESTAMPTZ,
  social_end_time       TIMESTAMPTZ,
  voting_open           BOOLEAN DEFAULT FALSE,
  finale_voting         BOOLEAN DEFAULT FALSE,
  interview_queue       JSONB DEFAULT '[]',
  interview_current_jid TEXT,
  accusations           JSONB DEFAULT '{}',
  updated_at            TIMESTAMPTZ DEFAULT NOW()
);

-- Votos por rodada
CREATE TABLE IF NOT EXISTS votes (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  room_id       UUID REFERENCES rooms(id) ON DELETE CASCADE,
  round_number  INTEGER NOT NULL,
  voter_jid     TEXT NOT NULL,
  target_jid    TEXT NOT NULL,
  is_final_vote BOOLEAN DEFAULT FALSE,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(room_id, round_number, voter_jid, is_final_vote)
);

-- Missões secretas do portador
CREATE TABLE IF NOT EXISTS missions (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  room_id      UUID REFERENCES rooms(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL,
  mission_text TEXT NOT NULL,
  completed    BOOLEAN DEFAULT FALSE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- Log de eventos do jogo
CREATE TABLE IF NOT EXISTS game_events (
  id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  room_id    UUID REFERENCES rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload    JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Trigger para atualizar updated_at automaticamente
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER rooms_updated_at
  BEFORE UPDATE ON rooms
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER game_state_updated_at
  BEFORE UPDATE ON game_state
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_players_room_id  ON players(room_id);
CREATE INDEX IF NOT EXISTS idx_players_jid       ON players(jid);
CREATE INDEX IF NOT EXISTS idx_votes_room_round  ON votes(room_id, round_number);
CREATE INDEX IF NOT EXISTS idx_events_room_id    ON game_events(room_id);
