import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inspectOwnerBaseline, readAcceptedSelection } from './owner-attested-baseline.mjs';

// Synthetic UUIDs: no production records, network calls, or real approvals.
const version = '11111111-1111-4111-8111-111111111111';
const rollback = '22222222-2222-4222-8222-222222222222';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const prop = (value) => ({ presence: 'present', type: typeof value, value });
const bindings = ['ASSETS:assets','ESTIMATE_NOTIFY_FROM:secrets_store_secret','ESTIMATE_NOTIFY_TO:secrets_store_secret','RESEND_API_KEY:secrets_store_secret'];
const settings = { html_handling: 'none', not_found_handling: 'none', run_worker_first: true, base_path: '/' };
const config = 'name = "newpurely"\nmain = "worker/index.mjs"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = []\n[assets]\ndirectory = "site-copy"\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\nrun_worker_first = true\nbase_path = "/"\n' + bindings.slice(1).map((b) => '\n[[secrets_store_secrets]]\nbinding = "' + b.split(':')[0] + '"\n').join('');

export async function fixture(t, accepted = true, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-retained-baseline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const save = async (name, data) => { const path = join(root, name); const bytes = Buffer.from(JSON.stringify(data)); await writeFile(path, bytes); return { path, sha256: sha(bytes) }; };
  const packageRoot = join(root, 'package');
  const contents = { 'site-copy/index.html': '<!doctype html><html><head><title>Fixture</title></head><body><h1>Fixture</h1></body></html>', 'site-copy/_redirects': '/old /new 301\n', 'worker/index.mjs': overrides.workerSource ?? 'export default {};', 'wrangler.toml': config };
  if (overrides.independentRoute) {
    const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const routePath = 'site-copy/edmonton-to-montreal-movers/index.html';
    const current = await readFile(join(repo, routePath), 'utf8');
    const template = await readFile(join(repo, 'tools/templates/edmonton-to-montreal-route.html'), 'utf8');
    const retiredRuntime = template.match(/<script id="pcm-step62-montreal-edmonton-runtime">[\s\S]*?<\/script>/)?.[0];
    assert.ok(retiredRuntime, 'independent route fixture uses the real reviewed predecessor runtime');
    contents[routePath] = current.replace('</body>', `${retiredRuntime}\n</body>`);
    for (const [, asset] of current.matchAll(/(?:src|href)=["']\/(assets\/[^?"'#]+)(?:[^"']*)["']/g)) {
      const assetPath = `site-copy/${asset}`;
      if (!contents[assetPath]) contents[assetPath] = await readFile(join(repo, assetPath));
    }
    overrides.independentRouteAfter = current;
  }
  const files = [];
  for (const [path, text] of Object.entries(contents)) { const dest = join(packageRoot, path); await mkdir(dirname(dest), { recursive: true }); await writeFile(dest, text); files.push({ path, bytes: Buffer.byteLength(text), sha256: sha(text) }); }
  const redirectHash = sha(contents['site-copy/_redirects']);
  const result = { id: prop(version), compatibility_date: prop('2026-06-01'), compatibility_flags: { path: 'resources.script_runtime.compatibility_flags', presence: 'missing', type: 'missing', value: null }, script_etag: prop('a'.repeat(64)), bindings: bindings.map((b) => ({ name: prop(b.split(':')[0]), type: prop(b.split(':')[1]) })), asset_settings: Object.fromEntries(Object.entries(settings).map(([k,v]) => [k, prop(v)])), redirects_sha256: prop(redirectHash) };
  const base = 'https://api.cloudflare.com/client/v4/accounts/87d37152261b38bd2744258ef6120ec7/workers/scripts/newpurely';
  const api = (endpoint, result) => ({ endpoint, http_status: 200, success: true, result });
  const evidence = { schema: 'pcm-cloudflare-production-verification/v1', worker: 'newpurely', expected_version_id: version, expected_traffic_percentage: 100, observed_version_id: version, observed_production_allocations: [{ version_id: prop(version), percentage: prop(100) }], verified_at_utc: new Date().toISOString(), result: 'BLOCKED', provenance: 'Cloudflare v4 API GET synthetic fixture', checks: ['active version and traffic','version identity','compatibility date','binding names and types','version source fingerprint','versioned configuration scope'].map((name) => ({ name, status: 'PASS' })).concat([{ name: 'compatibility flags', status: 'BLOCKED', detail: 'Version compatibility flags field is missing.' }]), api_evidence: [api(base+'/deployments', { deployments: { presence:'present', type:'array', value:[{ id:prop('33333333-3333-4333-8333-333333333333'), versions:{presence:'present',type:'array',value:[{version_id:prop(version),percentage:prop(100)}]} }] } }),api(base+'/versions/'+version, result),api(base+'/versions/'+rollback, { id: prop(rollback), number: prop(7) })] };
  const manifest = await save('manifest.json', { schema: 'pcm-release-candidate-manifest/v1', files });
  const upload = await save('upload.json', { exitCode: 0, stdout: `Worker Version ID: ${version}\n+ /index.html\n` });
  const promotion = await save('promotion.json', { exitCode: 0, stdout: `Deployed newpurely version ${version} at 100%` });
  const linkage = await save('linkage.json', { classification: 'LOCAL_RETAINED_RELEASE_METADATA_NOT_AUTHORIZATION', worker: 'newpurely', version, previous_version: rollback, candidate_manifest_sha256: manifest.sha256, approval_hash_bindings_verified: true, uploaded_paths: ['/index.html'] });
  const verification = await save('verification.json', evidence);
  const configuration = await save('configuration.json', { versions: [{ id: version, requested_id: version, http_status: 200, script_etag: 'a'.repeat(64), assets: { html_handling: 'none', not_found_handling: 'none', raw_run_worker_first: true, base_path: '/' } },{ id: rollback, requested_id: rollback, http_status: 200 }] });
  const redirects = await save('redirects.json', { version, http_status: 200, exact_match: true, api_sha256: redirectHash, local_sha256: redirectHash });
  const assetsInventory = Object.fromEntries(files.filter(file=>file.path.startsWith('site-copy/')&&file.path!=='site-copy/_redirects').map(file=>['/'+file.path.slice(10),{size:file.bytes,sha256:file.sha256}]));
  const assets = await save('assets.json', assetsInventory);
  const baseline = { schema: 'pcm-controlled-deployment-baseline/v2', record_status: 'INCOMPLETE: local retained inventory; flags omitted', worker: { name: 'newpurely', active_version: version, previous_rollback_version: rollback }, package: { root: packageRoot, linked_version_id: version }, file_hashes: files, asset_manifest: { ...assets, entry_count: Object.keys(assetsInventory).length, local_package_comparison: 'PASS: exact local hashes' }, expected_settings: { compatibility_date: '2026-06-01', compatibility_flags: [], asset_binding: bindings[0], secret_binding_names_types: bindings.slice(1), script_etag: 'a'.repeat(64), worker_source_sha256: sha(contents['worker/index.mjs']), redirects_sha256: redirectHash, assets_config: settings }, production_evidence: { verification, configuration, redirects, retained_release: { manifest, upload_output: upload, promotion_output: promotion, linkage } }, evidence_classifications: { unverified: { status: 'INCOMPLETE', never_interpret_missing_flags_as_empty: true } } };
  const baselineRef = await save('baseline.json', baseline);
  const today = new Date().toISOString().slice(0, 10); const review = new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const acceptance = { schema: 'pcm-controlled-baseline-acceptance/v1', status: accepted ? 'ACCEPTED' : 'DRAFT', worker: 'newpurely', production_version: version, baseline_sha256: baselineRef.sha256, accepted_limitations: ['historical-asset-inventory-owner-attested','compatibility-flags-unavailable'], approver: 'Synthetic Owner', approver_role: 'business-owner', approved_at: today, review_by: review };
  const acceptanceRef = await save('acceptance.json', acceptance);
  const selectionRef = await save('selection.json', { schema: 'pcm-baseline-selection/v1', baseline: baselineRef, acceptance: acceptanceRef });
  const allowlist = await save('allowlist.json', { schema: 'pcm-approved-changes/v1', changes: [] });
  const candidate = join(root, 'candidate'); await cp(packageRoot, candidate, { recursive: true });
  const options = { baselineMode: 'owner-attested', baselinePath: baselineRef.path, acceptancePath: acceptanceRef.path, packagePath: candidate, allowlistPath: allowlist.path, reportPath: join(root, 'report.json'), workerName: 'newpurely' };
  const dependencies = { print: false, runVerifier: async (paths) => { evidence.verified_at_utc = new Date().toISOString(); evidence.result = evidence.checks.every((c) => c.status === 'PASS') ? 'PASS' : 'BLOCKED'; await writeFile(paths.workerEvidencePath, JSON.stringify(evidence)); return { exitCode: evidence.result === 'PASS' ? 0 : 3 }; } };
  return { root, save, files, baseline, baselineRef, acceptance, acceptanceRef, selectionRef, evidence, options, dependencies, result, packageRoot, candidate, independentRouteAfter: overrides.independentRouteAfter };
}


export { version, rollback, sha };
