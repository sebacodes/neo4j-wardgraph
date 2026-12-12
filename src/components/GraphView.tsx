import { useEffect, useState } from 'react';
import type { AuditRunResponse, GraphEdge, GraphNode } from '../audit/core/types';

interface GraphViewProps {
  data: AuditRunResponse | null;
  dataset: 'demo' | 'dev' | 'heldout';
  adapter: 'files' | 'api';
  selectedEpisodeId: string;
  onSelectEpisodeId: (id: string) => void;
}

const LAYER_ORDER: Record<string, number> = {
  Patient: 0,
  Episode: 1,
  Ficha: 1,
  Task: 2,
  Fact: 2,
  Medication: 3,
  Email: 3,
  Area: 4,
  Rule: 4,
  RequiredField: 4,
  Finding: 5,
};

const NODE_COLORS: Record<string, { fill: string; stroke: string; text: string }> = {
  Patient: { fill: '#f1f5f9', stroke: '#64748b', text: '#0f172a' },
  Episode: { fill: '#ecfeff', stroke: '#0e7490', text: '#164e63' },
  Ficha: { fill: '#f8fafc', stroke: '#94a3b8', text: '#334155' },
  Fact: { fill: '#eff6ff', stroke: '#2563eb', text: '#1e3a8a' },
  FactEmail: { fill: '#fffbeb', stroke: '#d97706', text: '#92400e' },
  Task: { fill: '#fefce8', stroke: '#ca8a04', text: '#713f12' },
  Medication: { fill: '#f5f3ff', stroke: '#7c3aed', text: '#4c1d95' },
  Email: { fill: '#f0fdf4', stroke: '#15803d', text: '#14532d' },
  Area: { fill: '#f8fafc', stroke: '#475569', text: '#1e293b' },
  Rule: { fill: '#fff7ed', stroke: '#c2410c', text: '#7c2d12' },
  RequiredField: { fill: '#fff7ed', stroke: '#c2410c', text: '#7c2d12' },
  Finding: { fill: '#fef2f2', stroke: '#dc2626', text: '#7f1d1d' },
};

