# PCM baseline verification

These are the existing guarded deployment tools, maintained in the website repository under tools/deployment-preflight and tools/deployment-verifier. No website build runs as part of verification. Candidate and baseline packages must remain outside Git.

Baseline data has a stable, separate home: C:\Users\HP\PCM-deployment. Historical chat artifacts remain unchanged. Credentials, owner approval contents, and accepted baseline records are not copied into this repository.

## Explicit selection and acceptance

No command searches for the latest draft. Step 4A adopted the accepted v953 record through C:\Users\HP\PCM-deployment\current-selection.json. The tools read that explicit selection; v953 is not a permanent version assumption. This documentation statement is historical context, not fresh production verification.

A selection must explicitly name two ordinary files, bind their exact raw hashes, and have this shape:

```json
{
  "schema": "pcm-baseline-selection/v1",
  "baseline": { "path": "ABSOLUTE_BASELINE_JSON", "sha256": "EXACT_RAW_FILE_SHA256" },
  "acceptance": { "path": "ABSOLUTE_OWNER_ACCEPTANCE_JSON", "sha256": "EXACT_RAW_FILE_SHA256" }
}
```

The acceptance must use the existing pcm-controlled-baseline-acceptance/v1 schema. It must be ACCEPTED, identify the business owner, match this Worker, the exact production UUID, and baseline raw-file hash, list only the two existing supported evidence limitations, and have valid approval/review dates. Revoked, expired, missing, draft, or mismatched acceptance cannot make a baseline authoritative. Owner identity remains a human custody responsibility; this is not a signature system.

### Optional public HTML response evidence

The v1 acceptance may include `public_html_evidence` using `pcm-public-html-evidence/v1`. Its `PARTIAL_VERIFICATION` status records a bounded sample, not a whole-site pass. Each sample records the canonical URL and package path, HTTP status, content type, content encoding, Cloudflare cache status, response byte count, current response SHA-256, matching baseline-package SHA-256, and any prior crosswalk response SHA-256. The validator requires an unencoded (`content_encoding: null`) successful HTML response, maps the URL to a file in the selected baseline, and derives current equality from the two hashes and package byte count. It rejects an asserted match that disagrees with those values.

The `historical_mismatches` member records a hashed audit source and reconciled counts: historical mismatches reported, sampled prior mismatches, sampled responses now matching package bytes, and pages outside the sample. Its status must remain `UNRESOLVED`; sampled matches do not explain prior differences or establish results for unexamined pages. For the October 17 evidence, this is 178 reported, 3 sampled prior mismatches, 3 now matching, and 175 not rechecked. The response evidence is owner-attested metadata, not a signature or a new Cloudflare verification method.

This property is optional so existing valid v1 acceptance records retain their original meaning and remain readable unchanged. The original two `accepted_limitations` identifiers and their validation are unchanged. Supplying the optional property requires the matching baseline bytes so sample package hashes can be checked against its file inventory; unknown fields, malformed evidence, encoded samples, hash mismatches, and inconsistent historical counts are rejected. No missing or unexamined response is represented as byte-identical.

Only after explicit owner acceptance should a selection be written under owner-controlled custody, for example C:\Users\HP\PCM-deployment\current-selection.json. Selection is not deployment approval. A release approval must still match the exact baseline, candidate, plan, target version, release state, and expiry under the existing runner rules.

## Accepted baseline verification

```powershell
node tools/deployment-preflight/unified-preflight.mjs --baseline-mode owner-attested --selection C:/Users/HP/PCM-deployment/current-selection.json --package ABSOLUTE_ISOLATED_PACKAGE --worker newpurely --allowlist ABSOLUTE_ALLOWLIST_JSON --report ABSOLUTE_UNUSED_REPORT_JSON
```

Version identity comes from the selected baseline. No production UUID is hardcoded in the checker. Selection cannot be combined with baseline, acceptance, or version overrides. A selected acceptance/hash mismatch stops before network verification.

## Unaccepted draft diagnosis

An explicit baseline can be technically checked without adoption. Use --baseline and optionally --acceptance instead of --selection. Missing/invalid acceptance is clearly reported, never inferred or repaired. Supplying --worker-version is optional; if present, it must agree with the record.

The Step 3 zero-change command was:

```powershell
node tools/deployment-preflight/unified-preflight.mjs --baseline-mode owner-attested --baseline C:/Users/HP/PCM-deployment/baseline-drafts/v953-step3/baseline.DRAFT.json --acceptance C:/Users/HP/PCM-deployment/baseline-drafts/v953-step3/acceptance.DRAFT.json --package C:/Users/HP/PCM-deployment/baseline-drafts/v953-step3/package --worker newpurely --allowlist C:/Users/HP/PCM-deployment/baseline-drafts/v953-step3/zero-change-allowlist.json --report ABSOLUTE_UNUSED_REPORT_JSON
```

A successful technical comparison can report technicalVerificationResult PASS while overall status remains INCOMPLETE and baselineAuthoritative false. Nonzero CLI exit is expected in that case. Deployment authorization always remains NOT GRANTED and deploymentReady false. The command does not ask for deployment approval, upload assets, or create versions.

