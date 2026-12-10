import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Landing from './Landing';
import Auth from './Auth';
import { PLAN_PRICES, TRIAL_DAYS } from '@/lib/subscriptionPresentation';

vi.mock('./AppLogo', () => ({ default: () => <span>Conta Clara Lite</span> }));
vi.mock('@/contexts/AppContext', () => ({
  useApp: () => ({ setScreen: vi.fn(), onAuthSuccess: {} }),
}));

// JSDOM has no IntersectionObserver. These tests assert the DOM and CTA
// callbacks, not animation or viewport rendering (which require a browser).
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('public subscription presentation', () => {
  it('shows existing trial, both billing cycles and the public demo before registration', () => {
    render(<Landing onLogin={vi.fn()} onStartTrial={vi.fn()} />);
    expect(TRIAL_DAYS).toBe(3);
    expect(PLAN_PRICES).toEqual({ monthly: 'R$ 14,90', annual: 'R$ 159,90' });
    expect(screen.getByRole('heading', { name: 'Como funciona' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Experimente por 3 dias/ })).toBeInTheDocument();
    expect(screen.getByText(/3 dias de teste a partir da criação da conta, sem cartão no cadastro/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mensal' }).parentElement).toHaveTextContent('R$ 14,90');
    expect(screen.getByRole('heading', { name: 'Anual' }).parentElement).toHaveTextContent('R$ 159,90');
    expect(screen.getByRole('link', { name: 'Ver demonstração' })).toHaveAttribute('href', '/resumo-demo');
    expect(screen.getByRole('link', { name: 'Ver condições e planos' })).toHaveAttribute('href', '#planos');
    expect(screen.getByText(/Sem contratação, não há cobrança/)).toBeInTheDocument();
    expect(screen.queryByText('Usado por centenas de famílias')).not.toBeInTheDocument();
    expect(screen.queryByText('+R$ 340')).not.toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
  });

  it('routes the trial CTA and login via separate callbacks', () => {
    const onLogin = vi.fn();
    const onStartTrial = vi.fn();
    render(<Landing onLogin={onLogin} onStartTrial={onStartTrial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(onStartTrial).not.toHaveBeenCalled();
    for (const cta of screen.getAllByRole('button', { name: /Experimentar por 3 dias/ })) {
      fireEvent.click(cta);
    }
    expect(onStartTrial).toHaveBeenCalledTimes(2);
    expect(onLogin).toHaveBeenCalledTimes(1);
  });

  it('starts Auth directly on registration for trial intent, and login for returning users', () => {
    const { unmount } = render(<Auth initialMode="signup" />);
    expect(screen.getByRole('heading', { name: 'Criar conta' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Ex.: Norma')).toBeInTheDocument();
    expect(screen.getByText(/Teste por 3 dias/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    unmount();
    render(<Auth initialMode="login" />);
    expect(screen.getByRole('heading', { name: 'Entrar na sua conta' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Ex.: Norma')).not.toBeInTheDocument();
  });
});
