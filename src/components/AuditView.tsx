import { useState } from 'react';
import { ArrowUpRight, Send } from 'lucide-react';
import type { AuditRunResponse, FindingRecord } from '../audit/core/types';

interface AuditViewProps {
  data: AuditRunResponse | null;
  loading: boolean;
  error: string | null;
  dataset: 'demo' | 'dev' | 'heldout';
  adapter: 'files' | 'api';
  extractorMode: 'replay' | 'live';
  onDatasetChange: (d: 'demo' | 'dev' | 'heldout') => void;
  onAdapterChange: (a: 'files' | 'api') => void;
  onExtractorModeChange: (m: 'replay' | 'live') => void;
  onInspectGraph: (episodeId: string) => void;
}

const AREAS = [
  'Admission',
  'Nursing',
  'Attending Physician',
  'Pharmacy',
  'Supply Chain',
  'Quality',
  'Health Authority',
];

export default function AuditView({
  data,
  loading,
  error,
  dataset,
  adapter,
  extractorMode,
  onDatasetChange,
  onAdapterChange,
  onExtractorModeChange,
  onInspectGraph,
}: AuditViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | 'high' | 'medium'>('all');
  const [selectedFinding, setSelectedFinding] = useState<FindingRecord | null>(null);

  // Custom email sandbox state
  const [fromArea, setFromArea] = useState('Nursing');
  const [toArea, setToArea] = useState('Pharmacy');
  const [customSubject, setCustomSubject] = useState('Allergy notice SYN-E-0001');
  const [customBody, setCustomBody] = useState(
    'Hi Pharmacy, patient Elena Perez (SYN-E-0001, bed 12) has a new allergy to Penicillin. Please flag her profile.'
  );
  const [customMode, setCustomMode] = useState<'live' | 'replay'>('live');
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [customResult, setCustomResult] = useState<{
    extraction: Record<string, unknown>;
    linking: Record<string, unknown>;
    episode_findings: FindingRecord[];
  } | null>(null);

  const findings = (data?.findings ?? []).filter((f) =>
    severityFilter === 'all' ? true : f.severity === severityFilter
  );

  async function handleCustomEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCustomLoading(true);
    setCustomError(null);
    try {
      const res = await fetch('/api/try-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset,
          fromArea,
          toArea,
          subject: customSubject,
          body: customBody,
          mode: customMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Email extraction failed');
      }
      setCustomResult(json);
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setCustomLoading(false);
    }
  }

  return (
    <div className="space-y-10">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Clinical Communication Audit
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          Cross-checks FHIR R4 clinical records against hospital email logs in Relate using declarative Cypher rules.
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-slate-200 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['demo', 'dev', 'heldout'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setSelectedFinding(null);
                  onDatasetChange(d);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  dataset === d
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d === 'demo' ? 'Demo (6)' : d === 'dev' ? 'Dev (200)' : 'Held-out (120)'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['files', 'api'] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => onAdapterChange(a)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  adapter === a
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {a === 'files' ? 'Local Files' : 'FHIR + Mail API'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['replay', 'live'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onExtractorModeChange(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  extractorMode === m
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'replay' ? 'Replay' : 'Live Gemini'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['all', 'high', 'medium'] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                severityFilter === sev
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {sev === 'all' ? 'All Severities' : sev === 'high' ? 'High' : 'Medium'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Summary metrics strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-lg border border-slate-200 bg-white">
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Episodes</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : data?.counts.episodes ?? 0}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Emails Processed</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : data?.counts.emails ?? 0}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Detected Findings</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : data?.counts.findings ?? 0}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Graph Hash</div>
          <div className="mt-1 font-mono text-sm font-medium text-slate-800 pt-1.5">
            {loading ? '—' : data?.graph_hash ?? '—'}
          </div>
        </div>
      </div>

      {/* Findings Table + Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <div className={`${selectedFinding ? 'lg:col-span-2' : 'lg:col-span-3'} overflow-hidden rounded-lg border border-slate-200 bg-white`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3">Episode</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Finding</th>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Running graph audit...
                    </td>
                  </tr>
                )}
                {!loading && findings.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No findings match the current selection.
                    </td>
                  </tr>
                )}
                {!loading &&
                  findings.map((f) => {
                    const isSelected = selectedFinding?.id === f.id;
                    return (
                      <tr
                        key={f.id}
                        onClick={() => setSelectedFinding(f)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-teal-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-4 py-3 font-mono text-xs text-slate-900 whitespace-nowrap tabular-nums">
                          {f.episode_id}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {f.patient_name}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {f.type}
                        </td>
                        <td
                          className={`px-4 py-3 text-xs font-medium whitespace-nowrap ${
                            f.severity === 'high' ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {f.severity === 'high' ? 'High' : 'Medium'}
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-md truncate">
                          {f.summary}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>

        {selectedFinding && (
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-base font-semibold text-slate-900">
                {selectedFinding.episode_id}
              </h2>
              <button
                type="button"
                onClick={() => onInspectGraph(selectedFinding.episode_id)}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap shrink-0"
              >
                Inspect Graph <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-sm text-slate-700">{selectedFinding.summary}</p>

            <dl className="space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Patient</dt>
                <dd className="text-slate-900 font-medium">{selectedFinding.patient_name}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Location</dt>
                <dd className="text-slate-900">
                  {selectedFinding.ward} · Bed {selectedFinding.bed}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Rule</dt>
                <dd className="font-mono text-slate-900">{selectedFinding.rule_id}</dd>
              </div>
              {selectedFinding.record_value && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Record Value</dt>
                  <dd className="font-mono text-slate-900">{selectedFinding.record_value}</dd>
                </div>
              )}
              {selectedFinding.email_value && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Email Value</dt>
                  <dd className="font-mono text-slate-900">{selectedFinding.email_value}</dd>
                </div>
              )}
              {selectedFinding.missing_area && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Expected Area</dt>
                  <dd className="text-slate-900">{selectedFinding.missing_area}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </div>

      {/* Custom Email Sandbox */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">Test Custom Email</h2>
          <p className="text-sm text-slate-600">
            Paste any clinical email text to extract structured facts and test how it resolves an open gap.
          </p>
        </div>

        <form onSubmit={handleCustomEmailSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block text-xs font-medium text-slate-700">
              From Area
              <select
                value={fromArea}
                onChange={(e) => setFromArea(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {AREAS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              To Area
              <select
                value={toArea}
                onChange={(e) => setToArea(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {AREAS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Extractor
              <select
                value={customMode}
                onChange={(e) => setCustomMode(e.target.value as 'live' | 'replay')}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="live">Live Gemini (gemini-4-hydrogen)</option>
                <option value="replay">Deterministic Replay</option>
              </select>
            </label>
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Subject
            <input
              type="text"
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Email Body
            <textarea
              rows={3}
              value={customBody}
              onChange={(e) => setCustomBody(e.target.value)}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </label>

          <button
            type="submit"
            disabled={customLoading}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {customLoading ? 'Extracting...' : 'Extract & Audit'}
          </button>
        </form>

        {customError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {customError}
          </div>
        )}

        {customResult && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">
                Extracted JSON & Linking Decision
              </h3>
              <pre className="rounded-md bg-slate-900 p-3 text-xs text-slate-100 overflow-x-auto max-h-60">
                {JSON.stringify(
                  {
                    linking: customResult.linking,
                    extraction: customResult.extraction,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">
                Remaining Episode Findings ({customResult.episode_findings.length})
              </h3>
              {customResult.episode_findings.length === 0 ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  All communication gaps for this episode are resolved.
                </div>
              ) : (
                <ul className="space-y-2">
                  {customResult.episode_findings.map((ef) => (
                    <li
                      key={ef.id}
                      className="rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-800"
                    >
                      <span className="font-mono font-medium">{ef.type}</span> · {ef.summary}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
