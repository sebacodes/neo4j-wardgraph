import { useState } from 'react';
import { Plus, RotateCcw } from 'lucide-react';
import type { AuditRunResponse, EmailKind, FactKind, Severity } from '../audit/core/types';

interface RulesViewProps {
  data: AuditRunResponse | null;
  onRefreshAudit: () => void;
}

const FACT_KINDS: FactKind[] = [
  'ALLERGY_NEW',
  'DOSE',
  'STOCK_OUT',
  'APPROVAL_REQUIRED',
  'DIAGNOSIS',
  'DISCHARGE_PLAN',
];

const EMAIL_KINDS: EmailKind[] = [
  'ALLERGY_NOTICE',
  'DOSE_UPDATE',
  'STOCK_REQUEST',
  'APPROVAL_GRANTED',
  'CLINICAL_NOTE',
];

const AREAS = [
  'Admission',
  'Nursing',
  'Attending Physician',
  'Pharmacy',
  'Supply Chain',
  'Quality',
  'Health Authority',
];

export default function RulesView({ data, onRefreshAudit }: RulesViewProps) {
  const [name, setName] = useState('Dose Update Confirmation to Quality');
  const [factKind, setFactKind] = useState<FactKind>('DOSE');
  const [emailKind, setEmailKind] = useState<EmailKind>('DOSE_UPDATE');
  const [role, setRole] = useState<'to' | 'from'>('to');
  const [area, setArea] = useState('Quality');
  const [withinHours, setWithinHours] = useState(12);
  const [severity, setSeverity] = useState<Severity>('medium');
  const [saving, setSaving] = useState(false);

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          fact_kind: factKind,
          expect_email_kind: emailKind,
          role,
          area,
          within_hours: withinHours,
          severity,
        }),
      });
      if (res.ok) {
        onRefreshAudit();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleClearCustom() {
    await fetch('/api/rules/custom', { method: 'DELETE' });
    onRefreshAudit();
  }

  const rules = data?.rules ?? [];
  const requiredFields = data?.required_fields ?? [];

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Rules as Data
          </h1>
          <p className="text-sm text-slate-600">
            YAML rules and required fields loaded directly into the graph without code changes.
          </p>
        </div>

        <button
          type="button"
          onClick={handleClearCustom}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset Custom Rules
        </button>
      </div>

      {/* Active Rules Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
            <tr>
              <th className="px-4 py-3">Rule ID</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Fact Kind</th>
              <th className="px-4 py-3">Expected Email</th>
              <th className="px-4 py-3">Area</th>
              <th className="px-4 py-3 text-right">Window (h)</th>
              <th className="px-4 py-3">Severity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rules.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-mono text-xs text-slate-900">{r.id}</td>
                <td className="px-4 py-3 text-slate-800">{r.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-700">{r.fact_kind}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-700">{r.expect_email_kind}</td>
                <td className="px-4 py-3 text-slate-700">
                  {r.role} {r.area}
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-900">
                  {r.within_hours}
                </td>
                <td className="px-4 py-3 text-xs font-medium text-slate-800">
                  {r.severity === 'high' ? 'High' : 'Medium'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Required Fields */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
            <tr>
              <th className="px-4 py-3">Required Field ID</th>
              <th className="px-4 py-3">Fact Kind</th>
              <th className="px-4 py-3">Applicable Stages</th>
              <th className="px-4 py-3">Severity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {requiredFields.map((rf) => (
              <tr key={rf.id}>
                <td className="px-4 py-3 font-mono text-xs text-slate-900">{rf.id}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-700">{rf.fact_kind}</td>
                <td className="px-4 py-3 text-xs text-slate-700">{rf.stages.join(', ')}</td>
                <td className="px-4 py-3 text-xs font-medium text-slate-800">
                  {rf.severity === 'high' ? 'High' : 'Medium'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add Live Rule Form */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Add Communication Rule Live</h2>
        <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
            Rule Name
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Severity
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as Severity)}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="high">High</option>
              <option value="medium">Medium</option>
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Fact Kind
            <select
              value={factKind}
              onChange={(e) => setFactKind(e.target.value as FactKind)}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {FACT_KINDS.map((fk) => (
                <option key={fk} value={fk}>{fk}</option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-700">
            Expected Email Kind
            <select
              value={emailKind}
              onChange={(e) => setEmailKind(e.target.value as EmailKind)}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {EMAIL_KINDS.map((ek) => (
                <option key={ek} value={ek}>{ek}</option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-3 gap-2">
            <label className="block text-xs font-medium text-slate-700">
              Role
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'to' | 'from')}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900"
              >
                <option value="to">to</option>
                <option value="from">from</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-700 col-span-2">
              Area
              <select
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900"
              >
                {AREAS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Window (hours)
            <input
              type="number"
              min={1}
              max={168}
              value={withinHours}
              onChange={(e) => setWithinHours(Number(e.target.value))}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 tabular-nums"
            />
          </label>

          <div className="sm:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Adding...' : 'Add Rule & Re-Evaluate'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
