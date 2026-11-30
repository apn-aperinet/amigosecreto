-- Amigo Secreto — schema

CREATE TABLE IF NOT EXISTS users (
  id           SERIAL PRIMARY KEY,
  email        VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  display_name VARCHAR(100) NOT NULL DEFAULT '',
  google_id    VARCHAR(100),
  avatar_url   VARCHAR(500) NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id    VARCHAR(100);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url   VARCHAR(500) NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id
  ON users (google_id) WHERE google_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS secret_groups (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(150) NOT NULL,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  min_value   NUMERIC(10,2) NOT NULL DEFAULT 0,
  max_value   NUMERIC(10,2) NOT NULL DEFAULT 0,
  draw_at     TIMESTAMPTZ,
  drawn_at    TIMESTAMPTZ,
  status      VARCHAR(20) NOT NULL DEFAULT 'aguardando',
  invite_code VARCHAR(32) UNIQUE NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  ALTER TABLE secret_groups ADD CONSTRAINT chk_groups_status
    CHECK (status IN ('aguardando', 'sorteado'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS group_members (
  group_id  INTEGER NOT NULL REFERENCES secret_groups(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gift_hint TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);

CREATE TABLE IF NOT EXISTS secret_draws (
  group_id    INTEGER NOT NULL REFERENCES secret_groups(id) ON DELETE CASCADE,
  giver_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revealed_at TIMESTAMPTZ,
  PRIMARY KEY (group_id, giver_id)
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id           SERIAL PRIMARY KEY,
  token        VARCHAR(128) UNIQUE NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_label VARCHAR(200) NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens (user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token    VARCHAR(64) PRIMARY KEY,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used     BOOLEAN NOT NULL DEFAULT false
);
