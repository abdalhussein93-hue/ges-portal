-- Automatic sign-out after a time without use (SESSION_IDLE_MINUTES, default 15).
-- last_seen_at changes with every request, also the ones an open page makes by itself (live
-- updates); last_active_at changes only when the person really uses the page (mouse, keyboard,
-- touch). Sessions open now count from the moment this runs.
ALTER TABLE sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();
