// Trusted device tokens for 2FA "remember this device".
// Stored locally per user_id. Default duration: 30 days.
import { supabase } from '@/integrations/supabase/client';

const KEY = 'cc_trusted_devices_v2';
const DEFAULT_DAYS = 30;

type Entry = { token: string; expiresAt: number };
type Store = Record<string, Entry>;

function read(): Store {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Store; } catch { return {}; }
}
function write(s: Store) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
function rand(): string {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a).map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * True when this session satisfies two-step verification: already verified, no 2FA on the
 * account, or this device was remembered (confirmed by the server, which then unlocks the data).
 */
export async function ensureMfa(userId: string): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) return true; // server still enforces; don't lock people out when offline
  if (!(data?.nextLevel === 'aal2' && data?.currentLevel !== 'aal2')) return true;
  const s = read();
  const e = s[userId];
  if (!e) return false;
  if (Date.now() > e.expiresAt) { delete s[userId]; write(s); return false; }
  const { data: ok } = await supabase.rpc('mfa_use_trusted_device', { _token: e.token });
  if (ok !== true) { delete s[userId]; write(s); return false; }
  return true;
}

/** Registers this device on the server (needs a session that just passed 2FA). */
export async function trustDevice(userId: string, days = DEFAULT_DAYS) {
  if (!userId) return;
  const token = rand();
  const { error } = await supabase.rpc('mfa_trust_device', { _token: token });
  if (error) return;
  const s = read();
  s[userId] = { token, expiresAt: Date.now() + days * 24 * 60 * 60 * 1000 };
  write(s);
}

/** Forgets this device; with `all`, forgets every remembered device of the account. */
export async function untrustDevice(userId: string, all = false) {
  const s = read();
  const token = s[userId]?.token;
  delete s[userId];
  write(s);
  if (all) await supabase.rpc('mfa_untrust_device', {});
  else if (token) await supabase.rpc('mfa_untrust_device', { _token: token });
}

export function trustExpiresAt(userId: string): number | null {
  const s = read();
  return s[userId]?.expiresAt ?? null;
}
