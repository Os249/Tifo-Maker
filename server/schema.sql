-- Tifo Maker persistence schema (blueprint §2.2).
-- Designs store the gzipped cell buffer IN-ROW: a full 60k design compresses
-- to single-digit KB, so BYTEA in Postgres beats object storage on latency
-- and failure modes. Object storage enters later, for rendered exports only.

CREATE TABLE IF NOT EXISTS designs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL,
  template_id      TEXT NOT NULL,
  template_version INT  NOT NULL,
  palette          JSONB NOT NULL,
  cells            BYTEA NOT NULL,              -- gzipped Uint8Array, one byte/seat
  revision_count   INT  NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only history. Each row is the SAME SparseDiff format used by the
-- client undo stack and (future) realtime sync; every Nth row also carries a
-- full snapshot so replay never walks more than N diffs.
CREATE TABLE IF NOT EXISTS design_revisions (
  design_id    UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  seq          INT  NOT NULL,
  diff_indices BYTEA NOT NULL,                  -- Uint32Array bytes
  diff_before  BYTEA NOT NULL,                  -- Uint8Array bytes
  diff_after   BYTEA NOT NULL,                  -- Uint8Array bytes
  snapshot     BYTEA,                           -- gzipped full cells, every Nth seq
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (design_id, seq)
);

CREATE INDEX IF NOT EXISTS designs_updated_at_idx ON designs (updated_at DESC);

-- Phase 3 completion: accounts, ownership, gallery.

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,                -- scrypt, salt:hash hex
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Launch: email accounts. email is nullable so pre-launch accounts keep working
-- until they add one. AI Designer is gated on a verified email; every other tool
-- stays open. accepted_terms_* records which policy version the user agreed to.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email                  TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at      TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS accepted_terms_version TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS accepted_terms_at      TIMESTAMPTZ;
-- Paid entitlement (unlimited AI). No payment processor yet; flipped manually/admin for now.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_pro                 BOOLEAN NOT NULL DEFAULT false;
-- Case-insensitive uniqueness, but only across rows that actually have an email.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email)) WHERE email IS NOT NULL;

-- Signing in with Google (and, later, another provider) means an account can
-- exist with no password at all, so the column stops being mandatory. Accounts
-- that have one are unaffected; the policy in src/core/password.ts still governs
-- every password that gets chosen.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- One row per (provider, their id for this person). A table rather than columns
-- on users, because one person may end up with Google, a password, and whatever
-- comes third — and because the primary key is then exactly the uniqueness rule
-- that matters: a provider identity belongs to at most one account.
--
-- provider_user_id is the provider's own stable id (Google's `sub`), never an
-- email address: an address can move between people, that id cannot.
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider         TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS oauth_identities_user ON oauth_identities (user_id);

-- Has this person actually chosen their @name, or is it one we invented?
--
-- Signing in with Google gives us an email and no handle, and a handle is
-- public — it is what the community feed puts under every design. Rather than
-- quietly stamping `gfan1789865580969` on someone, provider-created accounts
-- start with this false and are asked to pick one before they can do anything.
-- DEFAULT true, so every account that already exists is untouched.
ALTER TABLE users ADD COLUMN IF NOT EXISTS username_chosen BOOLEAN NOT NULL DEFAULT true;

-- Opaque bearer tokens, stored hashed. A leaked DB row cannot be replayed.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,                -- sha256(token) hex
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
-- A password change, a reset and an account deletion find every session of
-- one account, while holding that account's row: without this, each read the
-- whole table to do it.
CREATE INDEX IF NOT EXISTS auth_tokens_user_idx ON auth_tokens (user_id);

-- Single-use, hashed, expiring tokens for email verification and password reset.
-- purpose is 'verify_email' or 'reset_password'. used_at marks consumption.
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT PRIMARY KEY,                -- sha256(token) hex
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens (user_id, purpose);

ALTER TABLE designs ADD COLUMN IF NOT EXISTS owner_id  UUID REFERENCES users(id);
ALTER TABLE designs ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS thumbnail BYTEA;  -- client-rendered PNG
-- The feed's indexes are designs_feed_recent_idx and designs_feed_likes_idx
-- (performance plan P3.4), built CONCURRENTLY after listen (FEED_INDEXES in
-- schema.ts), which then drops the two they replace: designs_public_idx
-- (is_public, updated_at DESC), which stood here, and designs_like_score_idx
-- below. Neither ended with the id the feed breaks ties on.

