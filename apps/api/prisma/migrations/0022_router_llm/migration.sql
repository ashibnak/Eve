-- Router and model gateway (S13).

-- Where each user's conversation on a channel stands, so it resumes after a restart. Working
-- state, not business data: updated in place, not audited (S13 decision). `offered` holds the
-- choices last shown (id and label), so a tapped button is understood after a restart too.
CREATE TABLE router_conversation (
  user_id    uuid        NOT NULL REFERENCES auth_user (id),
  channel    text        NOT NULL CHECK (channel ~ '^[a-z][a-z0-9_]*$'),
  intent     text,
  state      jsonb,
  offered    jsonb       NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, channel)
);

-- One row per model call, for tracing: which prompt (id, version, hash of what was sent), which
-- model, how it ended. Never the prompt or response text.
CREATE TABLE llm_call (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at    timestamptz NOT NULL,
  prompt_id      text        NOT NULL,
  prompt_version integer     NOT NULL CHECK (prompt_version >= 1),
  prompt_hash    text        NOT NULL,
  model          text,
  outcome        text        NOT NULL CHECK (outcome IN ('ok', 'invalid_output', 'failed', 'refused')),
  tokens_in      integer     CHECK (tokens_in >= 0),
  tokens_out     integer     CHECK (tokens_out >= 0),
  duration_ms    integer     CHECK (duration_ms >= 0),
  user_id        uuid        REFERENCES auth_user (id),
  correlation_id uuid
);
CREATE INDEX llm_call_occurred_idx ON llm_call (occurred_at DESC);

REVOKE DELETE, TRUNCATE ON TABLE router_conversation FROM eve_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE llm_call FROM eve_app;
