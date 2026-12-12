import { useCallback, useEffect, useState } from 'react';
import type { AuditRunResponse } from './audit/core/types';
import AuditView from './components/AuditView';
import BenchmarksView from './components/BenchmarksView';
import GraphView from './components/GraphView';
import RulesView from './components/RulesView';

type Tab = 'audit' | 'graph' | 'rules' | 'benchmarks';

export default function App() {
  const [tab, setTab] = useState<Tab>('audit');
  const [dataset, setDataset] = useState<'demo' | 'dev' | 'heldout'>('demo');
  const [adapter, setAdapter] = useState<'files' | 'api'>('files');
  const [extractorMode, setExtractorMode] = useState<'replay' | 'live'>('replay');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('SYN-E-0001');
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [geminiModel, setGeminiModel] = useState('gemini-3.5-flash');

  const [data, setData] = useState<AuditRunResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg: { liveAvailable?: boolean; model?: string } | null) => {
        if (!cfg) return;
        setLiveAvailable(Boolean(cfg.liveAvailable));
        if (cfg.model) setGeminiModel(cfg.model);
      })
      .catch(() => {
        /* ignore config fetch errors; defaults to rule-based offline */
      });
  }, []);

  const runAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/audit?dataset=${dataset}&adapter=${adapter}&mode=${extractorMode}`
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Audit request failed');
      }
      setData(json as AuditRunResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run audit');
    } finally {
      setLoading(false);
    }
  }, [dataset, adapter, extractorMode]);

  useEffect(() => {
    runAudit();
  }, [runAudit]);

  function handleInspectGraph(episodeId: string) {
    setSelectedEpisodeId(episodeId);
    setTab('graph');
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#audit"
            onClick={(e) => {
              e.preventDefault();
              setTab('audit');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            WardGraph
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            {(
              [
                ['audit', 'Audit'],
                ['graph', 'Graph'],
                ['rules', 'Rules'],
                ['benchmarks', 'Benchmarks'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  tab === key
                    ? 'text-slate-900 underline underline-offset-8 decoration-teal-700 decoration-2'
                    : 'hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={runAudit}
            disabled={loading}
            className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? 'Running...' : 'Run Audit'}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">
        {tab === 'audit' && (
          <AuditView
            data={data}
            loading={loading}
            error={error}
            dataset={dataset}
            adapter={adapter}
            extractorMode={extractorMode}
            liveAvailable={liveAvailable}
            geminiModel={geminiModel}
            onDatasetChange={setDataset}
            onAdapterChange={setAdapter}
            onExtractorModeChange={setExtractorMode}
            onInspectGraph={handleInspectGraph}
          />
        )}

        {tab === 'graph' && (
          <GraphView
            data={data}
            dataset={dataset}
            adapter={adapter}
            selectedEpisodeId={selectedEpisodeId}
            onSelectEpisodeId={setSelectedEpisodeId}
          />
        )}

        {tab === 'rules' && <RulesView data={data} onRefreshAudit={runAudit} />}

        {tab === 'benchmarks' && <BenchmarksView />}
      </main>
    </div>
  );
}