-- Likes / dislikes. One row per (user, design); value is +1 (like) or -1
-- (dislike). like_score on designs is the denormalized sum for cheap sorting.
CREATE TABLE IF NOT EXISTS design_votes (
  design_id UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value     SMALLINT NOT NULL CHECK (value IN (-1, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (design_id, user_id)
);

ALTER TABLE designs ADD COLUMN IF NOT EXISTS like_score INT NOT NULL DEFAULT 0;

-- Templates: a published design flagged as a starting point others can clone.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS is_template BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS designs_template_idx ON designs (is_template, updated_at DESC)
  WHERE is_template AND is_public;

-- Tags: curated facets (club, country, competition, color, size) + the
-- many-to-many link to designs. slug is the canonical lowercase key.
CREATE TABLE IF NOT EXISTS tags (
  id   SERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL DEFAULT 'topic'   -- club|country|competition|color|size|topic
);
CREATE TABLE IF NOT EXISTS design_tags (
  design_id UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  tag_id    INT  NOT NULL REFERENCES tags(id)    ON DELETE CASCADE,
  PRIMARY KEY (design_id, tag_id)
);
CREATE INDEX IF NOT EXISTS design_tags_tag_idx ON design_tags (tag_id);

-- Moderation: a report against any public item; an internal queue to review.
CREATE TABLE IF NOT EXISTS moderation_reports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL,                 -- design|comment
  target_id   UUID NOT NULL,
  reporter_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open',  -- open|reviewed|actioned
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS moderation_open_idx ON moderation_reports (status, created_at)
  WHERE status = 'open';

-- Anonymous funnel analytics. One row per event. No PII: session_id is a random
-- per-browser-session token (not tied to a user unless they sign in), used only
-- to measure conversion THROUGH the funnel. signed_in is a coarse flag, not an id.
CREATE TABLE IF NOT EXISTS events (
  id         BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL,
  name       TEXT NOT NULL,         -- e.g. landed|paint_first|view_3d|save_clicked|signed_up|published|exported
  signed_in  BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_name_time_idx ON events (name, created_at);
CREATE INDEX IF NOT EXISTS events_session_idx ON events (session_id);

-- Real match-day photos attached to a published design — the Before/After
-- social proof. Stored as BYTEA (resized client-side before upload to stay
-- lean) to keep the Postgres-only stack; migrate to object storage if photos
-- grow large or numerous. is_verified lets a moderator confirm a genuine match.
CREATE TABLE IF NOT EXISTS design_photos (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id   UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  image       BYTEA NOT NULL,                -- resized JPEG/PNG
  width       INT NOT NULL,
  height      INT NOT NULL,
  caption     TEXT,                          -- "Liverpool vs Madrid, 2026-05-01"
  is_verified BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS design_photos_design_idx ON design_photos (design_id, created_at);

-- ============ SOCIAL LAYER ============

-- Creator's explanation/backstory shown in the 3D preview, and remix lineage.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS description  TEXT;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS allow_remix  BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS remixed_from UUID REFERENCES designs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS designs_remixed_from_idx ON designs (remixed_from) WHERE remixed_from IS NOT NULL;

-- Whether TifoMaker may show the design, credited to its designer, on its own
-- social media accounts (terms section 4, from 24 November 2026). true: agreed
-- when publishing; false: opted out; NULL: not yet agreed. Designs published
-- before the clause stay NULL and still need the designer's permission each time.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS social_feature BOOLEAN;

-- Username handle for the social graph (the @handle). Unique, case-insensitive.
ALTER TABLE users ADD COLUMN IF NOT EXISTS handle TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_handle_idx ON users (lower(handle)) WHERE handle IS NOT NULL;

-- Follow graph: follower_id follows followee_id. One row per directed edge.
CREATE TABLE IF NOT EXISTS follows (
  follower_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE INDEX IF NOT EXISTS follows_followee_idx ON follows (followee_id);

-- Threaded comments on a design. parent_id null = top-level; otherwise a reply.
CREATE TABLE IF NOT EXISTS comments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id  UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  UUID REFERENCES comments(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_design_idx ON comments (design_id, created_at);

-- Tifo of the day: which published design was on the home page on which day.
-- One row per UTC day, which is what makes the pick stable across instances and
-- restarts, keeps the creator's notification to exactly one, and lets the picker
-- see who has already had a turn. `day` is TEXT because node-pg reads a DATE back
-- at LOCAL midnight, which can format as the day before. Also created at boot by
-- PgDailyFeatureRepository.init(), best-effort, so a fresh database works either way.
CREATE TABLE IF NOT EXISTS daily_features (
  day        TEXT PRIMARY KEY,                -- UTC 'YYYY-MM-DD'
  design_id  UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daily_features_design_idx ON daily_features (design_id);

-- Notifications feed. kind = follow_post|new_follower|comment|remix|like|featured.
-- actor_id did the thing; user_id receives it; design_id/comment_id give context.
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id   UUID REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  design_id  UUID REFERENCES designs(id) ON DELETE CASCADE,
  comment_id UUID REFERENCES comments(id) ON DELETE CASCADE,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- B2B enterprise leads from the "For Clubs" page. No auth — public form submit,
-- rate-limited at the route. Stored for the team to follow up.
CREATE TABLE IF NOT EXISTS leads (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  organization TEXT,
  org_type     TEXT,           -- club | agency | ultras | other
  message      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);
-- /admin lists the enquiries, and one stays "not handled" until the owner says so.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS handled BOOLEAN NOT NULL DEFAULT false;

-- AI Tifo Designer: per-account free generation quota. One row per user; `used`
-- is incremented atomically by the route under a configurable ceiling.
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  used       INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Metering resets when the period changes. The period is HOURLY
-- ("YYYY-MM-DDTHH", see aiPeriod) — this comment used to say monthly, which is
-- what everyone believed until someone read the code.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS period TEXT;

-- Every AI request, kept. ai_usage is a meter, not a record: it holds one row
-- per user carrying only the CURRENT hour's count, and a new hour resets it to
-- 1 — so "how much has this person ever generated", "has anyone hit the cap"
-- and "how often does premium fail" were all unanswerable. The dashboard's
-- lifetime "AI generations" KPI was summing that meter and undercounting
-- accordingly.
--
-- The prompt is deliberately NOT stored. The outcome is what pricing and
-- capacity need; the text is the sensitive part and keeping it would put this
-- table at odds with what legal.html promises.
CREATE TABLE IF NOT EXISTS ai_events (
  id      BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,  -- null = admin/unlocked
  at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  mode    TEXT NOT NULL,     -- 'std' | 'super' | 'polish' | 'photo' | 'cutout' | 'critique' | 'chat' (polish and photo: failures only until Oct 2026)
  outcome TEXT NOT NULL      -- model | cache | quick | quota | busy | blocked | invalid
);
CREATE INDEX IF NOT EXISTS ai_events_at_idx      ON ai_events (at DESC);
CREATE INDEX IF NOT EXISTS ai_events_user_idx    ON ai_events (user_id, at DESC);
CREATE INDEX IF NOT EXISTS ai_events_outcome_idx ON ai_events (outcome, at DESC);
-- WHY a request failed, for the admin AI tab. "Busy" alone could not tell a
-- provider capacity spike from a wrong model id from an exhausted key, and the
-- operator had to read deploy logs to find out. reason is a category from
-- server/src/aiFailure.ts; detail is the provider's answer with anything
-- credential-shaped masked, capped at 400 characters (still never the prompt).
-- via = 'password' when the admin unlock token made the call; user_id is then
-- the account the operator was signed into, if any.
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS detail TEXT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS via TEXT;
CREATE INDEX IF NOT EXISTS ai_events_reason_idx ON ai_events (at DESC) WHERE reason IS NOT NULL;
-- WHAT a request cost, from the provider's own usage numbers (October 2026).
-- Before this, every cost figure was an estimate from prompt sizes. model is
-- the one that answered; tokens_out excludes thinking, which has its own
-- column because it is billed as output and is the part that moves with the
-- thinking level; calls counts provider calls, retries and failed ones
-- included; cost_micros is the list-price estimate in millionths of a dollar,
-- fixed when the request ran (NULL when a price was unknown). A row with
-- calls IS NULL is from before this existed, or a free outcome (cache, quick).
-- Polish and photo successes are recorded from now on too, not only failures.
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS model TEXT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS latency_ms INT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS tokens_in INT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS tokens_out INT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS tokens_thought INT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS tokens_cached INT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS calls SMALLINT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS pictures SMALLINT;
ALTER TABLE ai_events ADD COLUMN IF NOT EXISTS cost_micros BIGINT;

-- The daily AI budget (AI_DAILY_BUDGET, AI_DAILY_PICTURE_BUDGET), per UTC day.
-- It lived in a variable, so every deploy or restart started the day at zero
-- and a day of deploys multiplied the cap. The server keeps counting in memory
-- and reads this back when it starts.
-- ai_events past 400 days, rolled up (performance plan P3.5, retention.ts).
-- The admin AI tab reads at most 365 days of raw rows; what it shows for all
-- time (the totals, since when, when cost was first measured) adds these.
-- One row per UTC day, mode, outcome, failure reason and model: no account,
-- no provider text, nothing about who.
CREATE TABLE IF NOT EXISTS ai_events_daily (
  day               TEXT NOT NULL,             -- UTC 'YYYY-MM-DD'
  mode              TEXT NOT NULL,
  outcome           TEXT NOT NULL,
  reason            TEXT NOT NULL DEFAULT '',  -- '' for none (a key column cannot be null)
  model             TEXT NOT NULL DEFAULT '',  -- '' for none
  n                 INT NOT NULL,
  measured          INT NOT NULL DEFAULT 0,    -- rows that carried token counts
  unpriced          INT NOT NULL DEFAULT 0,
  cost_micros       BIGINT NOT NULL DEFAULT 0,
  tokens_in         BIGINT NOT NULL DEFAULT 0,
  tokens_out        BIGINT NOT NULL DEFAULT 0,
  tokens_thought    BIGINT NOT NULL DEFAULT 0,
  tokens_cached     BIGINT NOT NULL DEFAULT 0,
  pictures          INT NOT NULL DEFAULT 0,
  latency_sum       BIGINT NOT NULL DEFAULT 0,
  latency_n         INT NOT NULL DEFAULT 0,
  first_at          TIMESTAMPTZ NOT NULL,      -- the day's earliest request
  first_measured_at TIMESTAMPTZ,               -- and its earliest measured one
  PRIMARY KEY (day, mode, outcome, reason, model)
);

-- The one per-account fact the AI tab shows for all time: who has ever been
-- turned away by the hourly cap, how often, and when last. Rolled up from
-- ai_events past 400 days; deleted with the account. user_id NULL is the
-- admin password and deleted accounts, as in ai_events, in one row.
CREATE TABLE IF NOT EXISTS ai_quota_hits (
  id      BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  times   INT NOT NULL,
  last_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_quota_hits_user_key ON ai_quota_hits (user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ai_quota_hits_none_key ON ai_quota_hits ((user_id IS NULL)) WHERE user_id IS NULL;

CREATE TABLE IF NOT EXISTS ai_budget (
  day        TEXT PRIMARY KEY,                -- 'YYYY-MM-DD', UTC
  calls      INT NOT NULL DEFAULT 0,          -- premium model requests (retries included)
  pictures   INT NOT NULL DEFAULT 0,          -- pictures asked of the image providers
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sharing system: a public view counter on each design, a branded social-card
-- image, and a per-platform share/open log for analytics.
-- Arabic title. Only the starter library sets it (it ships bilingual names);
-- a design somebody saves keeps whatever single title they typed.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS title_ar TEXT;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS view_count INT NOT NULL DEFAULT 0;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS og_image BYTEA;  -- client-rendered 1200x630 OG card

CREATE TABLE IF NOT EXISTS design_shares (
  id         BIGSERIAL PRIMARY KEY,
  design_id  UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL,                 -- whatsapp|x|facebook|telegram|... |copy|webshare
  kind       TEXT NOT NULL DEFAULT 'share', -- 'share' (button pressed) | 'open' (link visited)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS design_shares_design_idx ON design_shares (design_id, created_at);
-- design_shares past 400 days, rolled up (performance plan P3.5): one row per
-- UTC day, design, platform and kind. The sharing panel reads at most 365
-- days of raw rows; a design's own counts and the all-time total add these.
-- Goes with its design.
CREATE TABLE IF NOT EXISTS design_shares_daily (
  day       TEXT NOT NULL,                 -- UTC 'YYYY-MM-DD'
  design_id UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  platform  TEXT NOT NULL,
  kind      TEXT NOT NULL,
  n         INT NOT NULL,
  PRIMARY KEY (design_id, day, platform, kind)
);

-- ============ TRAFFIC SOURCES ============

-- Cookieless, server-side reach measurement — the answer to "where did they come
-- from", which the consent-gated client funnel above structurally cannot give.
--
-- Deliberately holds NO personal data, so it needs no cookie banner:
--   * no IP address is ever written here (used once, in memory, then discarded);
--   * no raw User-Agent — only coarse device / os / browser buckets;
--   * referrer_host is a HOSTNAME only, so a referring URL's path and query (which
--     can carry search terms or tokens) never reach this table;
--   * visitor_key is a SHA-256 of (ip + ua + date) salted with 32 random bytes that
--     live only in process memory and rotate every UTC day — irreversible, and not
--     linkable across days even by whoever holds this database. It is set to NULL
--     entirely after 2 days, leaving pure aggregates.
-- Used only to understand traffic: never advertising, retargeting or profiling.
CREATE TABLE IF NOT EXISTS visits (
  id            BIGSERIAL PRIMARY KEY,
  visitor_key   TEXT,                          -- daily-rotating salted hash; NULLed after 2 days
  source        TEXT NOT NULL,                 -- search|social|ai|referral|campaign|shared|direct|internal
  referrer_host TEXT,                          -- hostname or friendly label, never a full URL
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  path          TEXT NOT NULL,
  device        TEXT,                          -- Desktop|Mobile|Tablet
  os            TEXT,
  browser       TEXT,
  lang          TEXT,                          -- primary subtag only, e.g. 'ar'
  country       TEXT,                          -- 2-letter, only when an edge provides it
  is_bot        BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visits_created_idx ON visits (created_at DESC);
CREATE INDEX IF NOT EXISTS visits_source_idx ON visits (source, created_at DESC);
-- Distinct visitors per UTC day, kept before a day's visitor keys are stripped
-- (see trafficRepo.purge). A date and a count, nothing else.
CREATE TABLE IF NOT EXISTS visits_daily (
  day      DATE PRIMARY KEY,
  visitors INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS visits_human_idx ON visits (created_at DESC) WHERE NOT is_bot;
-- For /admin's day view (server/src/dayStats.ts, 25 December 2026). bot_name is
-- a coarse name for an automated client ("Google", "Scripts"), never set for a
-- person; bots is how many different ones a UTC day had, kept like visitors
-- before the day's keys go. NULL on rows from before: not recorded.
ALTER TABLE visits ADD COLUMN IF NOT EXISTS bot_name TEXT;
ALTER TABLE visits_daily ADD COLUMN IF NOT EXISTS bots INTEGER;

-- ---------------------------------------------------------------------------
-- Filter facets (see src/core/facets.ts).
--
-- Derived from a design's palette and title, not chosen by anyone, and written
-- by the repo rather than by a trigger because the rules are TypeScript: a hue
-- classification and a club-alias match. Stored rather than computed per query
-- because the community feed pages, and a filter that cannot run in the WHERE
-- clause cannot page.
--
-- An empty `colors` is the "not computed yet" marker: every real design carries
-- at least one colour, so the boot backfill can find the stragglers without a
-- separate timestamp to keep in step.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS colors  TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE designs ADD COLUMN IF NOT EXISTS club_id TEXT;
CREATE INDEX IF NOT EXISTS designs_colors_idx  ON designs USING GIN (colors);
CREATE INDEX IF NOT EXISTS designs_club_id_idx ON designs (club_id) WHERE club_id IS NOT NULL;

-- The scene that travels with a design: banners, and the older overlay assets.
--
-- Its own table rather than a column on `designs`, deliberately. The design row
-- is written by the hot save path that every existing design depends on, and
-- the one thing a new feature must not do is give that path a new way to fail.
-- A scene is optional, arrives on its own request, and a design with no row
-- here is simply a design with no banners.
CREATE TABLE IF NOT EXISTS design_scenes (
  design_id  UUID PRIMARY KEY REFERENCES designs(id) ON DELETE CASCADE,
  scene      BYTEA NOT NULL,              -- gzipped JSON: { banners, assets }
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Content hashes (performance plan P2.4, P2.5): the sha-256 of the stored
-- thumbnail and scene, hex. The thumbnail's is its ETag, compared only after
-- the visibility check; the scene's keys the anonymous view's stripped copy,
-- so the full scene is not read for every view. Nullable and without a
-- default, so adding them changes no row.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS thumbnail_hash TEXT;
ALTER TABLE design_scenes ADD COLUMN IF NOT EXISTS scene_hash TEXT;

-- The database computes both hashes itself, on every insert and on every
-- update that names the bytes or the hash, whoever writes them (stage 2
-- review). A release that does not know the columns (the previous one, still
-- serving while a deploy overlaps, or one rolled back to) used to write new
-- bytes beside the old hash: a replaced picture answered 304 to its old ETag,
-- and anonymous viewers kept seeing a banner the owner had removed. The hex of
-- the sha-256 is exactly what the server computes (contentHash in repo.ts),
-- so the two always agree. Security statements (schema.ts): checked in the
-- catalogue at every boot, and once they first take effect every stored hash
-- is recomputed from its bytes (after listen, in batches).
-- Each body is kept on one line: schema.sql is split on a semicolon that ends
-- a line, and a function body has semicolons of its own.
CREATE OR REPLACE FUNCTION tifo_thumbnail_hash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  NEW.thumbnail_hash := CASE WHEN NEW.thumbnail IS NULL THEN NULL ELSE encode(sha256(NEW.thumbnail), 'hex') END; RETURN NEW; END $$;
DO $$ BEGIN DROP TRIGGER IF EXISTS designs_thumbnail_hash ON designs; CREATE TRIGGER designs_thumbnail_hash
  BEFORE INSERT OR UPDATE OF thumbnail, thumbnail_hash ON designs FOR EACH ROW EXECUTE FUNCTION tifo_thumbnail_hash(); END $$;
CREATE OR REPLACE FUNCTION tifo_scene_hash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  NEW.scene_hash := CASE WHEN NEW.scene IS NULL THEN NULL ELSE encode(sha256(NEW.scene), 'hex') END; RETURN NEW; END $$;
DO $$ BEGIN DROP TRIGGER IF EXISTS design_scenes_scene_hash ON design_scenes; CREATE TRIGGER design_scenes_scene_hash
  BEFORE INSERT OR UPDATE OF scene, scene_hash ON design_scenes FOR EACH ROW EXECUTE FUNCTION tifo_scene_hash(); END $$;

-- Projects (September 2026). Every design a person owns is one of their
-- projects, listed on /projects. Three things the page needs that a design
-- did not carry:
--   pinned          held at the top of the owner's list; private to them.
--   deleted_at      in the Trash since then; purged 30 days later. A trashed
--                   design is made private while it is there, and
--   trashed_public  remembers whether it was published, so a restore puts it
--                   back exactly as it was.
--   origin          how it began, when that deserves a badge ('ai').
ALTER TABLE designs ADD COLUMN IF NOT EXISTS pinned         BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMPTZ;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS trashed_public BOOLEAN NOT NULL DEFAULT false;
-- Taken down by a moderator (audit round four). Until this column, a takedown
-- only made a design private, and its owner could publish it again in one
-- request. Set once, never cleared by the owner; every path that can publish
-- (patch, restore) refuses while it is set.
ALTER TABLE designs ADD COLUMN IF NOT EXISTS taken_down_at TIMESTAMPTZ;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS origin         TEXT;
CREATE INDEX IF NOT EXISTS designs_owner_updated_idx ON designs (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS designs_trash_idx ON designs (deleted_at) WHERE deleted_at IS NOT NULL;

-- Usernames are unique ignoring case (audit round four): the column's UNIQUE
-- is case-sensitive, so "Alice" could be registered next to "alice". The
-- repository refuses a case variant on every write; this index makes it a
-- fact of the table. If an existing database already holds a pair, this one
-- statement is skipped at boot (logged) and the repository check still holds.
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));

-- Keys the server keeps for itself, made once at random (performance plan
-- P3.4): today only the community feed's cursor key (feedCursor.ts), so a
-- cursor stays good across a deploy and between instances. It guards no
-- secret (a cursor names a public row), only that the server parses nothing
-- it did not issue.
CREATE TABLE IF NOT EXISTS server_keys (
  name       TEXT PRIMARY KEY,
  secret     BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pro (October 2026; server/src/proPlan.ts has every number, pro.ts the rules).
-- Nothing here is read while PRO_MODE is off.
--
-- pro_passes: what an account holds. plan is monthly | gift (until 31 Oct
-- 2026 also match | season | group; see "Pro becomes one monthly plan"
-- below); source says how it came: an accepted gift, granted by an admin, or
-- bought.
-- A pass is never edited, only revoked (revoked_at), so the history stays.
CREATE TABLE IF NOT EXISTS pro_passes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan       TEXT NOT NULL CHECK (plan IN ('monthly', 'gift')),
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('gift', 'admin', 'payment')),
  payment_id TEXT UNIQUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS pro_passes_user_idx ON pro_passes (user_id, ends_at DESC);

-- The 7-day gift: one row per account, ever (the primary key is the account).
-- Offered when the account qualifies, accepted once; accepting creates the pass.
-- claim_by is no longer read or written: the gift never expires.
CREATE TABLE IF NOT EXISTS pro_gifts (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  offered_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  claim_by    TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  pass_id     UUID REFERENCES pro_passes(id) ON DELETE SET NULL
);

-- Allowance counters: one row per account, kind and period ('d:2026-10-28',
-- 'w:2026-10-25', 'm:2026-10', Riyadh time). Rows untouched for 45 days are
-- deleted daily.
CREATE TABLE IF NOT EXISTS pro_allowance (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  period     TEXT NOT NULL,
  used       INT NOT NULL DEFAULT 0 CHECK (used >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, period)
);
CREATE INDEX IF NOT EXISTS pro_allowance_updated_idx ON pro_allowance (updated_at);

-- "Tell me when Pro opens": who asked, once each.
CREATE TABLE IF NOT EXISTS pro_notify (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pro becomes one monthly plan (31 Oct 2026): the Match Pass, the Season Pass
-- and the group plan are replaced by "monthly" (SAR 19 for 30 days). Passes
-- granted under the old names (by hand, during preview) become months of Pro;
-- the code reads the old names that way too, until this has run. Each
-- statement is safe to run again.
ALTER TABLE pro_passes DROP CONSTRAINT IF EXISTS pro_passes_plan_check;
UPDATE pro_passes SET plan = 'monthly' WHERE plan IN ('match', 'season', 'group');
ALTER TABLE pro_passes ADD CONSTRAINT pro_passes_plan_check CHECK (plan IN ('monthly', 'gift'));

-- The gift never expires (31 Oct 2026): an offer waits until it is started,
-- so the claim-by date is no longer required, or kept.
ALTER TABLE pro_gifts ALTER COLUMN claim_by DROP NOT NULL;
UPDATE pro_gifts SET claim_by = NULL WHERE claim_by IS NOT NULL;

-- When the gift was first put in front of its holder (22 Nov 2026): the card on
-- My projects or the gift sheet. A row is made when an account qualifies, on
-- any page; this says the offer was actually shown, so /admin can tell
-- "eligible" from "saw it". Empty for offers shown before this was recorded.
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ;

-- The automatic gift (22 Nov 2026, PRO_AUTO_GIFT): a gift that started by
-- itself (auto), the language its holder was reading, when the welcome and
-- the end card were shown (once each), the Pro items its holder's exports
-- carried while it ran (for the end card), and its three emails, each taken
-- once before it is sent (proGift.ts). stop_token is the emails' "stop these
-- emails" link; a row made before this gets one when its gift starts.
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS lang TEXT CHECK (lang IS NULL OR lang IN ('en', 'ar'));
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS welcome_at TIMESTAMPTZ;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS end_seen_at TIMESTAMPTZ;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS uses JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS mail_start_at TIMESTAMPTZ;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS mail_soon_at TIMESTAMPTZ;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS mail_end_at TIMESTAMPTZ;
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS stop_token TEXT CHECK (stop_token IS NULL OR char_length(stop_token) BETWEEN 24 AND 64);
CREATE UNIQUE INDEX IF NOT EXISTS pro_gifts_stop_idx ON pro_gifts (stop_token) WHERE stop_token IS NOT NULL;
-- When its holder ticked "email me Pro's news and offers" on the welcome
-- (never ticked for them). Only then does the email after the gift ends carry
-- a price; without it that email is a plain notice. NULL: not asked, or no.
ALTER TABLE pro_gifts ADD COLUMN IF NOT EXISTS offers_ok_at TIMESTAMPTZ;

-- Club kits on the account (Pro, 1 Nov 2026; server/src/kitRepo.ts). A fan's
-- kits used to live in one browser only; now they are on the account, on every
-- device. At most 3 kits per account (kitRepo.put decides under a lock); a kit
-- names its logos by SHA-256, and a logo no kit names is deleted with the
-- write that dropped it. Logos are PNG only, at most 512 px and 400 KB, with
-- their metadata stripped (kitRoutes.ts). made_at is the fan's own clock, in
-- ms, so kits keep the order they were made in. Each statement is safe to run
-- again.
CREATE TABLE IF NOT EXISTS pro_club_kits (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kit_id     TEXT NOT NULL CHECK (kit_id SIMILAR TO 'k[0-9a-z]{8,32}'),
  name       TEXT NOT NULL CHECK (char_length(name) <= 40),
  colours    TEXT[] NOT NULL CHECK (cardinality(colours) BETWEEN 1 AND 255),
  font       TEXT NOT NULL DEFAULT '' CHECK (char_length(font) <= 32),
  made_at    BIGINT NOT NULL DEFAULT 0,
  logos      TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(logos) <= 4),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kit_id)
);
CREATE TABLE IF NOT EXISTS pro_kit_logos (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hash       TEXT NOT NULL CHECK (hash SIMILAR TO '[0-9a-f]{64}'),
  png        BYTEA NOT NULL CHECK (octet_length(png) <= 400000),
  width      INT NOT NULL CHECK (width BETWEEN 1 AND 512),
  height     INT NOT NULL CHECK (height BETWEEN 1 AND 512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, hash)
);

-- A fan's own credit line (Pro): their handle or group name, drawn small in a
-- corner of their exports (src/ui/creditLine.ts). One per account, at most 32
-- characters, cleaned by core/kitRules.cleanCredit before it is kept.
CREATE TABLE IF NOT EXISTS pro_credit_lines (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 32),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "What would you pay for a month of Pro?" (8 Nov 2026; server/src/proPrice.ts).
-- While Pro is not on sale, /pro asks every visitor instead of showing a
-- price. One answer per voter, replaced when they answer again: an account
-- ('u:' and its id) or a signed-out browser ('d:' and the SHA-256 of the
-- random key the page keeps in localStorage; the key itself is never kept).
-- An account's answer goes with the account. Each statement is safe to run
-- again.
CREATE TABLE IF NOT EXISTS pro_price_answers (
  id         BIGSERIAL PRIMARY KEY,
  voter      TEXT NOT NULL UNIQUE CHECK (voter ~ '^(u:[0-9a-f-]{36}|d:[0-9a-f]{64})$'),
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  amount     NUMERIC(8,2) NOT NULL CHECK (amount >= 0 AND amount <= 999),
  currency   TEXT NOT NULL CHECK (currency IN ('SAR', 'USD')),
  lang       TEXT NOT NULL CHECK (lang IN ('en', 'ar')),
  comment    TEXT CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pro_price_answers_updated ON pro_price_answers (updated_at DESC);

-- "Not for me" and where an answer was given (10 Nov 2026): a fan can say
-- they would not pay for Pro at all (kept as amount 0), and the editor asks
-- signed-in fans once in a card (src/ui/priceAsk.ts) as well as /pro.
ALTER TABLE pro_price_answers ADD COLUMN IF NOT EXISTS wont_pay BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pro_price_answers ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'page' CHECK (source IN ('page', 'editor'));

-- Pro orders (payments v1, 12 Nov 2026; server/src/payRepo.ts, payments.ts).
-- One row per "Get Pro" press: the Moyasar invoice it made, and the pass it
-- paid for. The fan pays on Moyasar's own page; nothing about a card is kept
-- here, only the amount, Moyasar's references and how it was paid
-- ('applepay', 'creditcard', ...). A row is only read or written while
-- PRO_PAYMENTS is on. An order outlives its account (user_id is emptied, the
-- pass goes): it is the record of a sale. amount and refunded are halalas.
-- Each statement is safe to run again.
CREATE TABLE IF NOT EXISTS pro_orders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  amount      INT NOT NULL CHECK (amount >= 100),
  currency    TEXT NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  days        INT NOT NULL CHECK (days BETWEEN 1 AND 400),
  lang        TEXT NOT NULL CHECK (lang IN ('en', 'ar')),
  test_mode   BOOLEAN NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'failed', 'expired', 'review')),
  invoice_id  TEXT UNIQUE CHECK (invoice_id IS NULL OR invoice_id ~ '^[0-9a-fA-F-]{36}$'),
  invoice_url TEXT CHECK (invoice_url IS NULL OR invoice_url LIKE 'https://%'),
  payment_id  TEXT,
  method      TEXT CHECK (method IS NULL OR char_length(method) <= 32),
  pass_id     UUID REFERENCES pro_passes(id) ON DELETE SET NULL,
  note        TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at     TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  refunded    INT NOT NULL DEFAULT 0 CHECK (refunded >= 0 AND refunded <= amount)
);
CREATE INDEX IF NOT EXISTS pro_orders_user_idx ON pro_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pro_orders_created_idx ON pro_orders (created_at DESC);

-- Payments v2 (16 Nov 2026; payRepo.ts, payments.ts). Nothing here is read or
-- written until its switch is set (PRO_CHECKOUT=form, MOYASAR_VERIFY=webhook,
-- PRO_AUTORENEW=on); until then every order is kind 'invoice', as before.
--
-- Auto-renew ("Keep Pro on"): at most one row per account. token is Moyasar's
-- name for the card it keeps (never a card number); with it are the card's
-- brand, last four digits and expiry. A row that renews (active, failing)
-- always has a token; one that does not never has. Deleting the account
-- deletes the row (the code puts the token in pro_token_trash first).
-- amount is halalas. Each statement is safe to run again.
CREATE TABLE IF NOT EXISTS pro_subscriptions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status         TEXT NOT NULL CHECK (status IN ('active', 'failing', 'cancelled', 'ended')),
  token          TEXT CHECK (token IS NULL OR token ~ '^token_[A-Za-z0-9]{8,100}$'),
  method         TEXT CHECK (method IS NULL OR char_length(method) <= 32),
  brand          TEXT CHECK (brand IS NULL OR char_length(brand) <= 32),
  last_four      TEXT CHECK (last_four IS NULL OR last_four ~ '^[0-9]{4}$'),
  exp_month      INT CHECK (exp_month IS NULL OR exp_month BETWEEN 1 AND 12),
  exp_year       INT CHECK (exp_year IS NULL OR exp_year BETWEEN 2000 AND 2100),
  amount         INT NOT NULL CHECK (amount >= 100),
  days           INT NOT NULL CHECK (days BETWEEN 1 AND 400),
  lang           TEXT NOT NULL CHECK (lang IN ('en', 'ar')),
  test_mode      BOOLEAN NOT NULL,
  cycle          INT NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  opted_in_at    TIMESTAMPTZ NOT NULL,
  next_charge_at TIMESTAMPTZ,
  reminded_for   TIMESTAMPTZ,
  reminded_at    TIMESTAMPTZ,
  attempts       INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error     TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 60),
  cancel_token   TEXT NOT NULL UNIQUE CHECK (char_length(cancel_token) >= 24),
  cancelled_at   TIMESTAMPTZ,
  end_reason     TEXT CHECK (end_reason IS NULL OR char_length(end_reason) <= 60),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Never chargeable without a card, and never a card kept once it no longer renews.
  CHECK ((status IN ('active', 'failing')) = (token IS NOT NULL)),
  CHECK (status NOT IN ('active', 'failing') OR next_charge_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pro_subscriptions_due_idx ON pro_subscriptions (next_charge_at) WHERE status IN ('active', 'failing');

-- Tokens Moyasar must still be asked to delete (cancelled, replaced, or their
-- account deleted). A token goes in here in the same transaction that takes
-- it off its subscription, and comes out once Moyasar has deleted it.
CREATE TABLE IF NOT EXISTS pro_token_trash (
  token      TEXT PRIMARY KEY CHECK (token ~ '^token_[A-Za-z0-9]{8,100}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Orders: how each is paid, the "Keep Pro on" choice made with it, and for a
-- renewal whose it is and which one. For 'form' and 'renewal' orders
-- payment_id is chosen by this server when the order is made (Moyasar creates
-- the payment under it), so it is unique among them; and a subscription has
-- at most one order per cycle that is not a failed try, which is what stops a
-- renewal being charged twice.
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice', 'form', 'renewal'));
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS keep BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS keep_at TIMESTAMPTZ;
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS attempted_at TIMESTAMPTZ;
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS subscription_id UUID REFERENCES pro_subscriptions(id) ON DELETE SET NULL;
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS cycle INT CHECK (cycle IS NULL OR cycle >= 1);
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS fail TEXT CHECK (fail IS NULL OR char_length(fail) <= 24);
CREATE UNIQUE INDEX IF NOT EXISTS pro_orders_payment_idx ON pro_orders (payment_id) WHERE kind <> 'invoice';
CREATE UNIQUE INDEX IF NOT EXISTS pro_orders_cycle_idx ON pro_orders (subscription_id, cycle)
  WHERE kind = 'renewal' AND status IN ('pending', 'paid', 'refunded', 'review');

-- Refunds told to the fan, and refund requests (19 Nov 2026; payRepo.ts,
-- payments.ts "refunds, told and asked for"). Nothing here is read or written
-- for an account that never had an order.
--
-- On an order: brand is the card's scheme as Moyasar names it ('mada', 'visa',
-- 'master'; never a number), for "how it was paid" on the account page.
-- refund_mail_at is set by the one caller that sends the refund email, so it
-- goes out once whoever notices the refund (/admin, the webhook, two servers);
-- refund_seen_at is set when the site's one-time notice has been shown.
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS brand TEXT CHECK (brand IS NULL OR char_length(brand) <= 32);
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS refund_mail_at TIMESTAMPTZ;
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS refund_seen_at TIMESTAMPTZ;

-- A fan's request for the refund the terms promise: at most one per order,
-- ever. used is how much of Pro's allowances the order's pass had used when
-- they asked (0 is "not used"); auto says the refund was made by the
-- PRO_AUTO_REFUND switch rather than by a person. The row outlives its
-- account, like the order it is about.
CREATE TABLE IF NOT EXISTS pro_refund_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       UUID NOT NULL UNIQUE REFERENCES pro_orders(id) ON DELETE CASCADE,
  user_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  note           TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  used           INT NOT NULL DEFAULT 0 CHECK (used >= 0),
  auto           BOOLEAN NOT NULL DEFAULT false,
  decline_reason TEXT CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 500),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at     TIMESTAMPTZ,
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK (status <> 'declined' OR decline_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pro_refund_requests_open_idx ON pro_refund_requests (created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS pro_refund_requests_user_idx ON pro_refund_requests (user_id);

-- Pro's launch (19 Nov 2026; server/src/proLaunch.ts has the rules,
-- launchRepo.ts the store). Nothing here is written until Pro is on sale for
-- real (PRO_PAYMENTS=on, a live Moyasar key, PRO_MODE=on): on a test key or in
-- preview all three tables stay empty.
--
-- pro_launch: the moment Pro went on sale. One row, ever (the primary key is
-- the constant true), so a restart or a second server reads the same moment.
CREATE TABLE IF NOT EXISTS pro_launch (
  id          BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  launched_at TIMESTAMPTZ NOT NULL
);

-- pro_founders: the founders as they stood at the launch moment, copied in
-- the transaction that recorded it. One row per account. The one email:
-- mail_claimed_at is set by the single UPDATE that takes the send (given back
-- only when the mail service refused the message), mail_sent_at when it went;
-- mail_skip says why it never will (the fan asked for no such emails, or the
-- address is gone). bonus_order_id is the order the founders bonus went to:
-- set once, ever, in the transaction that marks that order paid. stop_token
-- opens the email's "stop these emails" link and can do nothing else.
CREATE TABLE IF NOT EXISTS pro_founders (
  user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  source          TEXT NOT NULL CHECK (source IN ('notify', 'price', 'both')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  mail_claimed_at TIMESTAMPTZ,
  mail_sent_at    TIMESTAMPTZ,
  mail_tries      INT NOT NULL DEFAULT 0 CHECK (mail_tries >= 0),
  mail_error      TEXT CHECK (mail_error IS NULL OR char_length(mail_error) <= 200),
  mail_skip       TEXT CHECK (mail_skip IS NULL OR mail_skip IN ('stopped', 'no_email')),
  stop_token      TEXT NOT NULL UNIQUE CHECK (char_length(stop_token) BETWEEN 24 AND 64),
  bonus_order_id  UUID REFERENCES pro_orders(id) ON DELETE SET NULL,
  bonus_at        TIMESTAMPTZ,
  -- Sent means it was claimed first; a skipped one was never sent.
  CHECK (mail_sent_at IS NULL OR mail_claimed_at IS NOT NULL),
  CHECK (mail_skip IS NULL OR mail_sent_at IS NULL)
);
CREATE INDEX IF NOT EXISTS pro_founders_unsent_idx ON pro_founders (created_at) WHERE mail_sent_at IS NULL AND mail_claimed_at IS NULL AND mail_skip IS NULL;

-- Accounts that asked for no emails about Pro's news and offers (the "stop
-- these emails" link). Receipts, refunds and renewal reminders are not such
-- emails: they are owed with a purchase and are always sent.
CREATE TABLE IF NOT EXISTS pro_mail_stops (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  via        TEXT CHECK (via IS NULL OR char_length(via) <= 40)
);

-- An order's founders bonus: the extra days its pass was given on top of the
-- days it bought (0 for every order but a founder's first, paid in time).
-- They are part of the order's one pass, so a refund ends them with it.
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS bonus_days INT NOT NULL DEFAULT 0 CHECK (bonus_days BETWEEN 0 AND 60);

-- What an order buys (22 Nov 2026): 30 days of Pro ('monthly', every order
-- before this) or the match pass ('match': a few days of the same Pro, bought
-- outright, never renewed). Both give a pass of plan 'monthly'; the product
-- only decides the price, the length and that a match pass cannot renew.
-- src: where "Get Pro" was pressed (post, share, export, page, giftend,
-- limit, account), for /admin's funnel; NULL when the browser did not say.
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS product TEXT NOT NULL DEFAULT 'monthly' CHECK (product IN ('monthly', 'match'));
ALTER TABLE pro_orders ADD COLUMN IF NOT EXISTS src TEXT CHECK (src IS NULL OR src ~ '^[a-z]{2,12}$');

-- The year (22 Nov 2026): a third product, 'year', 365 days of the same Pro
-- for one payment, never renewed. Like the match pass it gives a pass of plan
-- 'monthly'. The column's own check (above) names two products, so it is
-- replaced by one that names three; dropping and adding it again is safe to
-- run every boot.
ALTER TABLE pro_orders DROP CONSTRAINT IF EXISTS pro_orders_product_check;
ALTER TABLE pro_orders ADD CONSTRAINT pro_orders_product_check CHECK (product IN ('monthly', 'match', 'year'));

-- Tifo events (15 Nov 2026; server/src/eventRepo.ts, tifoEvents.ts,
-- eventRoutes.ts). A themed contest the admin makes on /admin: announced, open
-- for entries, in voting, then closed and confirmed by hand. The stage is
-- worked out from the four times, never stored. One entry per account per
-- event, and a design is entered once; one vote per account per entry, with
-- "counted" saying whether it goes in the result (an email verified before
-- voting opened). Entries and votes go with their event, design and account;
-- a result keeps the winner's account apart from the design, so "one prize
-- per 90 days" outlives a deleted tifo. Nothing here is read until an event
-- is made. Each statement is safe to run again.
CREATE TABLE IF NOT EXISTS tifo_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  title_en      TEXT NOT NULL CHECK (char_length(title_en) BETWEEN 1 AND 60),
  title_ar      TEXT NOT NULL CHECK (char_length(title_ar) BETWEEN 1 AND 60),
  line_en       TEXT NOT NULL CHECK (char_length(line_en) <= 200),
  line_ar       TEXT NOT NULL CHECK (char_length(line_ar) <= 200),
  announce_at   TIMESTAMPTZ NOT NULL,
  open_at       TIMESTAMPTZ NOT NULL,
  vote_at       TIMESTAMPTZ NOT NULL,
  close_at      TIMESTAMPTZ NOT NULL,
  prize_days    INT NOT NULL DEFAULT 30 CHECK (prize_days BETWEEN 0 AND 90),
  cancelled_at  TIMESTAMPTZ,
  confirmed_at  TIMESTAMPTZ,
  winner_design UUID REFERENCES designs(id) ON DELETE SET NULL,
  second_design UUID REFERENCES designs(id) ON DELETE SET NULL,
  third_design  UUID REFERENCES designs(id) ON DELETE SET NULL,
  winner_user   UUID REFERENCES users(id) ON DELETE SET NULL,
  prize_pass    UUID REFERENCES pro_passes(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (announce_at <= open_at AND open_at < vote_at AND vote_at < close_at)
);
CREATE TABLE IF NOT EXISTS tifo_event_entries (
  event_id            UUID NOT NULL REFERENCES tifo_events(id) ON DELETE CASCADE,
  design_id           UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entered_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  disqualified_reason TEXT CHECK (disqualified_reason IS NULL OR char_length(disqualified_reason) BETWEEN 1 AND 120),
  PRIMARY KEY (event_id, user_id),
  UNIQUE (event_id, design_id)
);
CREATE INDEX IF NOT EXISTS tifo_event_entries_design_idx ON tifo_event_entries (design_id);
CREATE INDEX IF NOT EXISTS tifo_event_entries_user_idx ON tifo_event_entries (user_id);
CREATE TABLE IF NOT EXISTS tifo_event_votes (
  event_id  UUID NOT NULL REFERENCES tifo_events(id) ON DELETE CASCADE,
  design_id UUID NOT NULL REFERENCES designs(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  counted   BOOLEAN NOT NULL DEFAULT TRUE,
  voted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, design_id, user_id)
);
CREATE INDEX IF NOT EXISTS tifo_event_votes_design_idx ON tifo_event_votes (design_id);
CREATE INDEX IF NOT EXISTS tifo_event_votes_user_idx ON tifo_event_votes (user_id);

-- What an account rates Pro (28 Nov 2026, PRO_RATINGS; pro.ts ratingDue). One
-- row per account, made when the question is first shown about a pass that
-- ended (stars NULL until it is answered, so a question put away is not asked
-- again for that pass). comment is the fan's own words, at most 280
-- characters. show_ok_at is when the fan ticked "show my rating and words
-- with my name" (never ticked for them); approved_at is when the admin let
-- those words be shown on /pro and the home page (PRO_RATINGS_SHOW). The
-- average counts every answer, shown or not. Each statement is safe to run
-- again.
CREATE TABLE IF NOT EXISTS pro_ratings (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pass_id     UUID REFERENCES pro_passes(id) ON DELETE SET NULL,
  plan        TEXT CHECK (plan IS NULL OR plan IN ('monthly', 'gift')),
  asked_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  stars       SMALLINT CHECK (stars IS NULL OR stars BETWEEN 1 AND 5),
  comment     TEXT CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 280),
  show_ok_at  TIMESTAMPTZ,
  lang        TEXT CHECK (lang IS NULL OR lang IN ('en', 'ar')),
  rated_at    TIMESTAMPTZ,
  approved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pro_ratings_rated_idx ON pro_ratings (rated_at DESC) WHERE stars IS NOT NULL;

-- What Pro is used for, per account (1 Dec 2026, PRO_USE_LOG; pro.ts
-- perkUsed). One row per pass and Pro item: how many exports left the site
-- carrying that item while the pass was the Pro its holder had ('vertical',
-- 'hd', 'poster', 'nomark', 'led', 'font', 'portrait', 'credit', 'kit'...;
-- the list is pro.ts PERK_KEYS). Counts only: never the design, the file or
-- its name. Read by /admin -> Members. Goes with the pass or the account.
-- Safe to run again.
CREATE TABLE IF NOT EXISTS pro_perk_use (
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pass_id  UUID NOT NULL REFERENCES pro_passes(id) ON DELETE CASCADE,
  perk     TEXT NOT NULL CHECK (char_length(perk) BETWEEN 2 AND 24),
  n        INT NOT NULL DEFAULT 0 CHECK (n >= 0),
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, pass_id, perk)
);
CREATE INDEX IF NOT EXISTS pro_perk_use_pass_idx ON pro_perk_use (pass_id);
