// Free, read-only pre-registration checks for the miner YAML:
//   1. it parses; required fields and the documented closed key sets
//   2. every endpoint intent is a supported intent; intent_mapping names declared endpoints
//   3. each supported intent exists on the node, is active, and its response fields are mapped
//   4. the slug is free on the node
//   5. base_url is not the placeholder, and /health answers there (skip with --offline)
// No transaction and no registration.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const NODE = 'https://devnode.telegraphprotocol.com';
const TOP = new Set(['version', 'kind', 'id', 'slug', 'protocol', 'name', 'description', 'base_url', 'docs', 'auth', 'endpoints', 'semantics',
  'input_schema', 'output_schema', 'intent_mapping', 'polling', 'cache_ttl_sec', 'rate_limit_per_sec', 'circuit_threshold', 'circuit_cooldown_seconds',
  'limitations', 'errors', 'on_chain']);
const ENDPOINT = new Set(['path', 'external_path', 'method', 'description', 'intents', 'params', 'endpoint_base_url', 'content_type', 'multipart_fields', 'param_map']);

const file = process.argv[2] ?? 'telegraph/miner.yaml';
const offline = process.argv.includes('--offline');
const errors = [];
const warns = [];
const ok = (m) => console.log(`ok   ${m}`);
const fail = (m) => { errors.push(m); console.log(`FAIL ${m}`); };
const warn = (m) => { warns.push(m); console.log(`warn ${m}`); };

const y = parse(readFileSync(file, 'utf8'));
ok('YAML parses');
for (const k of ['version', 'kind', 'slug', 'name', 'base_url']) if (y[k] === undefined) fail(`${k} is required`);
for (const k of Object.keys(y)) if (!TOP.has(k)) fail(`top-level key ${k} is not allowed`);
if (String(y.version) !== '1') fail('version must be "1"');
if (y.kind !== 'miner') fail('kind must be miner');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(y.slug))) fail('slug must be kebab-case');
const supported = y.semantics?.supported_intents ?? [];
if (!supported.length) fail('semantics.supported_intents is empty');
for (const [i, e] of (y.endpoints ?? []).entries()) {
  for (const k of Object.keys(e)) if (!ENDPOINT.has(k)) fail(`endpoints.${i}: key ${k} is not allowed`);
  for (const k of ['path', 'external_path', 'method', 'description']) if (!e[k]) fail(`endpoints.${i}: ${k} is required`);
  for (const intent of e.intents ?? []) if (!supported.includes(intent)) fail(`endpoint ${e.path}: ${intent} not in supported_intents`);
}
for (const [intent, m] of Object.entries(y.intent_mapping ?? {})) {
  if (!supported.includes(intent)) fail(`intent_mapping ${intent} is not supported`);
  if (!(y.endpoints ?? []).some((e) => e.path === m.endpoint)) fail(`intent_mapping ${intent} names undeclared endpoint ${m.endpoint}`);
}
if (!errors.length) ok('structure, closed key sets, endpoints, intent_mapping');

for (const intent of supported) {
  const r = await (await fetch(`${NODE}/engine/v1/intents/${intent}`)).json();
  if (r.error || !r.intent_id) { fail(`${intent} is not an intent on the node`); continue; }
  if (r.lifecycle?.state !== 'active') warn(`${intent} is ${r.lifecycle?.state} on the node (${(r.lifecycle?.reasons ?? []).join('; ')})`);
  else ok(`${intent} is active on the node (${r.class}, ${r.miner_count} miners)`);
  const mapped = Object.keys(y.intent_mapping?.[intent]?.output ?? {});
  const missing = (r.response?.fields ?? []).map((f) => f.name).filter((n) => !mapped.includes(n));
  if (missing.length) fail(`${intent}: response fields not mapped: ${missing.join(', ')}`);
  const params = (r.request?.params ?? []).filter((p) => p.required).map((p) => p.name);
  const inMapped = Object.keys(y.intent_mapping?.[intent]?.input ?? {});
  const missIn = params.filter((p) => !inMapped.includes(p));
  if (missIn.length) fail(`${intent}: required request params not mapped: ${missIn.join(', ')}`);
}

const slug = await (await fetch(`${NODE}/engine/validator/v1/miners/${y.slug}`)).json().catch(() => ({}));
if (slug.error === 'miner not found') ok(`slug ${y.slug} is free`);
else warn(`slug ${y.slug} is already registered (owner ${slug.miner?.MinerAddress ?? slug.miner?.miner_address ?? 'unknown'}); fine only if it is yours`);

if (/YOUR-DEPLOYMENT|example\.com/.test(y.base_url)) warn('base_url is still the placeholder; set it to your deployment before registering');
else if (!offline) {
  try {
    const h = await (await fetch(`${y.base_url.replace(/\/$/, '')}/health`)).json();
    h.ok ? ok(`${y.base_url}/health answers`) : fail(`${y.base_url}/health did not say ok`);
  } catch (err) { fail(`${y.base_url}/health unreachable: ${err.message}`); }
}

console.log(errors.length ? `\n${errors.length} problem(s), ${warns.length} warning(s)` : `\nclean (${warns.length} warning(s))`);
process.exit(errors.length ? 1 : 0);
