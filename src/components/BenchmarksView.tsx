import { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import type {
  CheckResult,
  EvalCohortReport,
  ScaleBenchmarkReport,
} from '../audit/eval/evaluator';

export default function BenchmarksView() {
  const [suiteLoading, setSuiteLoading] = useState(false);
  const [suiteData, setSuiteData] = useState<{
    checks: CheckResult[];
    dev: EvalCohortReport;
    heldout: EvalCohortReport;
  } | null>(null);

  const [scaleLoading, setScaleLoading] = useState(false);
  const [scaleData, setScaleData] = useState<ScaleBenchmarkReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRunSuite() {
    setSuiteLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/benchmarks/suite');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Benchmark suite failed');
      setSuiteData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setSuiteLoading(false);
    }
  }

  async function handleRunScale() {
    setScaleLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/benchmarks/scale', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Scale benchmark failed');
      setScaleData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setScaleLoading(false);
    }
  }

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Verification & Benchmarks
          </h1>
          <p className="text-sm text-slate-600">
            Equivalence, boundary, privacy, held-out evaluation, and 5,000-episode scale metrics.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleRunSuite}
            disabled={suiteLoading}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {suiteLoading ? 'Running Suite...' : 'Run Verification Suite'}
          </button>

          <button
            type="button"
            onClick={handleRunScale}
            disabled={scaleLoading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {scaleLoading ? 'Benchmarking...' : 'Run 5,000-Episode Scale'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {!suiteData && !scaleData && (
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-500">
          Run the verification suite or the 5,000-episode scale benchmark to inspect live metrics.
        </div>
      )}

      {suiteData && (
        <div className="space-y-8">
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700">
              Automated Invariant & Equivalence Checks
            </div>
            <ul className="divide-y divide-slate-100">
              {suiteData.checks.map((c) => (
                <li key={c.name} className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
                  <div className="flex items-start gap-2.5">
                    {c.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                    )}
                    <div>
                      <div className="font-medium text-slate-900">{c.name}</div>
                      <div className="text-xs text-slate-600">{c.details}</div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap ${
                      c.passed ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {c.passed ? 'Pass' : 'Fail'}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {[suiteData.dev, suiteData.heldout].map((cohort) => (
              <section
                key={cohort.dataset}
                className="rounded-lg border border-slate-200 bg-white overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {cohort.dataset === 'dev' ? 'Dev Cohort (200 Episodes)' : 'Held-out cohort (120 episodes, same generator)'}
                  </h2>
                  <span className="font-mono text-xs text-slate-600 tabular-nums">
                    P: {(cohort.overall_precision * 100).toFixed(1)}% · R: {(cohort.overall_recall * 100).toFixed(1)}%
                  </span>
                </div>

                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Finding Type</th>
                      <th className="px-3 py-2.5 text-right">TP</th>
                      <th className="px-3 py-2.5 text-right">FP</th>
                      <th className="px-3 py-2.5 text-right">FN</th>
                      <th className="px-4 py-2.5 text-right">F1 / Recall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {cohort.by_type.map((row) => (
                      <tr key={row.type}>
                        <td className="px-4 py-2 font-mono text-slate-800">{row.type}</td>
                        <td className="px-3 py-2 text-right text-slate-900">{row.tp}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{row.fp}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{row.fn}</td>
                        <td className="px-4 py-2 text-right text-slate-900">
                          {(row.recall * 100).toFixed(0)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
                  Clean twins evaluated: {cohort.clean_twins} · False alarms on clean twins:{' '}
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {cohort.false_alarms_on_clean}
                  </span>
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {scaleData && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700">
            5,000-Episode Scale Benchmark
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            <div className="px-5 py-4">
              <div className="text-xs text-slate-500">Episodes / Emails</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {scaleData.episodes.toLocaleString()} / {scaleData.emails.toLocaleString()}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-slate-500">Graph Size (Nodes / Edges)</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {scaleData.nodes.toLocaleString()} / {scaleData.edges.toLocaleString()}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-slate-500">Ingestion Time</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {scaleData.ingest_ms} ms
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-xs text-slate-500">Query Evaluation</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {scaleData.query_ms} ms
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
