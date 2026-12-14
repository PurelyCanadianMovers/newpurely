import test from 'node:test';
import assert from 'node:assert/strict';
import { compatibilityFlagsMatchEvidence } from './owner-attested-baseline.mjs';

const version = 'cde7ee6c-3911-4730-8125-65ebaaf18896';
const endpoint = `https://api.cloudflare.com/client/v4/accounts/test/workers/scripts/newpurely/versions/${version}`;
function evidence(flags, status = 'PASS') {
  return {
    expected_version_id: version,
    checks: [{ name: 'compatibility flags', status }],
    api_evidence: [{ endpoint, http_status: 200, success: true, result: { ...(flags === undefined ? {} : { compatibility_flags: flags }) } }],
  };
}

test('documented omitted flags pass only as an empty expected array', () => {
  const omitted = { path: 'resources.script_runtime.compatibility_flags', presence: 'missing', type: 'missing', value: [], omitted_interpreted_as_empty: true };
  assert.equal(compatibilityFlagsMatchEvidence(evidence(omitted), []), true);
  assert.equal(compatibilityFlagsMatchEvidence(evidence(omitted), ['nodejs_compat']), false);
});

test('explicit empty and matching nonempty arrays pass', () => {
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ presence: 'present', type: 'array', value: [] }), []), true);
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ presence: 'present', type: 'array', value: ['nodejs_compat'] }), ['nodejs_compat']), true);
});

test('mismatched flags, explicit null, malformed values, and missing parent evidence block', () => {
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ presence: 'present', type: 'array', value: ['nodejs_compat'] }), []), false);
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ presence: 'present', type: 'null', value: null }), []), false);
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ presence: 'present', type: 'array', value: [17] }), []), false);
  assert.equal(compatibilityFlagsMatchEvidence(evidence(undefined), []), false);
  assert.equal(compatibilityFlagsMatchEvidence(evidence({ path: 'resources.script_runtime.compatibility_flags', presence: 'missing', type: 'missing', value: [], omitted_interpreted_as_empty: true }, 'BLOCKED'), []), false);
});
