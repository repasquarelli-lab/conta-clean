import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { AppState, loadState, saveState, makeDemoData, ensureMonthFixedBills, todayISO } from '@/lib/store';
import { useAuth } from '@/hooks/useAuth';
import { useCloudSync } from '@/hooks/useCloudSync';
import { ensureMfa } from '@/lib/trustedDevices';
import { useNotifications } from '@/hooks/useNotifications';
import { toast } from 'sonner';

type Screen = 'landing' | 'auth' | 'app';
type View = 'dashboard' | 'lancamentos' | 'fixas' | 'cartoes' | 'metas' | 'agenda' | 'resumo' | 'config' | 'admin';

interface ViewingAs {
  ownerId: string;
  ownerName: string;
}

interface AppContextType {
  state: AppState;
  setState: (s: AppState) => void;
  screen: Screen;
  setScreen: (s: Screen) => void;
  currentView: View;
  setCurrentView: (v: View) => void;
  currentMonth: string;
  setCurrentMonth: (m: string) => void;
  updateState: (updater: (prev: AppState) => AppState) => void;
  reloadDemo: () => void;
  onAuthSuccess: ReturnType<typeof useAuth>;
  isAuthenticated: boolean;
  logout: () => void;
  viewingAs: ViewingAs | null;
  setViewingAs: (v: ViewingAs | null) => void;
  isReadOnly: boolean;
  reloadFromCloud: () => Promise<void>;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const { loadFromCloud, saveToCloud } = useCloudSync(auth.user?.id);
  const [viewingAs, setViewingAsState] = useState<ViewingAs | null>(null);
  const viewingAsCloud = useCloudSync(viewingAs?.ownerId);
  const [state, setStateRaw] = useState<AppState>(() => {
    const s = loadState();
    return ensureMonthFixedBills(s, todayISO().slice(0, 7));
  });
  const [screen, setScreen] = useState<Screen>('landing');
  const [currentView, setCurrentView] = useState<View>('dashboard');
  const [currentMonth, setCurrentMonth] = useState(todayISO().slice(0, 7));
  const cloudLoadedRef = useRef(false);
  const ownDataRef = useRef<AppState | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True while the account's data is locked behind two-step verification: nothing was
  // loaded, so nothing may be saved over it.
  const mfaPendingRef = useRef(false);

  const loadOwn = useCallback(async (): Promise<AppState | null> => {
    const uid = auth.user?.id;
    if (!uid) return null;
    if (!(await ensureMfa(uid))) { mfaPendingRef.current = true; return null; }
    const cloudState = await loadFromCloud();
    if (!cloudState) return null;
    mfaPendingRef.current = false;
    const s = ensureMonthFixedBills(cloudState, todayISO().slice(0, 7));
    setStateRaw(s);
    saveState(s);
    ownDataRef.current = s;
    return s;
  }, [auth.user?.id, loadFromCloud]);

  const reloadFromCloud = useCallback(async () => { await loadOwn(); }, [loadOwn]);

  // When auth state changes, load data from cloud or go to landing
  useEffect(() => {
    if (auth.loading) return;
    if (auth.user) {
      if (!cloudLoadedRef.current) {
        cloudLoadedRef.current = true;
        loadOwn().then(() => setScreen('app'));
      } else {
        setScreen('app');
      }
    } else {
      cloudLoadedRef.current = false;
      mfaPendingRef.current = false;
      ownDataRef.current = null;
      setViewingAsState(null);
    }
  }, [auth.user, auth.loading, loadOwn]);

  const setViewingAs = useCallback((v: ViewingAs | null) => {
    if (v) {
      if (!ownDataRef.current) ownDataRef.current = state;
      setViewingAsState(v);
      viewingAsCloud.loadFromCloud().then(s => {
        if (s) setStateRaw(ensureMonthFixedBills(s, todayISO().slice(0, 7)));
        else toast.error('Não foi possível carregar os dados compartilhados.');
      });
    } else {
      setViewingAsState(null);
      if (ownDataRef.current) setStateRaw(ownDataRef.current);
      else loadFromCloud().then(s => { if (s) setStateRaw(s); });
    }
  }, [state, viewingAsCloud, loadFromCloud]);


  const isReadOnly = !!viewingAs;

  const setState = useCallback((s: AppState) => {
    if (isReadOnly) {
      toast.info('Modo somente leitura. Saia para editar.');
      return;
    }
    setStateRaw(s);
    saveState(s);
    ownDataRef.current = s;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (auth.user) {
      saveTimerRef.current = setTimeout(() => { if (!mfaPendingRef.current) saveToCloud(s); }, 1500);
    }
  }, [auth.user, saveToCloud, isReadOnly]);

  const updateState = useCallback((updater: (prev: AppState) => AppState) => {
    if (isReadOnly) {
      toast.info('Modo somente leitura. Saia para editar.');
      return;
    }
    setStateRaw(prev => {
      const next = updater(prev);
      saveState(next);
      ownDataRef.current = next;
      if (auth.user) {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => { if (!mfaPendingRef.current) saveToCloud(next); }, 1500);
      }
      return next;
    });
  }, [auth.user, saveToCloud, isReadOnly]);

  const reloadDemo = useCallback(() => {
    const demo = makeDemoData();
    setState(demo);
    setCurrentMonth(todayISO().slice(0, 7));
  }, [setState]);

  const logout = useCallback(async () => {
    await auth.signOut();
    cloudLoadedRef.current = false;
    setScreen('landing');
    setCurrentView('dashboard');
  }, [auth]);

  // Push notifications for due/overdue bills
  useNotifications(state, !!auth.user);

  return (
    <AppContext.Provider value={{
      state, setState, screen, setScreen,
      currentView, setCurrentView, currentMonth, setCurrentMonth,
      updateState, reloadDemo,
      onAuthSuccess: auth,
      isAuthenticated: !!auth.user,
      logout,
      viewingAs, setViewingAs, isReadOnly, reloadFromCloud,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}

export type { Screen, View };