export default function GraphView({
  data,
  dataset,
  adapter,
  selectedEpisodeId,
  onSelectEpisodeId,
}: GraphViewProps) {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [activeNode, setActiveNode] = useState<GraphNode | null>(null);
  const [loading, setLoading] = useState(false);

  const episodes = data?.episodes ?? [];
  const effectiveId = selectedEpisodeId || episodes[0]?.id || 'SYN-E-0001';

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!effectiveId) return;
      setLoading(true);
      try {
        const res = await fetch(
          `/api/graph/${encodeURIComponent(effectiveId)}?dataset=${dataset}&adapter=${adapter}`
        );
        if (!res.ok) return;
        const json = (await res.json()) as { nodes: GraphNode[]; edges: GraphEdge[] };
        if (!cancelled) {
          setNodes(json.nodes);
          setEdges(json.edges);
          setActiveNode(json.nodes.find((n) => n.label === 'Episode') ?? json.nodes[0] ?? null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [effectiveId, dataset, adapter]);

  // Compute deterministic layered coordinates
  const columns = new Map<number, GraphNode[]>();
  for (const n of nodes) {
    const col = LAYER_ORDER[n.label] ?? 2;
    const arr = columns.get(col) ?? [];
    arr.push(n);
    columns.set(col, arr);
  }

  const colCount = 6;
  const svgWidth = 1040;
  const maxRows = Math.max(1, ...Array.from(columns.values()).map((c) => c.length));
  const svgHeight = Math.max(420, maxRows * 78 + 60);

  const positions = new Map<string, { x: number; y: number }>();
  for (let c = 0; c < colCount; c++) {
    const colNodes = columns.get(c) ?? [];
    const x = 90 + c * ((svgWidth - 180) / (colCount - 1));
    const step = svgHeight / (colNodes.length + 1);
    colNodes.forEach((n, idx) => {
      positions.set(n.id, { x, y: step * (idx + 1) });
    });
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Episode Graph
          </h1>
          <p className="text-sm text-slate-600">
            Nodes and typed relationships materialized for the selected episode.
          </p>
        </div>

        <label className="block text-xs font-medium text-slate-700">
          Episode
          <select
            value={effectiveId}
            onChange={(e) => onSelectEpisodeId(e.target.value)}
            className="mt-1 block rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono"
          >
            {episodes.slice(0, 60).map((ep) => (
              <option key={ep.id} value={ep.id}>
                {ep.id} · {ep.patient_name} ({ep.finding_count} findings)
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="font-medium text-slate-700">Fact provenance:</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-3.5 rounded border border-blue-600 bg-blue-50" />
          In chart
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3.5 h-3.5 rounded border border-dashed border-amber-600 bg-amber-50" />
          Only in email
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        <div className="lg:col-span-3 rounded-lg border border-slate-200 bg-white overflow-x-auto">
          {loading ? (
            <div className="p-12 text-center text-sm text-slate-500">
              Loading episode subgraph...
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full h-auto min-w-[780px]"
            >
              <defs>
                <marker
                  id="arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const from = positions.get(edge.from);
                const to = positions.get(edge.to);
                if (!from || !to) return null;
                const midX = (from.x + to.x) / 2;
                const midY = (from.y + to.y) / 2;
                return (
                  <g key={edge.id}>
                    <line
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      stroke="#cbd5e1"
                      strokeWidth="1.5"
                      markerEnd="url(#arrow)"
                    />
                    <text
                      x={midX}
                      y={midY - 4}
                      textAnchor="middle"
                      fontSize="9"
                      fill="#64748b"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {edge.type}
                    </text>
                  </g>
                );
              })}

              {nodes.map((node) => {
                const pos = positions.get(node.id);
                if (!pos) return null;
                const isEmailFact = node.label === 'Fact' && node.props.source === 'email';
                const style = isEmailFact
                  ? NODE_COLORS.FactEmail
                  : NODE_COLORS[node.label] ?? NODE_COLORS.Ficha;
                const isSelected = activeNode?.id === node.id;
                const shortTitle = formatNodeCaption(node);
                const nodeLabelText =
                  node.label === 'Fact'
                    ? isEmailFact
                      ? 'Fact (email)'
                      : 'Fact (chart)'
                    : node.label;
                return (
                  <g
                    key={node.id}
                    onClick={() => setActiveNode(node)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={pos.x - 66}
                      y={pos.y - 22}
                      width={132}
                      height={44}
                      rx={8}
                      fill={style.fill}
                      stroke={isSelected ? '#0f172a' : style.stroke}
                      strokeWidth={isSelected ? 2 : 1.25}
                      strokeDasharray={isEmailFact ? '4 2' : undefined}
                    />
                    <text
                      x={pos.x}
                      y={pos.y - 4}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="600"
                      fill={style.text}
                    >
                      {nodeLabelText}
                    </text>
                    <text
                      x={pos.x}
                      y={pos.y + 11}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#334155"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {shortTitle}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            {activeNode ? activeNode.label : 'Node Inspector'}
          </h2>
          {activeNode ? (
            <pre className="rounded-md bg-slate-50 border border-slate-200 p-3 text-xs text-slate-800 overflow-x-auto max-h-96">
              {JSON.stringify(activeNode.props, null, 2)}
            </pre>
          ) : (
            <p className="text-xs text-slate-500">Click any node in the graph to inspect its properties.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function formatNodeCaption(node: GraphNode): string {
  const p = node.props;
  if (node.label === 'Patient') return String(p.name ?? node.id).slice(0, 18);
  if (node.label === 'Episode') return String(p.id ?? node.id).slice(0, 18);
  if (node.label === 'Fact') return `${String(p.kind ?? '')}`.slice(0, 18);
  if (node.label === 'Email') return String(p.kind ?? node.id).slice(0, 18);
  if (node.label === 'Area') return String(p.name ?? node.id).slice(0, 18);
  if (node.label === 'Rule') return String(p.id ?? node.id).slice(0, 18);
  if (node.label === 'Finding') return String(p.type ?? node.id).slice(0, 18);
  if (node.label === 'Medication') return String(p.name ?? node.id).slice(0, 18);
  return String(p.id ?? node.id).slice(0, 18);
}
