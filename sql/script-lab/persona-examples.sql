CREATE TABLE IF NOT EXISTS script_lab.persona_examples (
    id text PRIMARY KEY,
    profile jsonb NOT NULL CHECK (jsonb_typeof(profile) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON script_lab.persona_examples TO ubuntu;
GRANT UPDATE (profile) ON script_lab.persona_examples TO ubuntu;

ALTER TABLE script_lab.persona_examples
    ADD COLUMN IF NOT EXISTS confirmed_by text,
    ADD COLUMN IF NOT EXISTS notification_claimed_at timestamptz,
    ADD COLUMN IF NOT EXISTS notified_at timestamptz;

GRANT INSERT (id, profile, confirmed_by),
    UPDATE (notification_claimed_at, notified_at) ON script_lab.persona_examples TO ubuntu;

CREATE TABLE IF NOT EXISTS script_lab.persona_webhooks (
    persona_id text PRIMARY KEY REFERENCES script_lab.persona_examples(id) ON DELETE CASCADE,
    credentials text NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE ON script_lab.persona_webhooks TO ubuntu;
