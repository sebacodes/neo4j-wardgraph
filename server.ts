import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import {
  loadRequiredFieldsConfig,
  loadRulesConfig,
  loadVocabConfig,
} from './src/audit/core/config_loader';
import { extractEmailReplay, GEMINI_MODEL } from './src/audit/core/extractor';
import { ingestInboundEmail } from './src/audit/core/ingest_email';
import { linkEmailToEpisode } from './src/audit/core/linker';
import { runAuditPipeline, testCustomEmail } from './src/audit/core/pipeline';
import type { AuditRule } from './src/audit/core/types';
import { FilesAdapter, getOrCreateDataset } from './src/audit/adapters/files_adapter';
import { parseInboundMail, type InboundMailPayload } from './src/audit/adapters/mail_inbound';
import { AuditGraph } from './src/audit/graph/engine';
import {
  evaluateCohortDataset,
  runEquivalenceCheck,
  runScaleBenchmark,
  runUnitAndInvariantChecks,
} from './src/audit/eval/evaluator';

dotenv.config();

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Runtime extra rules added dynamically via Rules tab (proves rules-as-data)
  const runtimeExtraRules: AuditRule[] = [];

  // --- Standard FHIR R4 & Mailbox API endpoints (used by ApiAdapter) ---
  app.get('/fhir/r4/Bundle', (req, res) => {
    try {
      const dataset = parseDatasetParam(req.query.dataset);
      const vocab = loadVocabConfig();
      const data = getOrCreateDataset(dataset, vocab);
      res.json({
        resourceType: 'Bundle',
        type: 'searchset',
        now_ms: data.now_ms,
        dataset_hash: data.dataset_hash,
        total: data.fhir_bundles.length,
        bundles: data.fhir_bundles,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/mail/imap/messages', (req, res) => {
    try {
      const dataset = parseDatasetParam(req.query.dataset);
      const vocab = loadVocabConfig();
      const data = getOrCreateDataset(dataset, vocab);
      res.json({
        mailbox: 'INBOX',
        total: data.emails.length,
        messages: data.emails,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  /**
   * Production inbound mail webhook endpoint (IMAP IDLE worker, Gmail Push,
   * or Microsoft Graph change notifications). Parses raw provider headers/body
   * via parseInboundMail() and runs the canonical 4-step ingestInboundEmail() path.
   */
  app.post('/mail/inbound', async (req, res) => {
    try {
      const payload = (req.body ?? {}) as InboundMailPayload & {
        dataset?: 'demo' | 'dev' | 'heldout';
        mode?: 'live' | 'replay';
      };
      const subject = (payload.Subject ?? payload.subject ?? '').trim();
      const body = (payload.body ?? payload.text ?? '').trim();
      if (!subject || !body) {
        res.status(400).json({ error: 'Subject and email body are required.' });
        return;
      }

      const dataset = parseDatasetParam(req.query.dataset ?? payload.dataset);
      const mode: 'live' | 'replay' =
        payload.mode === 'live' || req.query.mode === 'live' ? 'live' : 'replay';

      const vocab = loadVocabConfig();
      const rules = loadRulesConfig();
      const requiredFields = loadRequiredFieldsConfig();
      const ingested = await new FilesAdapter().loadDataset(dataset, vocab);

      const email = parseInboundMail(payload, ingested.now_ms);

      const graph = new AuditGraph();
      graph.loadConfigNodes(vocab, rules, requiredFields);
      graph.ingestClinicalRecords(ingested.records);
      graph.ingestEmails(
        ingested.emails.map((existing) => {
          const ext = extractEmailReplay(existing, vocab);
          const link = linkEmailToEpisode(existing, ext, ingested.records);
          return { email: existing, extraction: ext, linking: link };
        })
      );

      const result = await ingestInboundEmail({
        graph,
        email,
        records: ingested.records,
        vocab,
        mode,
        nowMs: ingested.now_ms,
      });

      const episodeFindings = result.linking.episode_id
        ? result.findings.filter((f) => f.episode_id === result.linking.episode_id)
        : [];

      res.status(200).json({
        email_id: email.id,
        extraction: result.extraction,
        linking: result.linking,
        episode_findings: episodeFindings,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  // --- Application API routes ---
  app.get('/api/config', (_req, res) => {
    res.json({
      liveAvailable: Boolean(process.env.GEMINI_API_KEY),
      model: GEMINI_MODEL,
    });
  });

  app.get('/api/audit', async (req, res) => {
    try {
      const dataset = parseDatasetParam(req.query.dataset);
      const adapter = req.query.adapter === 'api' ? 'api' : 'files';
      const extractorMode = req.query.mode === 'live' ? 'live' : 'replay';
      const apiBaseUrl = `http://127.0.0.1:${PORT}`;

      const { response } = await runAuditPipeline({
        dataset,
        adapter,
        extractorMode,
        extraRules: runtimeExtraRules,
        apiBaseUrl,
      });
      res.json(response);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/graph/:episodeId', async (req, res) => {
    try {
      const dataset = parseDatasetParam(req.query.dataset);
      const adapter = req.query.adapter === 'api' ? 'api' : 'files';
      const apiBaseUrl = `http://127.0.0.1:${PORT}`;
      const { graph } = await runAuditPipeline({
        dataset,
        adapter,
        extractorMode: 'replay',
        extraRules: runtimeExtraRules,
        apiBaseUrl,
      });
      const subgraph = graph.getEpisodeSubgraph(req.params.episodeId);
      res.json(subgraph);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.post('/api/rules', (req, res) => {
    try {
      const body = req.body as Partial<AuditRule>;
      if (!body.name || !body.fact_kind || !body.expect_email_kind || !body.area) {
        res.status(400).json({ error: 'Missing required rule fields.' });
        return;
      }
      const newRule: AuditRule = {
        id: `R-CUSTOM-${runtimeExtraRules.length + 1}`,
        name: body.name,
        finding_type: `CUSTOM_${runtimeExtraRules.length + 1}`,
        kind: 'EXPECT_COMMUNICATION',
        fact_kind: body.fact_kind,
        expect_email_kind: body.expect_email_kind,
        role: body.role === 'from' ? 'from' : 'to',
        area: body.area,
        within_hours: Number(body.within_hours ?? 24),
        severity: body.severity ?? 'medium',
        enabled: true,
      };
      runtimeExtraRules.push(newRule);
      res.status(201).json({ rule: newRule, total_custom: runtimeExtraRules.length });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.delete('/api/rules/custom', (_req, res) => {
    runtimeExtraRules.length = 0;
    res.json({ cleared: true });
  });

  app.post('/api/try-email', async (req, res) => {
    try {
      const { dataset, fromArea, toArea, subject, body, mode, sentHoursAgo } = req.body as {
        dataset?: 'demo' | 'dev' | 'heldout';
        fromArea?: string;
        toArea?: string;
        subject?: string;
        body?: string;
        mode?: 'live' | 'replay';
        sentHoursAgo?: number;
      };

      if (!subject?.trim() || !body?.trim()) {
        res.status(400).json({ error: 'Subject and email body are required.' });
        return;
      }

      const parsedHours =
        sentHoursAgo !== undefined && Number.isFinite(Number(sentHoursAgo))
          ? Number(sentHoursAgo)
          : 1;

      const result = await testCustomEmail({
        dataset: dataset ?? 'demo',
        fromArea: fromArea ?? 'Nursing',
        toArea: toArea ?? 'Pharmacy',
        subject: subject.trim(),
        body: body.trim(),
        mode: mode ?? 'replay',
        sentHoursAgo: parsedHours,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/benchmarks/suite', async (_req, res) => {
    try {
      const unitChecks = runUnitAndInvariantChecks();
      const equivalence = await runEquivalenceCheck(`http://127.0.0.1:${PORT}`);
      const devEval = await evaluateCohortDataset('dev');
      const heldoutEval = await evaluateCohortDataset('heldout');
      res.json({
        checks: [...unitChecks, equivalence],
        dev: devEval,
        heldout: heldoutEval,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.post('/api/benchmarks/scale', (_req, res) => {
    try {
      const report = runScaleBenchmark();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  // Vite middleware for dev, static dist/ for production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WardGraph server listening on http://localhost:${PORT}`);
  });
}

function parseDatasetParam(val: unknown): 'demo' | 'dev' | 'heldout' {
  if (val === 'dev') return 'dev';
  if (val === 'heldout') return 'heldout';
  return 'demo';
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unexpected server error';
}

startServer();
