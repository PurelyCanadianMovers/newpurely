// Deployment-specific ownership boundary. This intentionally stores only the
// committed route -> writer facts needed to reject unknown/SPA HTML changes.
// It does not import the repository's mutable route-generation registries.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyProductionRouteOwnership } from './route-ownership-authority.mjs';

const snapshotPath = new URL('./route-ownership-snapshot.json', import.meta.url);
const repositoryRoot = resolve(dirname(fileURLToPath(snapshotPath)), '../..');
// No ownership map is loaded or exported until the portable provenance capsule,
// exact current bytes, snapshot, and owner signature have all verified.
const { snapshot } = await verifyProductionRouteOwnership(repositoryRoot);
if (snapshot.schema !== 'pcm-deployment-route-ownership-snapshot/v1'
    || !/^[a-f0-9]{40}$/i.test(snapshot.source?.commit ?? '')
    || !/^[a-f0-9]{40}$/i.test(snapshot.source?.registryBlobObjectId ?? '')
    || snapshot.source?.registryPath !== 'tools/route-page-ownership.mjs'
    || !Array.isArray(snapshot.routes)) {
  throw new Error('Deployment route-ownership snapshot has invalid provenance or shape');
}

const entries = new Map();
for (const entry of snapshot.routes) {
  if (!entry || typeof entry.route !== 'string' || !/^\/(?:[a-z0-9-]+\/)?$/.test(entry.route)
      || typeof entry.owner !== 'string' || !entry.owner
      || !['full-page-generator', 'static-finalizer', 'checked-in-static-source'].includes(entry.ownerType)
      || entries.has(entry.route)) {
    throw new Error('Deployment route-ownership snapshot contains an invalid or duplicate assignment');
  }
  const evidence = entry.independentStaticEvidence;
  if (evidence && (entry.ownerType !== 'full-page-generator'
      || evidence.rendering !== 'static'
      || !Array.isArray(evidence.sourcePaths) || !evidence.sourcePaths.length
      || evidence.sourcePaths.some(path => typeof path !== 'string' || !path.startsWith('tools/') || path.includes('..'))
      || !Array.isArray(evidence.reproducibilityTests) || !evidence.reproducibilityTests.length
      || evidence.reproducibilityTests.some(path => typeof path !== 'string' || !path.startsWith('tools/') || !path.endsWith('.test.mjs') || path.includes('..'))
      || !Array.isArray(evidence.reviewedRuntimeDependencies) || !evidence.reviewedRuntimeDependencies.length
      || evidence.reviewedRuntimeDependencies.some(path => typeof path !== 'string' || !path)
      || !evidence.reviewedFormContract || typeof evidence.reviewedFormContract !== 'object' || Array.isArray(evidence.reviewedFormContract)
      || typeof evidence.reviewedFormContract.action !== 'string' || typeof evidence.reviewedFormContract.method !== 'string'
      || !Array.isArray(evidence.reviewedFormContract.controls)
      || !Array.isArray(evidence.reviewedInlineScriptTransitions))) {
    throw new Error('Independent static route evidence is incomplete or invalid');
  }
  entries.set(entry.route, Object.freeze({ owner: entry.owner, ownerType: entry.ownerType, ...(evidence ? { independentStaticEvidence: Object.freeze(evidence) } : {}) }));
}

export const routeOwnershipByUrl = entries;
export const routeOwnershipSnapshotPath = fileURLToPath(snapshotPath);
export const routeOwnershipModulePath = fileURLToPath(import.meta.url);
