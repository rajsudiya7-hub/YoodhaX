/*
# Add OTC strategy feedback memory

1. New Tables
- `otc_strategy_feedback` stores one row for each manually recorded OTC signal outcome.
- `id` is the generated primary key.
- `pattern_key` identifies the candle and market-context setup.
- `signal` stores CALL or PUT.
- `outcome` stores WIN or LOSS.
- `snapshot` stores the non-sensitive analysis context used for learning.
- `created_at` records when the outcome was logged.

2. Security
- Row level security is enabled.
- This app has a shared dashboard experience, so the anon and authenticated roles can read and write feedback rows.
- CRUD permissions are split into four policies rather than using a blanket policy.

3. Important Notes
- Existing tables and user data are unchanged.
- The table supports adaptive setup blocking after repeated losses.
*/

CREATE TABLE IF NOT EXISTS otc_strategy_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern_key text NOT NULL,
  signal text NOT NULL CHECK (signal IN ('CALL', 'PUT')),
  outcome text NOT NULL CHECK (outcome IN ('WIN', 'LOSS')),
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE otc_strategy_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read OTC strategy feedback" ON otc_strategy_feedback;
CREATE POLICY "Public can read OTC strategy feedback"
  ON otc_strategy_feedback FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Public can insert OTC strategy feedback" ON otc_strategy_feedback;
CREATE POLICY "Public can insert OTC strategy feedback"
  ON otc_strategy_feedback FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Public can update OTC strategy feedback" ON otc_strategy_feedback;
CREATE POLICY "Public can update OTC strategy feedback"
  ON otc_strategy_feedback FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Public can delete OTC strategy feedback" ON otc_strategy_feedback;
CREATE POLICY "Public can delete OTC strategy feedback"
  ON otc_strategy_feedback FOR DELETE
  TO anon, authenticated
  USING (true);

CREATE INDEX IF NOT EXISTS idx_otc_strategy_feedback_pattern_key
  ON otc_strategy_feedback(pattern_key);
CREATE INDEX IF NOT EXISTS idx_otc_strategy_feedback_created_at
  ON otc_strategy_feedback(created_at DESC);
