import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User } from '@supabase/supabase-js';
import { toast } from 'sonner';
import { readCheckoutAttempt, saveCheckoutAttempt, clearCheckoutAttempt, shouldOfferRecovery } from '@/lib/checkoutRecovery';
import { emptySubscription, parseSubscription, subscriptionForAccount, type SubscriptionState } from '@/lib/subscriptionVerification';

export function useSubscription(user: User | null) {
  const [recoveryOffer, setRecoveryOffer] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const returned = useRef(true);
  const checking = useRef(0);
  const userId = user?.id ?? null;
  const [snapshot, setState] = useState<SubscriptionState>(() => emptySubscription(null, 'checking'));
  const state = subscriptionForAccount(snapshot, userId);

  const checkSubscription = useCallback(async () => {
    const request = ++checking.current;
    if (!userId) {
      setState(emptySubscription(null, 'checking'));
      setRecoveryOffer(false);
      return;
    }
    setState(prev => prev.accountId === userId && prev.status === 'verified'
      ? prev : emptySubscription(userId, 'checking'));
    try {
      const { data, error } = await supabase.functions.invoke('check-subscription');
      if (request !== checking.current) return;
      if (error) throw error;
      const verified = parseSubscription(data, userId);
      if (verified.subscribed) clearCheckoutAttempt(userId);
      setRecoveryOffer(shouldOfferRecovery(readCheckoutAttempt(userId), verified.subscribed, returned.current));
      setState(verified);
    } catch {
      if (request !== checking.current) return;
      setRecoveryOffer(false);
      setState(emptySubscription(userId, 'error'));
    }
  }, [userId]);

  useEffect(() => {
    returned.current = true;
    setRecoveryOffer(false);
    checkSubscription();
    const interval = setInterval(checkSubscription, 60000);

    // Re-check when tab regains focus (e.g. returning from Stripe checkout)
    const handleFocus = () => { returned.current = true; checkSubscription(); };
    const handleVisibility = () => { if (document.visibilityState === 'visible') handleFocus(); };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    // Handle ?subscription=success in URL
    const params = new URLSearchParams(window.location.search);
    if (params.get('subscription') === 'success') {
      // Remove query param and force re-check
      const url = new URL(window.location.href);
      url.searchParams.delete('subscription');
      window.history.replaceState({}, '', url.pathname);
      checkSubscription();
    }

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      checking.current++;
    };
  }, [checkSubscription]);

  const openCheckout = useCallback(async (plan: 'monthly' | 'annual' = 'monthly') => {
    if (!user || checkoutLoading) return;
    setCheckoutLoading(true);
    const checkoutWindow = window.open('about:blank', '_blank');
    if (checkoutWindow) checkoutWindow.opener = null;
    try {
      const { data, error } = await supabase.functions.invoke('create-checkout', {
        body: { plan },
      });
      if (error) throw error;
      if (!data?.url) throw new Error('Checkout URL missing');
      saveCheckoutAttempt(user.id, plan);
      returned.current = false;
      setRecoveryOffer(false);
      if (checkoutWindow) checkoutWindow.location.href = data.url;
      else window.location.assign(data.url);
    } catch (err) {
      checkoutWindow?.close();
      toast.error('Não foi possível abrir o pagamento. Tente novamente.');
      console.error('Error creating checkout:', err);
    } finally {
      setCheckoutLoading(false);
    }
  }, [user, checkoutLoading]);

  const dismissRecoveryOffer = useCallback(() => {
    if (user) clearCheckoutAttempt(user.id);
    setRecoveryOffer(false);
  }, [user]);

  const openPortal = useCallback(async () => {
    const portalWindow = window.open('about:blank', '_blank');
    if (portalWindow) portalWindow.opener = null;
    try {
      const { data, error } = await supabase.functions.invoke('customer-portal');
      if (error || typeof data?.url !== 'string') throw new Error('Portal unavailable');
      const url = new URL(data.url);
      if (url.protocol !== 'https:' || url.hostname !== 'billing.stripe.com') throw new Error('Unexpected portal URL');
      if (portalWindow) portalWindow.location.href = url.href;
      else window.location.assign(url.href);
    } catch {
      portalWindow?.close();
      toast.error('Não foi possível abrir o portal. Tente novamente.');
    }
  }, []);

  const verified = state.status === 'verified';
  const hasAccess = verified && (state.subscribed || state.trialActive);

  return { ...state, loading: state.status === 'checking', verificationError: state.status === 'error', hasAccess,
    checkSubscription, openCheckout, openPortal, recoveryOffer: verified && recoveryOffer, dismissRecoveryOffer, checkoutLoading };
}
