import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { useSubscription } from './useSubscription';
import { saveCheckoutAttempt } from '@/lib/checkoutRecovery';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke } } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
const account = (id: string) => ({ id } as User);
const expired = { subscribed: false, trial_active: false, trial_days_left: 0, subscription_end: null, data_retention_days_left: 15 };

beforeEach(() => { invoke.mockReset(); localStorage.clear(); });
afterEach(cleanup);

describe('subscription access and checkout recovery', () => {
  it('blocks access and suppresses recovery on a failed check; retry uses verified data', async () => {
    saveCheckoutAttempt('a', 'monthly');
    invoke.mockResolvedValueOnce({ data: null, error: new Error('offline') });
    const { result } = renderHook(() => useSubscription(account('a')));
    expect(result.current.hasAccess).toBe(false);
    await waitFor(() => expect(result.current.verificationError).toBe(true));
    expect(result.current.recoveryOffer).toBe(false);
    invoke.mockResolvedValueOnce({ data: expired, error: null });
    await act(async () => { await result.current.checkSubscription(); });
    expect(result.current.verificationError).toBe(false);
    expect(result.current.hasAccess).toBe(false);
    expect(result.current.recoveryOffer).toBe(true);
  });
  it('rejects a malformed successful response', async () => {
    invoke.mockResolvedValue({ data: { subscribed: 'true' }, error: null });
    const { result } = renderHook(() => useSubscription(account('a')));
    await waitFor(() => expect(result.current.verificationError).toBe(true));
    expect(result.current.hasAccess).toBe(false);
  });
  it('does not use an old account response or entitlement after changing accounts', async () => {
    let resolveA!: (response: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => { resolveA = resolve; }));
    invoke.mockResolvedValueOnce({ data: expired, error: null });
    const { result, rerender } = renderHook(({ user }) => useSubscription(user), { initialProps: { user: account('a') } });
    rerender({ user: account('b') });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.hasAccess).toBe(false);
    await act(async () => { resolveA({ data: { ...expired, subscribed: true }, error: null }); });
    expect(result.current.accountId).toBe('b');
    expect(result.current.hasAccess).toBe(false);
  });
});
