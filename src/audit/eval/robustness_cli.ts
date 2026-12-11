import { runRobustnessCheck } from './robustness';

const r = runRobustnessCheck();
for (const row of r.rows) {
  console.log(`[${row.passed ? 'PASS' : 'MISS'}] ${row.name}: expected ${row.expect}, got [${row.got.join(', ') || 'nothing'}]`);
}
console.log(`\nReplay extractor on paraphrased emails: ${r.passed}/${r.total}`);