## Retained evidence format

The existing v1 historical record format is still validated for historical use. The v2 retained-release format keeps the complete package path/size/SHA-256 inventory, local asset manifest, Worker/config/redirect hashes, and hash-bound named evidence references. It does not require evidence named Step 15 or Step 19, or the inaccurate assertion that upload output was not retained.

V2 validation checks the complete package and release manifest, configuration intent against local Wrangler configuration, timestamped authenticated version/traffic metadata, binding names/types and ETag, exact-version asset settings and redirect hash, rollback identity, retained upload/promotion facts, and sanitized release linkage. Local asset inventory stays distinct from native Cloudflare evidence. Missing flags remain INCOMPLETE; malformed or conflicting flags block.

The PowerShell verifier uses the existing Credential Manager target with GET-only requests. Expected date/flags/binding metadata are supplied from the selected baseline. It optionally retrieves the recorded rollback version and saves sanitized identity metadata. The stored rollback UUID is returned as verified only when fresh evidence confirms it. Signed-evidence mode has no unverified hardcoded rollback fallback; its unverified rollback is null. Its trust anchor and signature requirements remain unchanged.

## Recording the next baseline draft

After the existing release process has recorded a successful production promotion and verification, retain fresh GET evidence that includes asset settings, redirects, and the immediate rollback version. Then run the draft-only recorder:

```powershell
node tools/deployment-preflight/record-retained-baseline.mjs --release-dir ABSOLUTE_RETAINED_RELEASE_DIR --verification ABSOLUTE_SANITIZED_CLOUDFLARE_EVIDENCE_JSON --output-dir ABSOLUTE_NEW_OR_EMPTY_DIRECTORY_OUTSIDE_GIT
```

The recorder rechecks retained plan, manifest, historical approval hash bindings, uploaded paths, complete package hashes, version identity, and rollback. It copies only the recorded baseline package, sanitized deployment receipts, and hash-bound configuration evidence into the new directory. Approval contents and raw terminal diagnostics are not copied. The original directories remain unchanged. A dirty/mismatched source package blocks; arbitrary extra files are not silently ignored.

It produces a v2 proposed baseline, separate DRAFT acceptance with no approver/dates, and zero-change allowlist. It never creates an ACCEPTED record or selection. Existing output is never overwritten. Newly recorded evidence remains unsigned local evidence subject to business-owner acceptance and the same two known limitations. Source paths in forensic metadata are historical labels only; the new record's required evidence/package references all point to the stable directory.

Do not move or edit an accepted record in place. A path/content change changes its bytes/hash and requires review and acceptance of the final version. Retain older baselines and approvals as history.

## Runner scope

Step 4B adds the small `workflow` entry point described in [WORKFLOW.md](WORKFLOW.md). It reuses this runner's candidate manifest, approval validator, authenticated Wrangler handoff, promotion, rollback, unified preflight, and draft recorder. Upload adds a pinned in-memory Wrangler checkpoint for actual server-requested asset paths and external cache/build paths. Promotion now also requires exact-candidate protected-preview and functional evidence. Credentials and the separate approval scopes are unchanged.

For current missing-flags evidence, its existing strict checks still require separate owner acceptance and separate upload/promotion approval. If future flags become available, the verifier reports that accurately; the runner's existing limitation policy can conservatively block until separately reviewed. It was not broadened in Step 3.

## Tests

Install the deployment tools' locked local HTML parser separately from website dependencies. Node 20.19 or newer is required by the locked dependency tree; Step 5A used Node 24.21.0.

```powershell
npm ci --prefix tools/deployment-preflight --ignore-scripts --no-audit --no-fund
```

```powershell
node --test tools/deployment-preflight/preflight.test.mjs tools/deployment-preflight/unified-preflight.test.mjs tools/deployment-preflight/retained-baseline.test.mjs tools/deployment-preflight/guarded-deployment-runner.test.mjs tools/deployment-preflight/deployment-workflow.test.mjs tools/deployment-preflight/validate-candidate-html.test.mjs tools/deployment-preflight/account-binding.test.mjs
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File tools/deployment-verifier/Test-CloudflareProductionVerifier.ps1
```

Tests use synthetic temporary packages and mocked Cloudflare/runner calls. No tests send real email, create versions, upload assets, or alter traffic. Historical production package paths were removed from runner test setup.

Step 5A adds actual CLI subprocess regressions, real route-template parsing, invalid-title rejection, and a missing-asset dependency regression. Independent candidate test subprocesses clear inherited `NODE_TEST_CONTEXT`, so a parent test runner cannot silently skip their files. The validator source and locked parser dependency metadata are included in the existing verification-file hash bindings.

Step 6B adds explicit reviewed account binding, account-specific v2 deployment approvals, and per-route browser evidence requirements. See WORKFLOW.md for migration and the owner Cloudflare Access login boundary. Existing v953 acceptance is unchanged. Historical plans/approvals are never rewritten or automatically upgraded.
