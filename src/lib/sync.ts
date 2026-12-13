import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { HouseholdState, SyncConfig } from '../types/kakeibo';
import { mergeHouseholdStates } from './storage';

let cachedClient: SupabaseClient | null = null;
let cachedClientKey = '';

function getClient(url: string, anonKey: string): SupabaseClient {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  const key = `${cleanUrl}::${cleanKey}`;
  if (cachedClient && cachedClientKey === key) {
    return cachedClient;
  }
  cachedClient = createClient(cleanUrl, cleanKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cachedClientKey = key;
  return cachedClient;
}

export function isSyncConfigured(config: SyncConfig): boolean {
  return Boolean(
    config.supabaseUrl.trim() &&
      config.supabaseAnonKey.trim() &&
      config.syncCode.trim() &&
      config.passcode.trim(),
  );
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic non-WebCrypto fallback for non-HTTPS local LAN testing
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

export function generateSyncCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'FUTARI-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

interface RpcResponse {
  ok: boolean;
  state?: HouseholdState;
  version?: number;
  error?: string;
}

function mapSyncError(code?: string): string {
  switch (code) {
    case 'ROOM_ALREADY_EXISTS':
      return 'その世帯コードは既に使われています。別のコードにするか「参加する」を選んでください。';
    case 'ROOM_NOT_FOUND':
      return '世帯コードが見つかりません。コードを確認してください。';
    case 'INVALID_PASSCODE':
      return '合言葉（パスコード）が一致しません。';
    case 'SYNC_CODE_TOO_SHORT':
      return '世帯コードは4文字以上にしてください。';
    default:
      return code || 'クラウド同期中にエラーが発生しました。';
  }
}

function normalizeSyncedState(state: HouseholdState): HouseholdState {
  return {
    ...state,
    investments: Array.isArray(state.investments) ? state.investments : [],
    investmentSnapshots: Array.isArray(state.investmentSnapshots)
      ? state.investmentSnapshots
      : [],
    utilityBills: Array.isArray(state.utilityBills) ? state.utilityBills : [],
    deletedIds: state.deletedIds ?? {},
  };
}

export async function createHouseholdRoom(
  config: SyncConfig,
  initialState: HouseholdState,
): Promise<{ state: HouseholdState; version: number }> {
  const client = getClient(config.supabaseUrl, config.supabaseAnonKey);
  const passcodeHash = await sha256Hex(`${config.syncCode.toUpperCase().trim()}:${config.passcode}`);
  const { data, error } = await client.rpc('sync_create_household', {
    p_sync_code: config.syncCode.toUpperCase().trim(),
    p_passcode_hash: passcodeHash,
    p_initial_state: initialState,
  });

  if (error) {
    throw new Error(`Supabase接続エラー: ${error.message}`);
  }
  const res = data as RpcResponse;
  if (!res?.ok || !res.state) {
    throw new Error(mapSyncError(res?.error));
  }
  return { state: normalizeSyncedState(res.state), version: Number(res.version ?? 1) };
}

export async function pullStateFromCloud(
  config: SyncConfig,
): Promise<{ state: HouseholdState; version: number }> {
  const client = getClient(config.supabaseUrl, config.supabaseAnonKey);
  const passcodeHash = await sha256Hex(`${config.syncCode.toUpperCase().trim()}:${config.passcode}`);
  const { data, error } = await client.rpc('sync_pull_household', {
    p_sync_code: config.syncCode.toUpperCase().trim(),
    p_passcode_hash: passcodeHash,
  });

  if (error) {
    throw new Error(`Supabase取得エラー: ${error.message}`);
  }
  const res = data as RpcResponse;
  if (!res?.ok || !res.state) {
    throw new Error(mapSyncError(res?.error));
  }
  return { state: normalizeSyncedState(res.state), version: Number(res.version ?? 1) };
}

export async function pushStateToCloud(
  config: SyncConfig,
  localState: HouseholdState,
  expectedVersion?: number,
): Promise<{ state: HouseholdState; version: number }> {
  const client = getClient(config.supabaseUrl, config.supabaseAnonKey);
  const cleanCode = config.syncCode.toUpperCase().trim();
  const passcodeHash = await sha256Hex(`${cleanCode}:${config.passcode}`);

  const { data, error } = await client.rpc('sync_push_household', {
    p_sync_code: cleanCode,
    p_passcode_hash: passcodeHash,
    p_state: localState,
    p_expected_version: expectedVersion ?? null,
  });

  if (error) {
    throw new Error(`Supabase保存エラー: ${error.message}`);
  }
  const res = data as RpcResponse;

  if (!res?.ok && res?.error === 'VERSION_CONFLICT' && res.state) {
    // Merge concurrent remote changes with local state and retry once
    const merged = mergeHouseholdStates(localState, normalizeSyncedState(res.state));
    const retry = await client.rpc('sync_push_household', {
      p_sync_code: cleanCode,
      p_passcode_hash: passcodeHash,
      p_state: merged,
      p_expected_version: res.version ?? null,
    });
    if (retry.error) {
      throw new Error(`Supabase再同期エラー: ${retry.error.message}`);
    }
    const retryRes = retry.data as RpcResponse;
    if (!retryRes?.ok || !retryRes.state) {
      throw new Error(mapSyncError(retryRes?.error));
    }
    return { state: normalizeSyncedState(retryRes.state), version: Number(retryRes.version ?? 1) };
  }

  if (!res?.ok || !res.state) {
    throw new Error(mapSyncError(res?.error));
  }
  return { state: normalizeSyncedState(res.state), version: Number(res.version ?? 1) };
}

export interface RealtimeSubscription {
  broadcastUpdate: (version: number) => Promise<void>;
  unsubscribe: () => void;
}

export async function subscribeHouseholdRealtime(
  config: SyncConfig,
  senderId: string,
  onRemoteUpdate: (version?: number) => void,
): Promise<RealtimeSubscription> {
  const client = getClient(config.supabaseUrl, config.supabaseAnonKey);
  const cleanCode = config.syncCode.toUpperCase().trim();
  const channelHash = await sha256Hex(`room:${cleanCode}:${config.passcode}`);
  const channel: RealtimeChannel = client.channel(`futari-${channelHash.slice(0, 24)}`, {
    config: { broadcast: { self: false } },
  });

  channel.on('broadcast', { event: 'state_updated' }, (payload) => {
    const body = payload.payload as { senderId?: string; version?: number } | undefined;
    if (body?.senderId === senderId) return;
    onRemoteUpdate(body?.version);
  });

  channel.subscribe();

  return {
    broadcastUpdate: async (version: number) => {
      try {
        await channel.send({
          type: 'broadcast',
          event: 'state_updated',
          payload: { senderId, version, at: new Date().toISOString() },
        });
      } catch {
        // Ignore transient broadcast failures
      }
    },
    unsubscribe: () => {
      void client.removeChannel(channel);
    },
  };
}
