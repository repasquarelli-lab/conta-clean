import { useEffect, useState } from 'react';
import { AppProvider, useApp } from '@/contexts/AppContext';
import Landing from '@/components/Landing';
import Auth from '@/components/Auth';
import AppShell from '@/components/AppShell';
import SubscriptionPaywall from '@/components/SubscriptionPaywall';
import TwoFactorChallenge from '@/components/TwoFactorChallenge';
import { useSubscription } from '@/hooks/useSubscription';
import { useReferral } from '@/hooks/useReferral';
import { useDataExport } from '@/hooks/useDataExport';
import { supabase } from '@/integrations/supabase/client';
import { assuranceDecision } from '@/lib/assuranceDecision';
import CheckoutRecoveryOffer from '@/components/CheckoutRecoveryOffer';

function ScreenRouter() {
  const { screen, setScreen, onAuthSuccess, logout } = useApp();
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const { hasAccess, loading: subLoading, verificationError, checkSubscription, openCheckout, openPortal, dataRetentionDaysLeft, recoveryOffer, dismissRecoveryOffer, checkoutLoading, trialActive } = useSubscription(onAuthSuccess.user);
  const { referralCode } = useReferral(onAuthSuccess.user);
  const { exportCSV, exportPDF, exporting } = useDataExport(onAuthSuccess.user?.id);

  const accountId = onAuthSuccess.user?.id ?? null;
  const sessionToken = onAuthSuccess.session?.access_token ?? null;
  const [mfaRetry, setMfaRetry] = useState(0);
  const [assurance, setAssurance] = useState<{
    accountId: string | null;
    sessionToken: string | null;
    state: 'checking' | 'required' | 'ok' | 'error';
  }>({ accountId: null, sessionToken: null, state: 'checking' });
  const mfaState = accountId && assurance.accountId === accountId && assurance.sessionToken === sessionToken
    ? assurance.state : 'checking';

  useEffect(() => {
    if (!accountId || !sessionToken) return;
    let cancelled = false;
    setAssurance({ accountId, sessionToken, state: 'checking' });
    (async () => {
      try {
        const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (cancelled) return;
        setAssurance({ accountId, sessionToken, state: error ? 'error' : assuranceDecision(data) });
      } catch {
        if (!cancelled) setAssurance({ accountId, sessionToken, state: 'error' });
      }
    })();
    return () => { cancelled = true; };
  }, [accountId, sessionToken, mfaRetry]);

  if (screen === 'landing') return (
    <Landing
      onLogin={() => { setAuthMode('login'); setScreen('auth'); }}
      onStartTrial={() => { setAuthMode('signup'); setScreen('auth'); }}
    />
  );
  if (screen === 'auth') return <Auth initialMode={authMode} />;

  if (mfaState === 'required') {
    return <TwoFactorChallenge key={accountId} onSuccess={() => setMfaRetry(value => value + 1)} onCancel={logout} />;
  }

  if (mfaState === 'error' || (mfaState === 'ok' && verificationError)) {
    return (
      <main className="min-h-screen grid place-items-center bg-background p-4">
        <section className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4" role="alert">
          <h1 className="text-xl font-bold">Não foi possível verificar seu acesso</h1>
          <p className="text-sm text-muted-foreground">Tente novamente. Nenhuma nova assinatura é necessária enquanto a verificação estiver indisponível.</p>
          <button type="button" className="brand-gradient rounded-xl px-4 py-3 font-bold text-primary-foreground w-full"
            onClick={() => {
              if (mfaState === 'error') setMfaRetry(value => value + 1);
              else void checkSubscription();
            }}>Tentar novamente</button>
          {mfaState === 'ok' && verificationError && (
            <button type="button" className="text-sm underline w-full" onClick={() => void openPortal()}>Gerenciar assinatura no Stripe</button>
          )}
          <button type="button" className="text-sm underline w-full" onClick={logout}>Sair</button>
        </section>
      </main>
    );
  }

  // User is authenticated — check subscription/trial
  if (subLoading || mfaState === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Verificando assinatura...</div>
      </div>
    );
  }

  return (
    <>
      <CheckoutRecoveryOffer open={recoveryOffer} busy={checkoutLoading} trialActive={trialActive} onDismiss={dismissRecoveryOffer} onCheckout={openCheckout} />
      {!hasAccess ? (
      <SubscriptionPaywall
        onCheckout={openCheckout}
        loading={checkoutLoading}
        onPortal={openPortal}
        onBack={logout}
        referralCode={referralCode || undefined}
        dataRetentionDaysLeft={dataRetentionDaysLeft}
        onExportCSV={exportCSV}
        onExportPDF={exportPDF}
        exporting={exporting}
      />
      ) : <AppShell />}
    </>
  );
}

const Index = () => (
  <AppProvider>
    <ScreenRouter />
  </AppProvider>
);

export default Index;
