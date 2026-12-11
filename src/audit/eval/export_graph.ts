import fs from 'fs';
import path from 'path';
import { Database } from '@relate/relate';
import { runAuditPipeline } from '../core/pipeline';

/**
 * Builds the demo audit graph into a persistent Relate store (single .rl file)
 * that judges can open and query: `npm run export:graph [path]`.
 */
async function main() {
  const out = process.argv[2] ?? 'data/wardgraph-demo.rl';
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.rmSync(out, { recursive: true, force: true });

  const { response, graph } = await runAuditPipeline({
    dataset: 'demo',
    adapter: 'files',
    extractorMode: 'replay',
    storePath: out,
  });
  graph.close();

  // Reopen from disk to prove the store persisted and is inspectable.
  const db = Database.open(out);
  const conn = db.connect();
  const count = (q: string) => Number(conn.query(q).single().c);
  const nodes = count('MATCH (n) RETURN count(n) AS c');
  const rels = count('MATCH ()-[r]->() RETURN count(r) AS c');
  const findings = count('MATCH (f:Finding) RETURN count(f) AS c');
  (conn as unknown as { close?: () => void }).close?.();
  db.close();

  console.log(`Persistent Relate store written to ${out}`);
  console.log(`Reopened from disk: ${nodes} nodes, ${rels} relationships, ${findings} Finding nodes`);
  console.log(`(pipeline reported ${response.counts.findings} findings, dataset ${response.dataset_hash})`);
  if (findings === 0) {
    console.error('No Finding nodes were persisted; check the pipeline.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
