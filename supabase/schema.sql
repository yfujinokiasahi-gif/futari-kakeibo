-- ============================================================================
-- ふたり家計 (Futari Kakeibo) - Supabase 夫婦リアルタイム同期用スキーマ
-- ============================================================================
-- Supabase の SQL Editor にこのファイルの内容をすべて貼り付けて「Run」を押してください。
-- パスコード（SHA-256ハッシュ）を知っている夫婦のスマホ間だけでデータを読み書きできます。

CREATE TABLE IF NOT EXISTS public.household_sync_rooms (
  sync_code TEXT PRIMARY KEY,
  passcode_hash TEXT NOT NULL,
  state JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLSを有効化し、直接SELECT/INSERT/UPDATEは一切拒否する（下のRPC経由でのみ許可）
ALTER TABLE public.household_sync_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "deny_direct_access" ON public.household_sync_rooms;
CREATE POLICY "deny_direct_access"
  ON public.household_sync_rooms
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

-- 1) 新しい世帯ルームを作成するRPC
CREATE OR REPLACE FUNCTION public.sync_create_household(
  p_sync_code TEXT,
  p_passcode_hash TEXT,
  p_initial_state JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_code TEXT := UPPER(TRIM(p_sync_code));
BEGIN
  IF LENGTH(v_clean_code) < 4 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SYNC_CODE_TOO_SHORT');
  END IF;

  IF EXISTS (SELECT 1 FROM public.household_sync_rooms WHERE sync_code = v_clean_code) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ROOM_ALREADY_EXISTS');
  END IF;

  INSERT INTO public.household_sync_rooms (sync_code, passcode_hash, state, version, updated_at)
  VALUES (v_clean_code, p_passcode_hash, p_initial_state, 1, NOW());

  RETURN jsonb_build_object(
    'ok', TRUE,
    'state', p_initial_state,
    'version', 1
  );
END;
$$;

-- 2) パスコードを検証して最新データを取得するRPC
CREATE OR REPLACE FUNCTION public.sync_pull_household(
  p_sync_code TEXT,
  p_passcode_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_code TEXT := UPPER(TRIM(p_sync_code));
  v_row public.household_sync_rooms%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.household_sync_rooms
  WHERE sync_code = v_clean_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ROOM_NOT_FOUND');
  END IF;

  IF v_row.passcode_hash <> p_passcode_hash THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'INVALID_PASSCODE');
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'state', v_row.state,
    'version', v_row.version,
    'updated_at', v_row.updated_at
  );
END;
$$;

-- 3) パスコードを検証してクラウドデータを更新するRPC
CREATE OR REPLACE FUNCTION public.sync_push_household(
  p_sync_code TEXT,
  p_passcode_hash TEXT,
  p_state JSONB,
  p_expected_version BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_code TEXT := UPPER(TRIM(p_sync_code));
  v_row public.household_sync_rooms%ROWTYPE;
  v_new_version BIGINT;
BEGIN
  SELECT * INTO v_row
  FROM public.household_sync_rooms
  WHERE sync_code = v_clean_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ROOM_NOT_FOUND');
  END IF;

  IF v_row.passcode_hash <> p_passcode_hash THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'INVALID_PASSCODE');
  END IF;

  IF p_expected_version IS NOT NULL AND v_row.version <> p_expected_version THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'VERSION_CONFLICT',
      'state', v_row.state,
      'version', v_row.version
    );
  END IF;

  v_new_version := v_row.version + 1;

  UPDATE public.household_sync_rooms
  SET state = p_state,
      version = v_new_version,
      updated_at = NOW()
  WHERE sync_code = v_clean_code;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'state', p_state,
    'version', v_new_version
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_create_household(TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pull_household(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_push_household(TEXT, TEXT, JSONB, BIGINT) TO anon, authenticated;
