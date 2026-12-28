export const entityLinksSchema = `
CREATE TABLE IF NOT EXISTS public.entity_links (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source TEXT COLLATE "C" NOT NULL,
  target TEXT COLLATE "C" NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,source,target),
  CHECK (source < target AND octet_length(source)<=1000 AND octet_length(target)<=1000)
);
ALTER TABLE public.entity_links
  ADD COLUMN IF NOT EXISTS relation TEXT NOT NULL DEFAULT 'related'
    CHECK (relation IN ('related','helps','part','depends','requires','conflicts','inspires')),
  ADD COLUMN IF NOT EXISTS reversed BOOLEAN NOT NULL DEFAULT FALSE`;
