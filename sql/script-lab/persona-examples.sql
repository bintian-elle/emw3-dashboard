CREATE TABLE IF NOT EXISTS script_lab.persona_examples (
    id text PRIMARY KEY,
    profile jsonb NOT NULL CHECK (jsonb_typeof(profile) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON script_lab.persona_examples TO ubuntu;
GRANT UPDATE (profile) ON script_lab.persona_examples TO ubuntu;
