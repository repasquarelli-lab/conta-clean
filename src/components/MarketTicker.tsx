import { useState, useEffect, useCallback } from 'react';
import { TrendingUp, TrendingDown, RefreshCw, DollarSign, Bitcoin, ChevronDown, ChevronUp, BarChart3 } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { supabase } from '@/integrations/supabase/client';

interface MarketItem {
  name: string;
  value: string;
  change: number;
  icon?: React.ReactNode;
  extra?: { high?: string; low?: string; open?: string };
}

type CurrencyQuote = { bid: string; pctChange: string; high: string; low: string };
type CurrencyQuotes = Partial<Record<'USDBRL' | 'EURBRL' | 'GBPBRL', CurrencyQuote>>;
type CryptoQuotes = { bitcoin?: { brl: number; brl_24h_change?: number } };
type IndexQuotes = Record<string, { price?: number; change?: number; high?: number; low?: number }>;

const REFRESH_INTERVAL = 60_000;

export default function MarketTicker() {
  const [data, setData] = useState<MarketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdate, setLastUpdate] = useState('');
  const [expanded, setExpanded] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [currRes, cryptoRes, indicesRes] = await Promise.all([
        fetch('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,GBP-BRL').catch(() => null),
        fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=brl&include_24hr_change=true').catch(() => null),
        supabase.functions.invoke('market-indices').catch(() => null),
      ]);

      let curr: CurrencyQuotes = {};
      let crypto: CryptoQuotes = {};
      let indices: IndexQuotes | null = null;
      try { if (currRes?.ok) curr = await currRes.json(); } catch { /* Independent market feeds may be unavailable. */ }
      try { if (cryptoRes?.ok) crypto = await cryptoRes.json(); } catch { /* Independent market feeds may be unavailable. */ }
      try { if (indicesRes?.data) indices = indicesRes.data; } catch { /* Independent market feeds may be unavailable. */ }

      const items: MarketItem[] = [];

      if (curr.USDBRL) {
        const c = curr.USDBRL;
        items.push({
          name: 'Dólar',
          value: `R$ ${Number(c.bid).toFixed(2)}`,
          change: Number(c.pctChange),
          icon: <DollarSign className="w-4 h-4" />,
          extra: { high: `R$ ${Number(c.high).toFixed(2)}`, low: `R$ ${Number(c.low).toFixed(2)}` },
        });
      }
      if (curr.EURBRL) {
        const c = curr.EURBRL;
        items.push({
          name: 'Euro',
          value: `R$ ${Number(c.bid).toFixed(2)}`,
          change: Number(c.pctChange),
          icon: <span className="text-sm font-bold">€</span>,
          extra: { high: `R$ ${Number(c.high).toFixed(2)}`, low: `R$ ${Number(c.low).toFixed(2)}` },
        });
      }
      if (curr.GBPBRL) {
        const c = curr.GBPBRL;
        items.push({
          name: 'Libra',
          value: `R$ ${Number(c.bid).toFixed(2)}`,
          change: Number(c.pctChange),
          icon: <span className="text-sm font-bold">£</span>,
          extra: { high: `R$ ${Number(c.high).toFixed(2)}`, low: `R$ ${Number(c.low).toFixed(2)}` },
        });
      }

      // Indices from edge function
      if (indices) {
        const indexMap: Record<string, string> = { '^BVSP': 'IBOVESPA', '^IXIC': 'NASDAQ' };
        for (const [symbol, label] of Object.entries(indexMap)) {
          const d = indices[symbol];
          if (d?.price) {
            items.push({
              name: label,
              value: Number(d.price).toLocaleString('pt-BR', { maximumFractionDigits: 0 }),
              change: Number((d.change ?? 0).toFixed(2)),
              icon: <BarChart3 className="w-4 h-4" />,
              extra: {
                high: d.high ? Number(d.high).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : undefined,
                low: d.low ? Number(d.low).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : undefined,
              },
            });
          }
        }
      }

      // Crypto
      if (crypto.bitcoin) {
        items.push({
          name: 'Bitcoin',
          value: `R$ ${Number(crypto.bitcoin.brl).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`,
          change: Number((crypto.bitcoin.brl_24h_change ?? 0).toFixed(2)),
          icon: <Bitcoin className="w-4 h-4" />,
        });
      }

      setData(items);
      setLastUpdate(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    } catch (err) {
      console.error('Market fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const id = setInterval(fetchData, REFRESH_INTERVAL);
    return () => clearInterval(id);
  }, [fetchData]);

  return (
    <div
      className="glass-panel p-3 cursor-pointer transition-all hover:border-primary/20"
      onClick={() => setExpanded(!expanded)}
    >
      {/* Compact header - always visible */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-primary shrink-0" />
          <span className="font-semibold text-sm">Mercado</span>
        </div>

        {/* Compact ticker strip */}
        <div className="flex items-center gap-3 overflow-x-auto scrollbar-hide flex-1 mx-3">
          {loading && data.length === 0
            ? <div className="h-4 w-40 bg-accent rounded animate-pulse" />
            : data.slice(0, expanded ? 0 : 7).map((item) => {
                const positive = item.change >= 0;
                return (
                  <div key={item.name} className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-muted-foreground font-medium">{item.name}</span>
                    <span className="text-xs font-bold">{item.value}</span>
                    <span className={`text-[10px] font-semibold ${positive ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {positive ? '+' : ''}{item.change}%
                    </span>
                  </div>
                );
              })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {lastUpdate && <span className="text-[10px] text-muted-foreground hidden sm:inline">{lastUpdate}</span>}
          <button
            onClick={(e) => { e.stopPropagation(); fetchData(); }}
            disabled={loading}
            className="p-1 rounded-lg hover:bg-accent transition-colors disabled:opacity-50"
            title="Atualizar"
          >
            <RefreshCw className={`w-3 h-3 text-muted-foreground ${loading ? 'animate-spin' : ''}`} />
          </button>
          {expanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </div>
      </div>

      {/* Expanded grid */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 mt-3 pt-3 border-t border-border">
              {data.map((item) => {
                const positive = item.change >= 0;
                return (
                  <div
                    key={item.name}
                    className="p-3 rounded-2xl bg-accent border border-border flex flex-col gap-1 transition-all hover:border-primary/30"
                  >
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      {item.icon}
                      <span className="text-xs font-medium">{item.name}</span>
                    </div>
                    <span className="text-sm font-bold">{item.value}</span>
                    <div className={`flex items-center gap-0.5 text-[11px] font-semibold ${positive ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                      {positive ? '+' : ''}{item.change}%
                    </div>
                    {item.extra && (
                      <div className="flex gap-2 mt-1 text-[10px] text-muted-foreground">
                        {item.extra.high && <span>Máx: <span className="font-semibold text-foreground">{item.extra.high}</span></span>}
                        {item.extra.low && <span>Mín: <span className="font-semibold text-foreground">{item.extra.low}</span></span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-muted-foreground text-center mt-2">
              Atualizado às {lastUpdate} · Dados com atraso de mercado
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
