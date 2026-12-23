-- Ledger consistency check (DATABASE.md §6, §9.4). One row per problem; no rows means the
-- ledger and the live snapshot agree. Read-only. Run with:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -f scripts/ledger-check.sql
WITH heads AS (
  SELECT m.id AS match_id, m.game_no, s.innings, s.runs, s.wickets, s.legal_balls, s.last_seq
    FROM matches m JOIN match_state s ON s.match_id = m.id
),
ledger AS (
  SELECT match_id, min(seq) AS first_seq, max(seq) AS last_seq, count(*) AS n
    FROM balls GROUP BY match_id
),
innings_now AS (
  SELECT b.match_id,
         sum(b.total_runs)::int AS runs,
         count(*) FILTER (WHERE b.wicket_kind IS NOT NULL)::int AS wickets,
         count(*) FILTER (WHERE b.is_legal)::int AS legal_balls
    FROM balls b JOIN heads h
      ON h.match_id = b.match_id AND h.game_no = b.game_no AND h.innings = b.innings
   GROUP BY b.match_id
),
problems AS (
  SELECT l.match_id, 'seq gap: ' || (l.last_seq - l.first_seq + 1 - l.n) || ' missing between '
         || l.first_seq || ' and ' || l.last_seq AS problem
    FROM ledger l WHERE l.n <> l.last_seq - l.first_seq + 1
  UNION ALL
  SELECT h.match_id, 'match_state.last_seq ' || h.last_seq || ' but newest ball is ' || l.last_seq
    FROM heads h JOIN ledger l USING (match_id) WHERE h.last_seq <> l.last_seq
  UNION ALL
  SELECT h.match_id, format('score %s/%s after %s balls, but the balls add up to %s/%s after %s',
         h.runs, h.wickets, h.legal_balls,
         coalesce(i.runs, 0), coalesce(i.wickets, 0), coalesce(i.legal_balls, 0))
    FROM heads h LEFT JOIN innings_now i USING (match_id)
   WHERE (h.runs, h.wickets, h.legal_balls)
         IS DISTINCT FROM (coalesce(i.runs, 0), coalesce(i.wickets, 0), coalesce(i.legal_balls, 0))
  UNION ALL
  SELECT p.match_id, format('over %s of game %s innings %s scored with %s runs, balls say %s',
         p.over, p.game_no, p.innings, p.actual_runs, o.runs)
    FROM (SELECT DISTINCT match_id, game_no, innings, over, actual_runs
            FROM predictions WHERE status = 'scored') p
    JOIN (SELECT match_id, game_no, innings, over, sum(total_runs)::int AS runs
            FROM balls GROUP BY 1, 2, 3, 4) o USING (match_id, game_no, innings, over)
   WHERE p.actual_runs <> o.runs
)
SELECT match_id || ': ' || problem FROM problems ORDER BY 1;
