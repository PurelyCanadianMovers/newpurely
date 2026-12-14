// Uses the installed Wrangler unchanged on disk. A single pinned checkpoint
// rejects unexpected server-requested hashes before Wrangler transfers bytes.
const fs = require('node:fs');
const crypto = require('node:crypto');
const Module = require('node:module');
const path = require('node:path');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const MARKER = 'const filesToUpload = initializeAssetsResponse.buckets.flat();';
function validateAssetRequests(manifest, hashes, guard) {
  if (!manifest || !Array.isArray(hashes)) throw Error('Malformed asset upload request');
  const actual = Object.keys(manifest).sort(), expected = Object.keys(guard.inventory).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error('Wrangler asset inventory differs from approved package');
  for (const p of actual) {
    if (!p.startsWith('/') || p.includes('..') || p.includes('\\')) throw Error('Unsafe asset upload path');
    const bytes = fs.readFileSync(path.join(guard.assetRoot,p.slice(1)));
    if (sha(bytes) !== guard.inventory[p].sha256 || bytes.length !== guard.inventory[p].bytes) throw Error('Asset bytes changed before upload');
  }
  const requestedPaths = [];
  for (const h of hashes) {
    const paths = actual.filter(p => manifest[p].hash === h);
    if (!paths.length || paths.some(p => !guard.allowedPaths.includes(p))) throw Error('Unexpected asset requested for upload');
    requestedPaths.push(...paths);
  }
  return { status:'PASS', candidateManifestSha256:guard.candidateManifestSha256, requestedPaths:[...new Set(requestedPaths)].sort(), manifestPaths:actual.length };
}
function instrument(source) {
  if (source.split(MARKER).length !== 2) throw Error('Installed Wrangler checkpoint changed; review required');
  return source.replace(MARKER,MARKER+'\n globalThis.__pcmGuardAssets(manifest, filesToUpload);');
}
module.exports = { validateAssetRequests, instrument, MARKER };
if (require.main === module) {
  try {
    const [guardPath,...args] = process.argv.slice(2);
    const guard = JSON.parse(fs.readFileSync(guardPath));
    const source = fs.readFileSync(guard.wranglerDist,'utf8');
    if (sha(source) !== guard.wranglerSha256) throw Error('Installed Wrangler changed since approval');
    if (args[0] !== 'versions' || args[1] !== 'upload') throw Error('Asset guard only supports inactive upload');
    globalThis.__pcmGuardAssets = (manifest, hashes) => fs.writeFileSync(guard.reportPath,JSON.stringify(validateAssetRequests(manifest,hashes,guard),null,2)+'\n',{flag:'wx'});
    const cli = new Module(guard.wranglerDist);
    cli.filename = guard.wranglerDist; cli.paths = Module._nodeModulePaths(path.dirname(guard.wranglerDist));
    process.argv = [process.execPath,guard.wranglerDist,...args];
    process.env.WRANGLER_CACHE_DIR = guard.cacheDir;
    process.env.WRANGLER_LOG_PATH = guard.logPath;
    process.env.WRANGLER_SEND_METRICS = 'false';
    process.mainModule = cli;
    cli._compile(instrument(source),guard.wranglerDist);
  } catch { process.stderr.write('BLOCKED: guarded asset upload failed; no promotion attempted.\n'); process.exitCode=1; }
}
