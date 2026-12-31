/**
 * EuroMed Evidence: a Telegraph miner for EU/UK clinical evidence, read live from the registers.
 *
 *   GET|POST /trials?question=...            RESEARCH_QUERY_GENERAL   (EU CTIS + ISRCTN)
 *   GET|POST /label?content=...&fields=...   CONTENT_EXTRACTION_GENERAL (EMA EPAR/SmPC + FDA label + RxNorm)
 *   GET|POST /authorisation?claim=...        FACT_CHECK_GENERAL       (EMA register)
 *   GET      /health
 *   GET      /ping                            plain "ok", for uptime pingers
 *
 * Errors are real HTTP statuses with `error` and `message`: 400 bad input, 404 not found in any
 * register, 502 a register could not be read. A register that could not be read is never
 * reported as "no trials" or "not authorised".
 */
import { surviveNetworkFault } from './http.js';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { InputError, UpstreamError } from './http.js';
import { factCheck } from './intents/factcheck.js';
import { extractLabel, NotFound } from './intents/label.js';
import { researchTrials } from './intents/trials.js';
import { emaTable } from './sources/ema.js';
import { checkSecond } from './sources/llm.js';
import { misconceptions } from './sources/wikipedia.js';

surviveNetworkFault();

const ROUTES = {
  '/trials': researchTrials,
  '/label': extractLabel,
  '/authorisation': factCheck,
};

const MAX_BODY = 16 * 1024;

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(json) });
  res.end(json);
}

async function readInput(req, url) {
  const input = Object.fromEntries(url.searchParams);
  if (req.method !== 'POST') return input;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY) throw new InputError('request body is larger than 16 KB');
  }
  if (!raw.trim()) return input;
  try {
    const body = JSON.parse(raw);
    // accept both a flat body and the {params: {...}} / {input: {...}} envelopes some callers use
    const flat = body?.params ?? body?.input ?? body;
    return { ...input, ...(typeof flat === 'object' && flat ? flat : {}) };
  } catch {
    throw new InputError('request body is not JSON');
  }
}

function fail(res, err) {
  const message = err?.message ?? String(err);
  if (err instanceof InputError) return send(res, 400, { answer: `Not answered: ${message}.`, error: 'INVALID_INPUT', message });
  if (err instanceof NotFound) return send(res, 404, { answer: `Not found: ${message}.`, error: 'NOT_FOUND', message });
  if (err instanceof UpstreamError || err?.upstream) return send(res, 502, { answer: `Not answered: ${message}. This is not a finding about the question.`, error: 'UPSTREAM_UNAVAILABLE', message });
  console.error(err);
  return send(res, 500, { answer: 'Not answered: internal error.', error: 'INTERNAL', message });
}

export function buildServer() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const t0 = Date.now();
    try {
      if (url.pathname === '/ping') {
        // for uptime pingers that keep a free instance awake and reject larger bodies (cron-job.org)
        res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'content-length': 2 });
        return res.end('ok');
      }
      if (url.pathname === '/health' || url.pathname === '/') {
        return send(res, 200, {
          ok: true,
          name: 'EuroMed Evidence',
          intents: { '/trials': 'RESEARCH_QUERY_GENERAL', '/label': 'CONTENT_EXTRACTION_GENERAL', '/authorisation': 'FACT_CHECK_GENERAL' },
          sources: ['EU CTIS (euclinicaltrials.eu)', 'ISRCTN (isrctn.com)', 'EMA medicines register and EPAR product information', 'openFDA drug labels (DailyMed SPL)', 'NLM RxNorm'],
        });
      }
      if (url.pathname === '/miner.yaml') {
        // the exact bytes registered on chain (their SHA-256 is the registration hash)
        const bytes = await readFile(new URL('../telegraph/miner.yaml', import.meta.url));
        res.writeHead(200, { 'content-type': 'application/yaml; charset=utf-8', 'content-length': bytes.length });
        return res.end(bytes);
      }
      const handler = ROUTES[url.pathname];
      if (!handler) return send(res, 404, { error: 'NO_ROUTE', message: `no endpoint ${url.pathname}` });
      if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'METHOD', message: 'use GET or POST' });
      const out = await handler(await readInput(req, url));
      send(res, 200, out);
    } catch (err) {
      fail(res, err);
    } finally {
      console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('server.js')) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '0.0.0.0';
  buildServer().listen(port, host, () => console.log(`EuroMed Evidence listening on http://${host}:${port}`));
  checkSecond().then((x) => console.log(x));
  // warm the EMA register so the first ask does not pay for the 7 MB download
  emaTable().catch((err) => console.error('EMA register warm-up failed:', err.message));
  misconceptions().catch((err) => console.error('Wikipedia misconception lists warm-up failed:', err.message));
}
