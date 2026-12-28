export const plansSchema = `
CREATE TABLE IF NOT EXISTS public.planning_plans (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entity_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('goal','project')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  details JSONB NOT NULL DEFAULT '{}',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,entity_key),
  UNIQUE (user_id,kind,title)
)`;
