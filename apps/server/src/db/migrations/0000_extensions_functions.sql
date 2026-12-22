-- DATABASE.md §4.1: extension and helper functions. Runs before the tables (users.email is citext).
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint

-- Prediction bucket for a number of runs in an over (PRD §9). Mirrored in
-- packages/shared/src/predictions/buckets.ts; a test checks both agree for 0–36 runs.
CREATE FUNCTION bucket_for(runs integer) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN runs <= 5 THEN '0-5' WHEN runs <= 10 THEN '6-10' ELSE '11+' END
$$;
--> statement-breakpoint

CREATE FUNCTION bucket_rank(bucket text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 WHEN '11+' THEN 2 END::smallint
$$;
--> statement-breakpoint

-- 10 for the exact bucket, 3 for an adjacent bucket, else 0.
CREATE FUNCTION bucket_points(predicted text, actual text) RETURNS smallint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE abs(bucket_rank(predicted) - bucket_rank(actual))
           WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END::smallint
$$;
--> statement-breakpoint

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
