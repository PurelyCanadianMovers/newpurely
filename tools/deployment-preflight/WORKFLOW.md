# Guarded website workflow

## Managed candidates (Phase 6)

Use the permanent PowerShell entry point from Windows PowerShell 5.1. Supply an
explicit request under `PCM-deployment\requests`; preparation selects and pins
`current-selection.json`. The permanent checkout must be clean. For a change
whose registered owner requires source binding, the runner creates a clean
worktree from the exact local source branch tip, descended from local main.
Optional `--source-commit` and `--source-branch` must be supplied together.
Static assets do not require a source worktree.

Managed worktrees use process-only Git settings for deterministic checkout
line endings. For source-bound requests, pin local test hashes to the exact
committed blob bytes. The runner initializes the worktree's locked parser
dependencies with `npm ci --offline --ignore-scripts`; populate the npm cache
through the normal approved dependency initialization first. An offline cache
miss leaves the preparation reserved for inspection.

```powershell
$entry = (Resolve-Path '.\tools\deployment-preflight\Invoke-PCMDeployment.ps1').Path
$request = 'C:\Users\HP\PCM-deployment\requests\EXACT-request.json'
& $entry -Action prepare -RunnerArguments @('--changes', $request)
& $entry -Action list
& $entry -Action report -RunnerArguments @('--candidate-id', 'cand-FULL_SHA256')
& $entry -Action resume -RunnerArguments @('--candidate-id', 'cand-FULL_SHA256')
# Optional: authenticated GET-only verification, with new evidence written to the run.
& $entry -Action resume -RunnerArguments @('--candidate-id', 'cand-FULL_SHA256', '--refresh-verification', 'true')
```

Use the actual full ID from preparation or list. A unique prefix of at least
12 characters is accepted; ambiguity and missing selectors fail. List and
report validate retained evidence; resume defaults to inspection only. A refresh
is allowed only before upload, and never grants approval or performs a release
operation. Existing `-Action workflow` run-directory commands remain available.
Upload and promotion still require their separate owner approvals.

Preparation records live under `runs\phase6\prep-<hash>\`, with the immutable
payload and run evidence under `run\`. A source worktree, when needed, lives
under `source-worktrees\prep-<hash>`. The final `cand-<hash>` is bound to the
preparation, exact allowlist bytes and completed manifest; it is not used to
rename the run. Identity serialization is UTF-8 JSON with recursively sorted
object keys, preserved array order and one trailing LF. Preparation binds the
accepted selection, normalized baseline and acceptance, exact request fields
and replacement fingerprints, applicable source revision, and committed
tooling blob fingerprints. Operational paths and creation times are provenance.
Raw input files are also pinned for subsequent validation.
Request array order is significant; replacement locations are represented by
their byte lengths and SHA-256 values.

Preparation reserves its directory exclusively. Identity publication uses an
exclusive directory lock and a no-replacement hard link on the same volume. An interrupted
reservation or publication lock is retained for inspection; never remove or
reuse it automatically. After reviewing the evidence, a distinct replacement
request may include a unique `preparationKey` (letters, digits, dots, underscores
or hyphens). Identical completed inputs reuse the validated existing candidate.
No historical runs or worktrees are automatically removed.

States are derived from existing run, upload, preview, promotion, confirmation
and closeout evidence. Invalid or incomplete evidence blocks action. Existing
run-directory operations retain their authorization checks; candidate ID
aliases for upload, promotion, rollback and baseline acceptance are deliberately
not provided. Concurrent consequential operations must still be coordinated by
the operator; never replay an uncertain operation.

Use `tools/deployment-preflight/Invoke-PCMDeployment.ps1` as the operator entry point described in `README.md`; it validates the permanent Windows environment and delegates to the existing guarded runner. Commands below show the runner action and argument contract and should be supplied through that entry point. The workflow reads an explicitly accepted baseline. It never chooses the newest draft, writes approval, or adopts a baseline. Synthetic test results do not authorize production operations.

Every future production release is **fully verified and closed only after** the central accepted baseline has been reconciled to the exact deployed Worker version, deployment ID, manifest, and 100% traffic allocation. Production confirmation by itself leaves the release in `PRODUCTION_CONFIRMED_BASELINE_PENDING`. Run `workflow closeout` after guarded baseline acceptance and a new read-only production verifier PASS confirms the same release. A failed or unavailable reconciliation leaves the release open for verification and does not change baseline selection.

An administrative closeout exception is a distinct `ADMINISTRATIVELY_CLOSED_WITH_VERIFICATION_EXCEPTION` record and never counts as fully verified. It requires a separate hash-bound exception artifact and an interactive business-owner challenge. It does not update the accepted baseline and grants no upload or deployment authorization. Existing normal deployment preflight continues to require a selected baseline that matches current production, so the exception cannot authorize a later deployment from an unverified baseline.


## Permanent repository and payload ownership — 2026-12-14

The permanent source and deployment-tooling checkout is `C:\Users\HP\PCM-website` on the reviewed Phase 5 branch; deployment state and candidate packages remain outside Git under `C:\Users\HP\PCM-deployment`. Use `tools/deployment-preflight/Invoke-PCMDeployment.ps1` as the guarded PowerShell entry point and keep `current-selection.json` as the explicit accepted baseline authority. Older dated worktree paths and release environments below are historical evidence only and are not required for routine execution. Candidate preparation starts from the selected accepted package and overlays only exact, approved outputs; the repository source tree is not independently authoritative over the selected baseline.

The controlled restart of the existing dedicated Chrome profile with `--disable-features=Prerender2,SpeculationRulesPrerender2` restored successful collection. This does not establish the precise underlying cause. The exact Playwright page URL remains the browser identity check; retain and resume the same hash-bound checkpoint when its evidence is still fresh.

## Recover post-promotion metadata verification

Use this exceptional recovery action only when a promotion already completed but its post-promotion verification was recorded as incomplete. It performs a fresh read-only Cloudflare verification for the exact promoted version, deployment, 100% allocation, all eight metadata checks, and the immediate predecessor/rollback version. It preserves the original failed state, evidence, promotion authorization and historical result, then writes a separate hash-bound recovery record and recovered release state atomically. It never uploads, promotes, rolls back, or changes baseline selection. A failure leaves the historical state in place; inspect and preserve any orphan recovery record before retrying.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow recover-post-promotion --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-promoted-run
```

After recovery reports `POST_PROMOTION_VERIFIED`, collect fresh production smoke evidence and run the ordinary `workflow confirm` command. Only after the separately approved baseline draft is accepted may `workflow closeout` complete. Recovery itself is not production confirmation, baseline acceptance, or deployment authorization.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow closeout --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-run
# Optional, separately reviewed exception input:
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow closeout --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-run --exception-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-closeout-exception.json
```

## Prepare and stop for review

Keep requests, replacements, evidence, and runs in the stable controlled directory outside Git. Choose a new run directory. Do not put it inside a baseline or its package.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow prepare --selection C:/Users/HP/PCM-deployment/current-selection.json --changes C:/Users/HP/PCM-deployment/requests/one-file.json --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file
```

## Accept and select a production-confirmed baseline

Use this guarded action only after production confirmation and a separate business-owner baseline acceptance. It validates the hash-pinned retained draft, every retained package/evidence binding, the existing accepted selection, and a fresh authenticated Cloudflare API read showing the exact proposed version at 100% traffic. The owner must type the displayed exact phrase in an interactive terminal; it binds the approval to the baseline hash and acknowledges only limitations that remain unresolved in that draft. When the exact version response contains a valid `resources.script_runtime` object and omits `compatibility_flags`, the corrected verifier records the omission and interprets it as an empty array, matching Cloudflare's API contract. The array is compared with the expected flags; explicit null, malformed values, missing parent objects, and mismatches still block acceptance. Historical records whose verifier result was BLOCKED retain their original classification and limitation. Baseline and acceptance records are written to a new controlled directory; then the selection is atomically replaced and read back through the normal accepted-selection validator. A changed predecessor selection or any validation/write failure stops before selection replacement. Prior baseline and acceptance files are retained.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs accept-baseline --draft-dir C:/Users/HP/PCM-deployment/runs/EXACT/new-baseline-draft --selection C:/Users/HP/PCM-deployment/current-selection.json --expected-current-version UUID --output-dir C:/Users/HP/PCM-deployment/baseline-drafts/production-EXACT --baseline-sha256 SHA256 --manifest-sha256 SHA256 --confirmation-evidence ABS_JSON --confirmation-sha256 SHA256 --verification-sha256 SHA256 --approver "Business Owner" --approved-at YYYY-MM-DD --review-by YYYY-MM-DD
```

This action grants baseline acceptance and selection only. It does not grant deployment authorization or change production traffic. The owner still reviews and types the exact challenge at execution time; there is no `--yes` shortcut.

Request format (placeholder hashes must be replaced with the exact authorized bytes):

```json
{
  "schema": "pcm-website-change-request/v1",
  "changes": [{
    "path": "site-copy/calgary-to-toronto-movers/index.html",
    "replacement": "C:/Users/HP/PCM-deployment/requests/replacements/calgary-to-toronto.html",
    "before": "EXACT_BYTE_COUNT:EXACT_BASELINE_SHA256",
    "after": "EXACT_BYTE_COUNT:EXACT_REPLACEMENT_SHA256",
    "reason": "The owner's authorized wording change"
  }],
  "features": [],
  "routes": ["/calgary-to-toronto-movers/"],
  "localTests": []
}
```

`before` or `after` can be null for an absent file; replacement null means removal. Removal has no automatic passing HTTP smoke policy and needs a separately reviewed policy before live use. Do not add a fake placeholder page to pass testing. No files are taken from the dirty working tree unless explicitly named and hash-bound as replacements. The complete accepted package is copied, then only listed asset bytes are changed. No generator runs.

The route registry identifies full-page writers. Unknown writers stop preparation, including pages with only a broad non-route classification. SPA-owned routes stop for narrow source review. This wrapper does not run SPA generation or edit source owners. Worker source changes are allowed only at the exact path `worker/index.mjs` with an exact hash-bound request and allowlist; Worker configuration, bindings, secrets, and arbitrary files remain outside this workflow. A Worker redirect-only delta must consist solely of added literal root-relative entries in the compiled `REDIRECTS` table and must include the hash-bound `worker-redirect.test.mjs`. That test checks both slash forms, direct 301 responses, destination, and repeated query preservation against the isolated candidate. Shared assets are identified as checked-in assets and add representative homepage/local/Surrey smoke routes.

To initialize the existing guarded workflow state for an already verified candidate, use `import-candidate`. It does not rebuild or copy the package: it verifies the full candidate manifest and exact baseline-to-candidate difference set, copies only the supplied approved-change record into a new run, reruns local candidate tests and creates a fresh guarded release plan through the same `createReleasePlan` routine used by normal preparation. The run directory must be new and outside Git, the candidate package immutable, and every changed path must appear in both the exact request and approved allowlist. The resulting workflow still requires fresh preflight, interactive upload authorization, separate promotion authorization, production confirmation, baseline acceptance, and closeout.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow import-candidate --selection C:/Users/HP/PCM-deployment/current-selection.json --changes C:/Users/HP/PCM-deployment/requests/EXACT-candidate-change.json --approved-changes C:/Users/HP/PCM-deployment/runs/EXACT-existing/approved-changes.json --candidate-package C:/Users/HP/PCM-deployment/runs/EXACT-existing/package --candidate-manifest-sha256 EXACT_64_HEX_SHA256 --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-new-guarded-run
```

Preparation checks baseline acceptance, complete package inventory, requested before/after hashes, local candidate tests, fresh production traffic/version, Worker source/configuration/bindings/redirects, and available rollback. Existing accepted evidence gaps remain visible. Changed route forms require estimate and submission coverage; estimate and chatbot behavior are also exercised by candidate-version browser checks on each affected route. Callback/email delivery evidence is required only when the reviewed change request explicitly names those features or changed code/configuration contains a relevant delivery integration or contract. Merely linking to unchanged shared services from route HTML does not require a real delivery. `features` can add requirements, never remove them. Each required local functionality test must be an explicit repository `tools/**/*.test.mjs` or `.test.cjs` file with `path`, exact `sha256`, and `covers` list. Tests receive `PCM_QA_SITE_ROOT`, `PCM_QA_PACKAGE_ROOT`, `PCM_QA_CHANGED_PATHS`, and `PCM_QA_REDIRECT_CHECKS`. They must inspect the isolated candidate. Do not treat a superficial syntax check as a functionality test.

The run contains `package`, `approved-changes.json`, `workflow.json`, local verification, `summary.json`, `summary.txt`, and (only when changes exist) `release`. The summary identifies requested/actual/unexpected changes, source owners, limitations, rollback, and exact UPLOAD scope. No changes means no release and no upload. Preparation always stops before upload.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow verify --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow report --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file
```

`report` shows the historical preparation report. `verify` obtains new read-only production evidence. Upload/promotion recheck production themselves, so an old report cannot authorize an action.

## Exceptional no-deploy production baseline recovery

Use this operation only to reconcile an already deployed production version when authentic historical guarded release approvals or release state are unavailable. It is an explicit exceptional operation, not a normal deployment or release-plan substitute. It cannot upload, promote, change configuration, or authorize deployment. Do not use it to skip a normal upload/promotion approval.

Recovery requires a fresh all-PASS Cloudflare verifier result (no older than five minutes) confirming the exact Worker/version, deployment ID, 100% allocation, runtime compatibility flags, bindings and asset settings, exact-version fingerprint/redirect configuration, and a live rollback version. It also requires a hash-verified candidate manifest and every payload file, authentic retained upload/version and pre-promotion package linkage, the manifest/package for the active predecessor/rollback version, and direct production byte readbacks for each changed public payload. Public HTML matches alone cannot establish package-to-version linkage; the historical upload record, exact Cloudflare version metadata, verified predecessor package, and byte readbacks are jointly required. The unmanifested `.wrangler/cache/wrangler-account.json` is excluded and never copied into a recovery package.

New production smoke evidence must be collected within 30 minutes and bind the exact version, deployment and manifest. It must include fresh HTTP 200, self-canonical and `index,follow` page metadata, sitemap, browser-console and functional checks, plus hashed browser evidence files; it must record zero tracker requests/storage writes and no submission or production mutation. New tracking evidence must independently show the existing Cloudflare tracking-exclusion rule active for the production hostname with RUM and Zaraz disabled, no configuration change, a current timestamp, and hash-bound dashboard/API evidence. The required schemas are enforced by `production-baseline-recovery.mjs`.

The recovery index records historical artifacts that could not be located as unavailable. It does not invent a historical release plan, post-promotion state, owner authorization, or formal smoke confirmation. Recovery creates new dated recovery evidence distinct from historical deployment records. It must be prepared outside every Git checkout and is bound to the exact predecessor selection bytes/hash. Acceptance rechecks fresh Cloudflare identity and traffic before and after atomic selection replacement, checks predecessor selection under an exclusive lock, reads the resulting selection back, and retains the exact previous selection plus a recovery journal. If interrupted, inspect the journal and use `recover-interrupted`; do not retry acceptance blindly.

## Owner-accepted limited recovery for an already promoted release

Use `prepare-limited` only when production identity and package integrity can be independently verified, the release has authentic retained upload/promotion authorizations and a candidate-bound protected preview, and a specific behavioral check remains incomplete without evidence of a confirmed customer-facing failure. It does not substitute for failed metadata, payload integrity, or a confirmed behavioral failure. The output must retain `metadataVerification: PASS`, `payloadIntegrity: PASS`, `behavioralVerification: INCOMPLETE`, and `deploymentAuthorization: NOT GRANTED`; it is classified `OWNER_ACCEPTED_LIMITED`, never `FULLY_VERIFIED`.

The limited path requires fresh all-eight-check Cloudflare metadata evidence, exact active version/deployment/100% allocation/configuration/rollback identity, complete candidate and immediate-predecessor manifests and packages, exact changed-asset readbacks, reconciled clean source Git payload, original release plan/state/upload/promotion authorization records, candidate-bound protected-preview evidence, a structured limitation record, and the exact prior selection and prior baseline hashes. It accepts the prior production-verifier record only when hash-bound by the selected predecessor baseline, and links a guarded Wrangler upload using the promoted release state and its hash-bound asset-upload verification. It writes a new recovery evidence index and draft outside Git. Existing release and preview evidence are copied/referenced without rewriting it. Missing, stale, contradictory, or misbound evidence blocks preparation.

Acceptance is a separate interactive `accept-limited` operation. Its exact challenge binds Worker, version, deployment, candidate manifest, complete recovery evidence index, limitation record, previous selection and baseline hashes, and proposed baseline hash. It explicitly acknowledges incomplete behavioral verification. Fresh read-only Cloudflare checks run before and after the existing locked, journaled, atomic selection replacement; the exact predecessor selection is retained and interrupted replacement uses `recover-interrupted`. This operation changes baseline selection only. It grants no upload, promotion, or deployment authorization.


Use the dedicated action for an already-promoted release, with new evidence paths and the exact records for that run:

```powershell
node tools/deployment-preflight/production-baseline-recovery.mjs prepare-limited --package C:/Users/HP/PCM-deployment/runs/EXACT-run/package --manifest C:/Users/HP/PCM-deployment/runs/EXACT-run/release/candidate-manifest.json --manifest-sha256 SHA256 --manifest-count COUNT --predecessor-package C:/Users/HP/PCM-deployment/baselines/EXACT-predecessor/package --predecessor-manifest C:/Users/HP/PCM-deployment/baselines/EXACT-predecessor/manifest.json --predecessor-manifest-sha256 SHA256 --predecessor-manifest-count COUNT --predecessor-version UUID --predecessor-deployment-id UUID --predecessor-verification C:/Users/HP/PCM-deployment/baselines/EXACT-predecessor/production-verification.json --upload-evidence C:/Users/HP/PCM-deployment/runs/EXACT-run/release/wrangler-upload-output.json --prepromotion-evidence C:/Users/HP/PCM-deployment/runs/EXACT-run/release/asset-upload-verification.json --upload-authorization C:/Users/HP/PCM-deployment/runs/EXACT-run/release/upload-authorization.json --promotion-authorization C:/Users/HP/PCM-deployment/runs/EXACT-run/release/promotion-authorization.json --uploaded-version-verification C:/Users/HP/PCM-deployment/runs/EXACT-run/release/uploaded-version-verification.json --release-plan C:/Users/HP/PCM-deployment/runs/EXACT-run/release/release-plan.json --release-state C:/Users/HP/PCM-deployment/runs/EXACT-run/release/release-state-post-promotion.json --production-verification C:/Users/HP/PCM-deployment/evidence/EXACT-new/fresh-production-verification.json --preview-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-preview/preview-evidence.json --limitation-record C:/Users/HP/PCM-deployment/evidence/EXACT-new/behavioral-limitation.json --source-root C:/Users/HP/PCM-deployment/source-worktrees/EXACT-release-source --source-commit FULL_40_CHARACTER_COMMIT --selection C:/Users/HP/PCM-deployment/current-selection.json --output-dir C:/Users/HP/PCM-deployment/recoveries/EXACT-new
```

Future releases keep this limitation visible in preflight, the release plan, owner review, and upload/promotion authorization. Registered static text-only changes remain eligible. A single independently generated static route HTML output may also qualify only when the committed ownership snapshot binds its authoritative writer, static rendering, source inputs and reproducibility tests; candidate preparation executes those tests and hash-binds their sources. The impact check requires the exact changed-file inventory to contain only that route output, with reviewed runtime script/stylesheet dependencies, header navigation and estimate-form contract unchanged. Any executable inline-script transition must match an explicitly reviewed before/after hash record. Reciprocal and unrelated route files, shared scripts/assets, GCVL page, contact page, Worker/configuration and shared conversion behavior must be absent from the changed inventory. Missing or uncertain ownership/dependency evidence fails closed. Passing impact classification permits guarded preparation only; it grants no upload or promotion authorization and does not complete behavioral verification. The unresolved GCVL limitation remains in force, and each new candidate retains its mandatory GCVL `estimate-cta-navigation` checks in protected-preview and production evidence wherever those workflow phases require them. The exact candidate production check must prove a visible, enabled same-origin GET from `/great-canadian-vanlines-agent/` to `/contact/` returns HTTP 200 without submitting estimate/customer data. The limitation cannot retire from impact classification or unrelated checks; retirement requires passing production evidence for the exact candidate version and manifest plus separate formal baseline acceptance.

Administrative closure with an exception remains an administrative record only. Limited baseline acceptance is a separately owner-approved production-state anchor that retains incomplete behavior. Neither is full technical verification. Only complete evidence for the applicable checks may be classified `FULLY_VERIFIED`; actual failed checks are `FAILED_VERIFICATION`, and absent or insufficient evidence remains `UNVERIFIED`.

Preparation command template (all paths and hashes must refer to authentic current evidence; placeholders are not accepted as evidence):

```powershell
node tools/deployment-preflight/production-baseline-recovery.mjs prepare --package C:/Users/HP/PCM-deployment/packages/EXACT --manifest C:/Users/HP/PCM-deployment/packages/EXACT/manifest.json --manifest-sha256 SHA256 --manifest-count 364 --predecessor-package C:/Users/HP/PCM-deployment/packages/ROLLBACK --predecessor-manifest C:/Users/HP/PCM-deployment/packages/ROLLBACK/manifest.json --predecessor-manifest-sha256 SHA256 --predecessor-manifest-count COUNT --predecessor-version UUID --predecessor-deployment-id UUID --predecessor-verification C:/Users/HP/PCM-deployment/evidence/EXACT-predecessor-link.json --upload-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-upload-link.json --prepromotion-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-prepromotion-link.json --production-verification C:/Users/HP/PCM-deployment/evidence/EXACT-fresh-production.json --smoke-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-recovery-smoke.json --tracking-evidence C:/Users/HP/PCM-deployment/evidence/EXACT-tracking-exclusion.json --selection C:/Users/HP/PCM-deployment/current-selection.json --output-dir C:/Users/HP/PCM-deployment/recoveries/EXACT-NEW --version-id UUID --deployment-id UUID --rollback-version UUID
```

Review the complete recovery index, unavailable-history list, package and hashes. Acceptance is separately interactive and must never receive a phrase non-interactively:

```powershell
node tools/deployment-preflight/production-baseline-recovery.mjs accept --draft-dir C:/Users/HP/PCM-deployment/recoveries/EXACT-NEW --selection C:/Users/HP/PCM-deployment/current-selection.json --output-dir C:/Users/HP/PCM-deployment/accepted/EXACT-NEW --approver "Business Owner" --approved-at YYYY-MM-DD --review-by YYYY-MM-DD
```

The command displays a phrase bound to the recovered version, deployment, manifest, final baseline hash, unavailable historical records, and previous selection hash. The owner types it in that same interactive terminal. Recovery changes only baseline records and selection after all checks pass; deployment authorization remains `NOT GRANTED`.

## Interactive owner authorization (opt-in, pending owner adoption)

The existing manual v2 approval-file commands remain supported. The opt-in `upload-approved` and `promote-approved` actions remove the need for the owner to handcraft those JSON files. They require a real interactive terminal, display the exact changed website paths and candidate hash, require a scope-bound phrase, ask for the business-owner name, and retain the same strict v2 record inside the run. The existing validator still checks every hash, account, phase, version, expiry, limitation, and exact candidate before the mutation.

Preparation and page preview happen before upload. Upload creates an inactive version only. The owner then reviews the protected version preview; promotion requires a second interactive confirmation because production traffic changes at that point. When exact-version compatibility flags remain unavailable (for example, the parent runtime object is missing), the promotion prompt displays the exact candidate limitation and its required phrase acknowledges it. A documented omission inside a valid runtime object is treated as an empty array and compared with the approved config. Noninteractive invocations, wrong phrases, missing scope, failed preflight, or changed inputs stop without mutation. This mode has not been adopted as the default deployment workflow.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow upload-approved --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-run
# Review the protected uploaded-version preview and complete the preview evidence checks.
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow promote-approved --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-run
```

The generated authorization record is retained as `release/owner-authorization-<phase>-<id>.json`; the normal upload/promotion code consumes and validates it. It records the exact approved paths through the hash-bound plan and preserves existing accepted limitations. No click-through, `--yes`, test result, or preparation selection is treated as owner approval.

## Manual upload approval (legacy guarded path)

Use the account-bound `pcm-worker-deployment-authorization/v2` format and validator. Include the exact reviewed `cloudflare_account_id`. The owner-approved UPLOAD record must match the candidate package, manifest, release plan, baseline, allowlist, production version, rollback, permitted phase, approver role, and valid times. Selection or baseline acceptance is not deployment authorization. No command creates approvals or accepts `--yes` as authorization.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow upload --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file --authorization C:/Users/HP/PCM-deployment/approvals/EXACT-upload.json
```

After approval, the existing authenticated Wrangler handoff creates an inactive version. A source-hash-pinned wrapper inserts one reviewed checkpoint in memory; installed Wrangler is unchanged on disk. Before asset bodies transfer, it checks Wrangler's complete asset manifest, retained file bytes, and every actual server-requested hash/path. Any requested unchanged/unapproved path stops, even if Cloudflare needs it to repopulate its store. That requires investigation and new explicit scope; do not widen the allowlist automatically. The CLI checkpoint marker or installed source changing also stops. Wrangler cache, logs, and build output live under `release/wrangler-state`, outside both package and upload snapshot. A post-command scan rejects package mutation. No automatic promotion follows upload.

## Risk-based browser checks

Preparation derives verification scope from the exact approved asset bytes, registered source owner, candidate manifest, and dependency inventory. A user-supplied risk label or route list cannot narrow that scope. Ambiguous ownership or missing dependencies blocks scope reduction.

`LOW-RISK CONTENT` is limited to registered static route HTML whose parsed document retains the same structure and attributes and differs only in safe static text or an allowed footer link. Forms, chatbot markup, scripts, styles, title, and H1 must remain unchanged. It still requires authenticated exact HTTP response bodies and the page-level checks below. Separate owner approval for promotion remains required.

The browser artifact names its classification in the top-level `riskClassification` field and follows the candidate-bound `verificationScope` routes and checks. For `changed-content`, each applicable route row must set `changedContentObserved: true` and report the expected link destination and label, or the exact changed text. It must continue to include candidate version, manifest, route, fresh timestamp, browser environment, and hashed evidence files.

Preview validation recomputes classification from accepted baseline bytes, candidate bytes, and recorded source ownership. Evidence remains bound to the exact version UUID, manifest hash, route, timestamps, and evidence-file SHA-256. A release plan created under the full-check policy keeps that policy; it is not silently rewritten or downgraded.

## Protected preview and promotion review

Exercise the exact version-specific URL retained from the upload output using an existing protected, authenticated browser session. Do not weaken Access or create new credentials. This wrapper validates exported evidence; it does not supply a browser login or a new browser automation service. If the available protected session cannot exercise the candidate, stop. A login page, redirect, status-only check, or screenshot of another version is insufficient.

Export evidence outside the package with this shape:

```json
{
  "schema": "pcm-release-smoke/v1",
  "phase": "preview",
  "worker": "newpurely",
  "versionId": "EXACT_UPLOADED_UUID",
  "candidateManifestSha256": "EXACT_MANIFEST_SHA256",
  "riskClassification": "LOW-RISK CONTENT or HIGH-RISK FUNCTIONAL",
  "origin": "https://UUID8-newpurely.ACCOUNT.workers.dev",
  "verifiedAtUtc": "EXACT_RECENT_UTC_TIMESTAMP",
  "probes": [{
    "path": "/calgary-to-toronto-movers/",
    "url": "https://UUID8-newpurely.ACCOUNT.workers.dev/calgary-to-toronto-movers/",
    "status": 200,
    "redirected": false,
    "cloudflareAccessLogin": false,
    "bodyBase64": "ACTUAL_RESPONSE_BODY_BASE64"
  }],
  "checks": [
    {"name": "http", "status": "PASS"},
    {"name": "browser", "status": "PASS", "artifact": {"path": "ABSOLUTE_BROWSER_ARTIFACT_JSON", "sha256": "EXACT_ARTIFACT_SHA256"}}
  ]
}
```

Include probes for every policy route AND every changed file URL (for example `/calgary-to-toronto-movers/index.html`). Changed asset bodies must match candidate hashes. Each required non-HTTP check needs its own JSON artifact: `kind` equal to the check name, exact `versionId`, `candidateManifestSha256`, `origin`, `status: PASS`, and a nonempty `tests` array with all statuses PASS. Browser artifacts additionally need `routes` covering all required routes and `browserInteractionPerformed: true`. Record actual actions and assertions in each test entry. Callback/email artifacts additionally require actual `endToEndDeliveryConfirmed: true`, `deliveryReference`, and `deliveryConfirmedAtUtc`. Keep receipts sanitized and private. Those fields are evidence assertions under existing owner-controlled custody, not independent proof that a message arrived. Do not manufacture receipts or use the synthetic fixture helper for real releases.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow preview --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file --evidence C:/Users/HP/PCM-deployment/evidence/EXACT-preview.json
```

Completed HTTP and browser verification bundles are valid for up to 24 hours from the latest original checkpoint, provided the entire collection window is no longer than 24 hours. Finalizing a bundle must occur within 15 minutes of its last checkpoint. Evidence is candidate-, release-plan-, and verification-policy-bound; regenerating an artifact or changing timestamps cannot renew the underlying checkpoint window. A material change to candidate/configuration, release plan, or verification policy invalidates affected evidence. Immediately before promotion, the guarded workflow freshly verifies production identity and traffic, candidate availability, configuration, and rollback. Missing/failed behavior, failed delivery, login, or asset mismatch blocks promotion. Refreshing preview evidence archives the old preview state and changes its hash; an old promotion approval cannot authorize the new state.

### Independent source and deployment-tooling roots

Some accepted releases bind route source files in a source checkout while guarded deployment operations run from a separate approved tooling checkout. Do not copy files between these roots. The immutable workflow and release plan must already contain the exact route-source and reproducibility-test paths and SHA-256 references. After confirming the source checkout's approved branch and commit from the release authorization, record the separate root with:

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow bind-source-root `
  --run-dir ABS_RELEASE_RUN `
  --source-root ABS_APPROVED_SOURCE_CHECKOUT `
  --approved-source-commit APPROVED_SOURCE_COMMIT_SHA40 `
  --approved-source-branch APPROVED_SOURCE_BRANCH
```

The command verifies each declared source and reproducibility test at its exact referenced path and hash, confirms the canonical source Git root, clean status, branch and commit, and binds the current tooling root and commit. Unsafe paths, symlinks, missing/conflicting references, uncommitted changes and mismatched identities fail closed. The immutable `independent-source-root-binding.json` is then bound into the preview release state, so later preview and promotion checks revalidate both roots. Releases where source and tooling share one checkout retain the existing same-root validation path and do not need this binding.

#### Owner-approved tooling-root successors

For a release that already has an immutable `independent-source-root-binding.json`, never edit or replace that file. A later authorized tooling revision may be added as an append-only chain under `release/tooling-root-successors/`. First inspect the exact proposal with `workflow tooling-successor-challenge --run-dir ABS_RELEASE_RUN`. It verifies the original source-root record and hashes, the clean canonical current checkout, common Git history, descendant commit identity, and the complete Git diff. The output includes the sequence, previous and successor roots (path, branch, full commit), source-file count, changed path/status inventory, patch SHA-256, proposal SHA-256, and exact approval challenge.

After the owner reviews the exact commit and diff, bind it with:

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow bind-tooling-successor `
  --run-dir ABS_RELEASE_RUN `
  --approval-text 'EXACT_CHALLENGE_FROM_TOOLING_SUCCESSOR_CHALLENGE' `
  --approver 'Business Owner'
```

The command appends a hash-linked successor record and a separate owner authorization record using create-only writes. Each authorization binds the release-plan and workflow hashes, previous binding hash, source root and inventory, successor path/branch/full commit, exact Git diff digest and changed-path list. Successors must descend from the prior bound commit in the same Git object history; each checkout must be canonical, clean and independently identified. A later tooling update requires its own owner approval and successor record. Historical bindings are retained, and validation rejects changed records, gaps, forks, unapproved commits, source changes, invalid paths, and checkout substitution. This mechanism does not alter the candidate, release plan, source files, baseline, or production. A successor record is not a release-stage approval; confirmation, baseline acceptance, and closeout remain separate.

The protected preview collector writes `preview-checkpoints.json` in the evidence output directory. It atomically records each completed HTTP, browser, redirect, and manual desktop/mobile layout check, binding its result and screenshot hashes to the candidate manifest, uploaded Worker version, revalidated release-state hash, route, viewport, and phase. To resume after interruption, rerun the same collector command with the same run, version, manifest, and evidence output directory. The collector validates saved evidence and resumes at the first missing or stale check; changed or mismatched records and screenshots block resume. It does not generate final browser or smoke evidence until every required check has passed.

**Owner-approved overlay geometry criterion (2026-12-10).** On desktop and mobile pages, geometric overlap involving the intentional sticky estimate bar, chat button, or Call button is not a layout failure by itself. Continue to fail on horizontal overflow, missing headings, unrelated layout defects, inaccessible or nonfunctional controls, and failed navigation/form/chat checks. No screenshot comparison or geometric measurement is required solely to re-prove these approved overlay overlaps. The collector may reassess an existing failed desktop or mobile layout checkpoint only when every retained review note is a clearly positive PASS annotation or describes only the approved overlay geometry; it retains the original FAIL record and screenshot hashes inside the hash-bound reassessment record and preserves the original observation time. Mixed findings, functional/accessibility impact, stale evidence, or any other failure continue to block.

Each route's browser checks start at 1440 by 900 before navigation and other interactions; mobile review is then performed at 390 by 844. Completed manual layout reviews are not repeated when their checkpoint and screenshot remain valid. Evidence directories created by earlier collector versions without `preview-checkpoints.json` remain historical and are not imported; preserve them and select a new output directory for checkpointed collection.

The legacy path requires a separate PROMOTE owner approval. It binds the exact uploaded UUID, 100% traffic, expected current production, immediate rollback, release-state hash, plan/manifest/baseline/allowlist hashes, scope and expiry. When the API omits exact-version flags, the existing additional `uploaded-version-compatibility-flags-unavailable` acknowledgement must explicitly name that candidate UUID. Historical acceptance cannot supply this acknowledgement. The opt-in interactive path collects the same phase-specific authorization at the terminal instead of requiring a manually created file.

For `upload-approved` and `promote-approved`, launch the command directly from the visible PowerShell terminal attached to the active Codex task. Do not launch it through a detached `exec`/`exec_command` session, background job, or a different terminal window: the approval prompt reads only from the process's own stdin, so typing into another PowerShell window will execute the phrase as a shell command and will not authorize the waiting process. Confirm that the candidate details and exact approval phrase are visible in that same terminal before entering anything. Type the phrase and business-owner name there yourself. If the prompt is not visible in the attached terminal, cancel the waiting process through its original session control and verify it exited before retrying; never start a second approval process while the first is still running.

### Recovering local state for an already uploaded version

If an upload succeeded but local release-state recording failed, use `workflow recover --run-dir DIR --authorization APPROVAL.json --version-id UUID` with the exact version ID from retained upload output. Recovery checks the unchanged plan, package, approval, requested asset paths, current production allocation, and exact version configuration using read-only Cloudflare calls. It writes a separate recovery verification record and creates `release-state.json` only when all required checks pass. The earlier failed verification record is preserved. If recovery has already completed, repeating the command returns the existing state without writing, uploading, or promoting. Do not use `workflow upload` to recover an existing Cloudflare version.

### Revalidate an already uploaded inactive version

If a prepared workflow contains the original SHA-256 for `worker-redirect.test.mjs` (`735a753d…575692`) and the checked-in test now has the exact owner-approved SHA-256 (`b16356e8…e276c07`), run `workflow reconcile-approved-test --run-dir DIR` before revalidation. This exceptional operation accepts only that one exact path and hash pair, requires the retained inactive Toronto candidate and original upload records, verifies every other prepared fingerprint unchanged, and reruns the updated redirect test against the retained package. It writes a separate hash-bound reconciliation record and test result without rewriting the original workflow, release plan, upload authorization, or historical verification. Any other changed fingerprint remains blocked. Subsequent revalidation, preview, promotion, production confirmation, baseline acceptance, and closeout validate and retain the reconciliation reference; it does not grant upload or promotion authorization.

Use `workflow revalidate-upload --run-dir DIR --version-id UUID` only when an existing uploaded version needs fresh exact-version verification. This operation does not replay the upload approval and never uploads, promotes, or changes Cloudflare. It checks the exact inactive version and current production baseline, validates the retained candidate manifest and release plan, original upload authorization and output, and both asset-request and asset-upload evidence. It preserves the original release state and historical verification result, then writes separate dated verification and hash-bound revalidation records. The new state is atomically created and read back; a lock prevents concurrent guarded readers or writers during the operation. Production identity, traffic, accepted baseline selection, plan, candidate, and original records are checked again immediately before the state commit.

If a prior revalidation wrote `release-state-revalidated.json` and its complete records but reported a final guarded read-back error, rerun the same `workflow revalidate-upload` command after resolving the reported validation defect. When a revalidated state already exists, the command performs a read-only guarded validation of that state and returns it; it does not repeat Cloudflare reads or overwrite evidence. Invalid or incomplete records remain blocked.

Revalidation changes the selected release-state hash. Any earlier preview and promotion authorization remain preserved for audit but are superseded. Collect a fresh protected preview, then obtain a separate PROMOTE authorization against the new preview state. If revalidation reports `INCOMPLETE`, retain the limitation and use the existing exact-version promotion acknowledgment; a `MISMATCH` blocks. Normal guarded upload and promotion requirements remain unchanged.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow revalidate-upload --run-dir C:/Users/HP/PCM-deployment/runs/EXACT-run --version-id UUID
```

The command requires the normal authenticated read-only Cloudflare verifier and exact-version readback access. Preserve its output and all write-once evidence files. If interrupted, inspect the lock and output artifacts before retrying; do not remove a lock or overwrite a partial record by hand.

When the exact-version API response cannot establish compatibility flags (including an absent or malformed `resources.script_runtime` parent), recovery records `UPLOADED_INCOMPLETE_NOT_PROMOTED`; the limitation remains visible and requires the existing separate promotion review and exact-version acknowledgment. A valid runtime object with the field omitted follows the documented empty-array interpretation and passes only when the expected array is empty.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow promote --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file --authorization C:/Users/HP/PCM-deployment/approvals/EXACT-promote.json
```

## Confirm, retain rollback, draft only

After approved promotion, version/traffic metadata verification runs immediately. Behavioral verification remains pending until `confirm`. Supply fresh production smoke evidence with phase `production` and origin `https://purelycanadianmovers.com`, bound to the same candidate. All applicable tests and actual delivery requirements remain in force.

The existing evidence collector supports both phases. For production, it first verifies the retained `PROMOTED_VERIFIED` record and its promotion-authorization hash, then visits the public production URLs. HTTP response bodies for changed assets must match the approved manifest; HTTP status alone is insufficient. Browser, estimate GET handoff, chatbot input, desktop/mobile layout, and console checks are collected by the same implementation used for preview. The safe estimate handoff is a GET to `/contact/`; form mutations and chatbot message sends remain blocked. Use an isolated browser session with one tab already at the exact first public route when connecting over CDP. Do not reuse preview artifacts as production evidence.

```powershell
node tools/deployment-preflight/collect-preview-evidence.mjs --phase production --run-dir C:/Users/HP/PCM-deployment/runs/calgary-montreal-final-approved-20261019-v2 --output-dir C:/Users/HP/PCM-deployment/evidence/calgary-montreal-86d23937-production-20261019 --version-id 86d23937-87d7-4035-b70e-d61dd894a91f --manifest-sha256 ab3c4cc2c8e1a0b0f10f1ef3bbcb5b9eb7f7dd8f07a6f2f0a916b26e0f1a5af3 --cdp-endpoint http://127.0.0.1:9222
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow confirm --run-dir C:/Users/HP/PCM-deployment/runs/calgary-montreal-final-approved-20261019-v2 --evidence C:/Users/HP/PCM-deployment/evidence/calgary-montreal-86d23937-production-20261019/production-evidence.json
```

Run these commands under the authorized Windows HP account. In the dedicated Chrome window, navigate manually to the first route printed by the collector (the first route in the release plan, at the public production origin), keep exactly one tab and one window, then run the collector. Complete its visible desktop/mobile owner review prompts only after examining each saved screenshot. `workflow confirm` performs fresh authenticated Cloudflare checks and independent production changed-asset checks; complete downstream steps within the bounded 24-hour bundle window. The entire collection window is also capped at 24 hours and finalization must occur within 15 minutes of the last checkpoint. Preserve original timestamps; artifact regeneration cannot renew evidence. If any production bytes, browser assertions, promotion binding, or fresh Cloudflare checks fail, stop and preserve the failure evidence. Confirmation writes only the existing baseline draft; it does not change traffic or accept the draft.

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow confirm --run-dir C:/Users/HP/PCM-deployment/runs/review-one-file --evidence C:/Users/HP/PCM-deployment/evidence/EXACT-production.json
```

Confirmation rechecks version/100% traffic, configuration, bindings, source ETag against uploaded-version evidence, redirects, fresh rollback identity, production behavior, and independently fetched public changed-asset bytes. Only then does the existing recorder produce `new-baseline-draft`. Acceptance stays DRAFT. Selection and the accepted predecessor remain unchanged until separate owner acceptance. Retained inventory is local evidence, not a native Cloudflare asset inventory. Exact-version flags may remain unavailable. A successful partial test never clears unrelated baseline limitations.

On production failure, evidence is saved, no baseline is adopted, and no automatic rollback occurs. Use only the existing separate ROLLBACK authorization/process after explicit approval. The immediate rollback is production before upload; the earlier fallback stays historical. Metadata success alone is not full behavioral verification.

## Restart rules

Rerun a successful preparation with identical inputs to reuse its package and local checks; the output labels verification as historical. `verify` always writes new evidence. Successful upload and promotion resumes report the saved result without repeating mutations. Preview can reuse identical evidence or archive/replace it with fresh evidence and require new approval. Confirmation resumes explicitly report historical confirmation. Subsequent stages recheck pinned inputs, full package inventory, and selection custody.

Incomplete or uncertain mutation attempts stop on their retained write-once records. Inspect actual Cloudflare state read-only before deciding a recovery; do not delete records, blindly retry upload/promotion, or manufacture a successful receipt. A changed candidate or selection needs a new run and new approvals. A partially prepared directory is retained for diagnosis; use a new directory after correcting the cause.

Asset reuse is supported: a hash-bound checkpoint receipt records actual requested paths, including an empty list when Cloudflare already has the approved bytes. The draft recorder uses that receipt rather than requiring invented upload log lines. Historical releases without that receipt keep their original stricter log checks.

Step 4B validated these paths with mocks and synthetic browser/delivery artifacts only. Step 5A corrected the CLI module-evaluation cycle and replaced literal title matching with [parse5 document parsing](https://parse5.js.org/functions/parse5.parse.html). Install the tools' locked dependencies as described in README.md. Titles may have valid attributes, but must be unique, nonblank, closed, and in the document head. Comments, scripts, SVG titles and inert template contents cannot supply the document title. Existing referenced-asset and JavaScript checks remain active.

Step 5A's real prepare-only run is retained at `C:/Users/HP/PCM-deployment/runs/step5a-20261015-prepare-only/REPORT.md`. It uses the same isolated Calgary-to-Toronto comment change, the explicit accepted selection, and authenticated read-only production evidence. The documented CLI now runs prepare/verify/report directly. No parser-only workaround is needed. Failed or incomplete evidence remains visible; neither rerunning verification nor this documentation grants upload approval. Real protected preview, installed Wrangler transport, and end-to-end production behavior remain untested. No upload, version creation, promotion, rollback, or traffic change is authorized by this document.

## Step 6B account binding and explicit browser evidence

The non-secret deployment-account.json identifies the intended Worker/account. New plans bind its ID, path and exact hash. Authenticated preflight evidence must show the same account, Worker, production UUID and 100% traffic. Conflicting account/environment/API-base overrides or Worker account_id configuration stop the workflow. Wrangler receives the exact reviewed account in its child environment through the existing Credential Manager handoff. No account is selected by counting token-accessible accounts.

Old plans without account binding are historical only. They cannot upload/promote/rollback under the new gate. Do not rewrite them or reuse v1 approvals. Prepare a fresh run, review the new plan hash and use a separate v2 approval for the exact account/candidate/action. Baseline owner acceptance is unchanged and is still required.

The browser artifact must include `verifiedAtUtc`, `browserEnvironment` (browser, version, platform), and nonempty `evidenceFiles` references (absolute path plus SHA-256). The route assignment determines the exact required check names. Standard routes retain `page-title`, `page-h1`, `navigation`, `estimate-form`, `chatbot-input`, `desktop-layout`, `mobile-layout`, and `console-errors`. The registered static GCVL agent route uses `estimate-cta-navigation` in place of `estimate-form`; it requires a visible, enabled estimate link to the exact same-origin `/contact/`, an actual click and GET navigation with HTTP 200, and restoration to the agent route. It does not submit a form or transmit estimate/customer values. All routes retain desktop and mobile layout checks. Estimate forms on other routes keep their existing validation and safe handoff requirements. Every row needs route, exact tested URL, status PASS, versionId, candidateManifestSha256, verifiedAtUtc, browserEnvironment and evidenceFiles. Every referenced file must exist outside the immutable package and match its hash. Stale, failed, duplicate, absent or mismatched evidence stops promotion.

page-title/page-h1 rows need actual text matching captured candidate HTML. Navigation needs navigationSucceeded=true and a same-origin destinationUrl. Estimate interaction needs interactionPerformed=true and validationObserved=true. Chatbot needs opened=true and textInputAccepted=true. Layout checks need viewport width/height and an empty blockingDefects array (desktop width at least 1024; mobile width 1–480). Console check needs an empty materialErrors array. Route responses with a recorded file must also match its candidate hash. These are evidence requirements for real browser observations, not instructions to fill in PASS assertions without running tests.

All non-HTTP feature artifacts need the same timestamp/environment/hash-bound evidence context. Their individual test rows also bind candidate, tested URL, time, environment and evidence files. Estimate form changes require a separate submission artifact bound to observed candidate GET handoffs and responses. Callback/email artifacts additionally require separate deliveryReceipts references with exact file hashes, endToEndDeliveryConfirmed=true, deliveryReference and fresh deliveryConfirmedAtUtc. Browser interaction is not delivery proof. Do not submit real customer data or generate delivery claims merely to fill an artifact.

## Owner Access login boundary

Read-only browser inspection reached the existing version URL and displayed “Log in to PCM - Private Callback Preview” with a Cloudflare sign-in option. The existing URL is https://8ebe5cd0-newpurely.edwardkita.workers.dev/calgary-to-toronto-movers/. An empty Access API listing does not mean this protection is absent.

The owner must open that version URL in the browser that will perform testing, choose Cloudflare, complete the existing Cloudflare sign-in/MFA flow, and return to the version URL. Confirm it shows the route rather than the login page. If denied, stop and have the authorized administrator inspect the existing Access policy. No credential, new policy, bypass, public preview or security change is needed or authorized here. No owner login or candidate browser smoke test was performed in Step 6B. After a future separately approved upload, repeat this check for that exact new version URL and collect real test evidence.


## Toronto release lessons and tooling integration status (2026-11-27; historical pre-Halifax assessment)

The last accepted production record at administrative closure was `newpurely` version 1004, UUID `2e67b367-f395-4b5c-8376-97c47bc172dc`, deployment `572f40d1-2431-4071-9e43-7ef0ae0b33f3`, at 100% traffic; immediate rollback was version 1003. Manifest SHA-256: `a8418cf7f69cd7bb74e8fff477215bca5f932ff25422767718054d1a91646710`. These are dated historical values, not defaults. Always validate the current central selection and independently verify actual live production before starting a release.

The approved tooling corrections through `896ace1510568cbe178221383475ffe8476a2b6b` on the `codex/worker-feature-inference-fix` ref provide Worker-inclusive scope, diff-based feature classification, strict compatibility-flags interpretation, recovered baseline eligibility, uploaded-version revalidation, exact approved test fingerprint reconciliation, protected redirects and production confirmation, durable hash-bound preview checkpoints, viewport/navigation diagnostics, rendered title checking, progressive form validation, navigation evidence validation, post-promotion recovery and correct rollback identity. The Toronto regression and fixture lifecycle suites were reported passing during approval; this note does not claim a fresh run.

The permanent `codex/prerender-current-main` checkout remains dirty at `f8b1b3fb0935dd9adc6830f37a388a280f47a001`; do not modify or use it for this release workflow. The clean consolidation worktree at `C:\Users\HP\.codex\worktrees\pcm-toronto-consolidation\New project`, branch `codex/pcm-deployment-consolidation`, contains the approved tooling sequence through `896ace1510568cbe178221383475ffe8476a2b6b`, the Toronto source commit `bc789d44a1174d2563e280bae6c2f54331d1265b`, and the updated deployment documents. This was the recommended local environment at the time; it is superseded by the permanent repository and Phase 5 entry point as the routine execution root. Regression results in this worktree: 373 passed, 0 failed, 3 documented candidate-dependent skips; production-verifier suite: 28 passed. Fresh production verification passed all eight checks for accepted version 1004. The retained package matches all 364 manifest entries. Repository source does not yet match the complete production package: 188 payload files differ by content/bytes, five paths are missing, and one sitemap differs only in trailing newline bytes. The sitemap still contains the same 143 unique URLs with the Toronto alternate absent and primary retained. Complete source reconciliation is not established, and this source checkout is not ready for Halifax candidate preparation. The prior `pcm-clean-recovery-tooling` checkout at `0783a352c14812adfd1469c350e65c98073e0b2a` is stale for Worker-inclusive releases; always verify checkout path, branch, HEAD, status, ancestry, and required files before use.

When a release binds source fingerprints, separate branches in the same physical directory are not isolation. Reconcile website sources in a distinct physical worktree, preserve exact deployed payload bytes, and keep all files referenced by active workflow fingerprints unchanged through closeout. Toronto's authorized finalizer change caused an administrative fingerprint block despite no production risk; the existing redirect-test reconciliation only handles its one exact approved path/hash pair. Do not generalize it or manually change recorded fingerprints.

## Ottawa preventive workflow checks (2026-11-28)

The preview collector and downstream smoke validator use the same exact runtime-title expectation. For `/ottawa-long-distance-movers/` with the accepted static title `Ottawa Long-Distance Movers | Cross-Canada Moving`, the expected rendered title is `Long Distance Movers To & From Ottawa | Purely Canadian Movers`. This exact mapping was checked against the version 1005 runtime bundle; all other route/title pairs remain strict.

`workflow promote-approved` performs a read-only `READY_FOR_OWNER_APPROVAL` check before displaying the interactive PROMOTE authorization challenge. It verifies the release plan and state, candidate manifest and allowlist, prepared evidence fingerprints, account binding, accepted current selection, preview evidence and freshness, fresh production identity and traffic, immediate rollback, uploaded Worker configuration, and the promotion-authorization slot. Readiness does not create authorization or change Cloudflare traffic. The promotion path repeats the relevant checks after the owner approval to detect intervening changes. An existing expired authorization remains immutable and must be handled by the existing guarded archive operation; readiness never deletes or replaces it.

Baseline acceptance displays the challenge from the hash-verified and validated baseline draft's actual limitation IDs. The acceptance operation still independently validates the same draft and approval phrase; a displayed phrase does not reduce any acceptance requirement.

Before involving the owner, execute the actual guarded entry point with the actual candidate, manifest, plan, workflow, release state and retained evidence. Validate downstream evidence assembly and every current fingerprint together, and report all offline blockers. New collection uses unique evidence paths; checkpoint resume reuses the same directory. Preserve valid completed checks, enforce the bounded 24-hour collection and evidence windows, require finalization within 15 minutes of the last checkpoint, and do not alter timestamps. Immediately before promotion, the guarded workflow independently refreshes production identity/traffic, candidate availability/configuration, and rollback evidence.

Keep preparation, upload authorization, protected preview acceptance, promotion authorization, production confirmation, baseline acceptance, source reconciliation and automated closeout distinct. After a promotion error, verify actual live production first and use only supported recovery. Never infer rollback, repeat upload/promotion, or treat administrative closure as automated `FULLY_VERIFIED_AND_CLOSED` status. Final guarded closeout requires accepted baseline reconciliation and fresh post-acceptance production verification.

## Halifax closeout lessons (2026-11-28)

The Halifax release closed through the normal guarded sequence after production smoke, confirmation, baseline acceptance, and a fresh post-acceptance verifier. Its accepted record is Worker **newpurely** version 1005, deployment 7e9c9d13-16ee-4079-8080-d63e1465f471, 100% traffic, candidate manifest 414103d08bf8e301c08987e38ceca0f7d99966510b1fa33ada766cde15de6c52, accepted baseline SHA-256 d6eeda21067d693608b32f595c197401b64dde4202af2051cccc90c669cc1ff0. These are dated release facts only; current selection and production must be revalidated each run. The accepted limitation remains historical-asset-inventory-owner-attested; compatibility flags were verified as PASS.

Keep the post-promotion sequence strict: production smoke → workflow confirm → interactive baseline acceptance → fresh verifier and workflow closeout → source reconciliation in an isolated physical worktree → tooling/documentation consolidation in another worktree. No active release-bound source or tooling fingerprint may change before guarded closeout.

The preventive follow-ups recorded during Halifax closeout are implemented in the isolated Ottawa tooling correction documented above: draft-derived baseline approval wording, exact route-specific title expectations, pre-prompt promotion readiness with post-approval rechecks, and schema-safe PowerShell guidance. No website or release-state files were changed by that tooling work.

## Ottawa post-closeout browser and command reliability (2026-11-28)

Ottawa release 1 was formally guarded-closed on production version `01267139-2f89-4f62-9ce3-b07a9c997f3f`, deployment `2a23f380-8c35-4a5e-8af2-4d1f2c18c40f`, at 100% traffic. Its accepted manifest is `640b9c1c6750d4d87e698b21ef10174b0d485b1b4055f3eac2c37345b0a9ccfe`; its accepted baseline SHA-256 is `aedb78c1c6e0d4f49474092d9ab1cad4406a5a931c928e4e6fdec479dc66ef9c`. These are release records, not current-state shortcuts: later releases must read the current selection and fresh production verifier.

During Ottawa production smoke, direct CDP reported the correct page URL while Playwright returned an empty `page.url()`. A controlled restart of the existing dedicated Chrome profile with `--disable-features=Prerender2,SpeculationRulesPrerender2` restored successful collection. This observed recovery does not establish the precise underlying cause. The collector waits for exact Playwright URL and expected runtime-title readiness, reports empty, missing, malformed and thrown URL states, and includes frame/evaluate observations only as diagnostic context. It never treats raw CDP or frame metadata as route identity. Protected-preview origin is read from the retained release state's `previewUrl`, and the path comes from the release plan.

Use the version-controlled `tools/deployment-preflight/launch-dedicated-chrome.ps1` with the established profile at `C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222`. It identifies the dedicated Chrome root by its exact user-data directory; explicit `-Restart` closes that profile's process tree, including background processes that outlive the window, and refuses to terminate an unowned process on port 9222. New launches use the recovery flags. Do not create profiles or copy browser credentials.

The launcher supports Windows PowerShell 5.1 and does not require PowerShell 7. A controlled `-Restart` stops only the dedicated process tree and then starts Chrome again. The regression suite invokes its `-SelfTest` through the actual `powershell.exe` runtime. The self-test covers scalar-safe empty process results, zero/one/multiple dedicated-profile process trees, unrelated Chrome exclusion, recovery flags, CDP occupied/unavailable decisions and restart-to-launch transition, and deriving the exact preview start URL from retained release state. An invalid or unattributed CDP listener blocks safely.

When emitting an owner command, obtain the full tooling commit from `git rev-parse HEAD` and verify exactly 40 hexadecimal characters before including it. Reuse the exact preview URL derived from retained release state and plan; never infer a hostname from a Worker UUID. Keep the same evidence directory only for a supported hash-bound checkpoint resume. The three historically documented candidate-dependent test skips and seven unrelated website source-level failures remain documented and deferred; do not hide them or use their absence from a tooling-only test run as evidence of website-source reconciliation.

## Independent route migration maintenance

1. Establish the route-specific data source, template and one authoritative full-page writer; register the route and evidence in the supported ownership snapshot.
2. Generate only the target route through its independently executable builder.
3. Review destination-content accuracy, including origin/destination direction, provincial taxes, landmarks, language and provincial administrative requirements, and reference freshness.
4. Reconcile the route ownership registry and supported snapshot, including static rendering and reviewed dependencies.
5. Execute the registered reproducibility and route-function tests against isolated output; bind source/test hashes in the candidate workflow.
6. Begin the candidate from the exact currently accepted production package; overlay only the approved route output.
7. Establish the exact changed inventory and review script, stylesheet, navigation, form and runtime dependencies. Unknown or shared effects remain blocked.
8. Complete normal fresh production, protected-preview and production verification as required by the guarded release plan, including inherited checks.
9. Do not promote, accept a baseline or change selection without the separate required owner authorization.

## Dedicated 25-route hero image-reference repair eligibility

The explicit approved-hero-image-reference-repair release type is a narrowly scoped exception for the owner-approved repair of the failed Manus hero image and brightness correction. It binds the exact accepted baseline SHA-256, the 25 approved route paths and registered owners, the retired image URL and filename, the replacement URL, the accepted replacement asset SHA-256, and the exact homepage-matched hero treatment: remove `opacity-25`, use `bg-cover bg-center bg-no-repeat`, apply the approved horizontal gradient, and add one approved bottom gradient. The expanded rule also binds `site-copy/assets/index-CNBNs70h.js` to its accepted SHA-256 and length, requires exactly 24 substitutions of the failed URL, 24 image-class changes, 24 route horizontal-gradient changes, and 24 route bottom-gradient insertions, and binds the resulting bundle hash and length. The homepage and network-page gradients already present in the bundle are preserved byte-for-byte. Because the application bundle is minified to a single line, only this exact hash-bound bundle transformation is excluded from generic line-based estimate/callback feature inference; any different bundle bytes use the ordinary inference path and fail the dedicated eligibility check. This does not change the general limited-baseline classifier: the ordinary assessment remains BLOCKED and retained. The workflow automatically runs and hash-binds the eligibility regression test and policy module. It checks the complete 364-file package, requiring exactly 25 changed HTML pages, one changed JavaScript bundle, and 338 unchanged files. Each HTML file must equal its accepted predecessor bytes except for the exact failed-image URL substitution and approved hero-style transformations; the bundle must equal its accepted bytes except for the 24 exact image URL and approved hero-style transformations. It also checks replacement-asset bytes and rejects any remaining retired filename reference anywhere in the candidate package.

The ordinary limited-baseline classifier remains unchanged and its BLOCKED assessment is retained in both workflow and release-plan evidence. Preparation proceeds only when that classifier remains BLOCKED and the dedicated policy independently returns PASS. The dedicated rule is available only through normal preparation with the exact release type; imported candidates and ordinary or unknown release types cannot select it. This exception does not change request collection, the smoke verifier, browser or HTTP requirements, GCVL verification, rollback checks, or either inherited baseline limitation. It authorizes neither upload nor promotion nor baseline acceptance.`n

### Working-byte and evidence policy

The reviewed PowerShell entry point verifies the Git blob identity of the
builtin-only bootstrap module before importing it. That module verifies the
entire tracked Git tree, including deployment-verifier PowerShell files,
route generators, finalizers, shared data, tests, configuration and source.
The inventory is the sorted list of regular HEAD paths, Git blob IDs and SHA-256
hashes of verified canonical bytes. The preparation record retains the inventory
and its SHA-256. Enumerate exact paths with git ls-tree -r HEAD.

Protected working files must equal Git blob bytes or the exact CRLF expansion
permitted by effective Git attributes and core.autocrlf/core.eol. Explicit
-text and eol=lf prohibit CRLF substitution. Mixed endings, filters, ident
expansion, working-tree encodings, links, untracked files, ignored files outside
the approved parser dependency directory and unsafe index flags stop validation.
The two installed parser package trees are checked against SHA-256 inventories
derived from the lockfile's SHA-512-verified tarballs. A changed dependency
requires a separately reviewed pin update.

The same checks apply to managed source worktrees. Revalidation occurs before
local source tests, preflight and guarded operations. The accepted baseline is
re-inspected against its complete file inventory and its package fingerprint is
recomputed. Preview status requires the existing smoke validator, including
candidate, version, checkpoint and freshness checks. Summary limitations are
reconciled with the validated release plan or zero-change preflight.

Publication uses a same-volume hard link to a fully written and flushed temporary
file. The destination must not exist. Unsupported filesystems fail closed with
no rename fallback. Interrupted locks and partial records remain for inspection.
Shared consequential-operation locking remains a Phase 8 requirement.

The reviewed entry point, Git object store, installed Node/Git/PowerShell and
local OS are trust anchors. A privileged writer or replacement of both the
trusted entry point and its Git history is outside this protection. Checks
cannot prevent a writer changing files after validation and before use.
Retain filesystem access controls and independently review changes to the
entry point, bootstrap, pins and verifier. Existing Wrangler plan and upload
guards remain in force.

Node preload and module-search overrides (NODE_OPTIONS and NODE_PATH) must be unset for guarded execution.


## Phase 7 unified candidate verification

Use the permanent Windows PowerShell entry point with a full candidate ID.
The default reads retained evidence only and makes no network requests or
release-state changes.

```powershell
$entry = 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1'
& $entry -Action check -RunnerArguments @('--candidate-id', $candidateId)
& $entry -Action check -RunnerArguments @('--candidate-id', $candidateId, '--format', 'json')
& $entry -Action check -RunnerArguments @('--candidate-id', $candidateId, '--live', 'true')
```

The last command explicitly requests fresh authenticated GET-only checks.
It can create a new uniquely named evidence directory under
PCM-deployment/evidence/phase7-checks. Delegated preflight and production
verifiers write their normal evidence there. Production byte probes also use
GET. Existing evidence, candidate payloads and release state are unchanged.
No check generates or consumes an approval. No upload, promotion, rollback
or baseline acceptance is performed. Use the existing separate guarded
approval workflows for consequential operations.

The lifecycle determines the stage. An explicit --stage may select the current
stage or BEFORE_UPLOAD from PREPARED, or BEFORE_PROMOTION from
PREVIEW_VERIFIED. With --live true those two stages are selected automatically
for prepared and preview-verified candidates. A retained-only report cannot
satisfy a mandatory live check. Unknown, locked or uncertain states fail closed.
Completed, rolled-back and superseded candidates can be inspected against their
original bound baseline and retained evidence. Historical validity does not
grant current eligibility. Changed tooling makes an active candidate stale.
An incomplete upload remains ineligible until
the existing guarded recovery or revalidation procedure resolves its state.

### Mandatory checks by stage

All stages require candidate identity, package integrity, baseline integrity,
signed ownership authority, tooling integrity, source integrity and local tests.
The following checks are added to that common set.

| Stage | Additional mandatory checks |
| --- | --- |
| PREPARED, NO_CHANGES | None |
| BEFORE_UPLOAD | Production preflight, account binding, rollback availability |
| UPLOADED | Uploaded version, release-plan binding, uploaded configuration |
| UPLOADED_INCOMPLETE | Uploaded checks and release-state reconciliation |
| PREVIEW_VERIFIED | Uploaded checks, protected preview, smoke evidence |
| BEFORE_PROMOTION | Preview-verified checks, fresh production preflight, account binding, live uploaded version, rollback availability |
| PRODUCTION_PENDING | Uploaded checks, post-promotion state, live production, rollback availability |
| PRODUCTION_CONFIRMED | Uploaded checks, post-promotion state, production verification, production confirmation, production smoke, public byte checks, rollback evidence |
| CLOSED | Production-confirmed checks, baseline acceptance, closeout record |
| ROLLED_BACK | Verified rollback record |

The existing risk-derived smoke policy and validators determine required
browser and HTTP evidence. Ambiguous or functional changes retain the
conservative policy. Smoke validation retains the bounded collection,
finalization, clock-skew and bundle-age rules. Authenticated production
evidence must be fresh within five minutes. Historical asset inventory
attestation remains an accepted limitation where applicable.

### Report and exit codes

JSON uses schema pcm-candidate-verification/v1. It includes candidateId,
preparationId, stage, result, technicalEligibility, authorization, mode,
nextPermittedAction, mandatoryChecks, contextualChecks, acceptedLimitations,
evidence and exitCode. Evidence references contain a source label, SHA-256,
observedAtUtc and ageSeconds when known. Check outcomes are PASS, FAIL, STALE,
UNAVAILABLE and INAPPLICABLE. An inapplicable check requires a stated policy
justification and cannot satisfy a mandatory check. Authorization is always
NOT_EVALUATED. A technical review result confers no permission.

| Result | Exit | Meaning |
| --- | --- | --- |
| PASS | 0 | All mandatory checks passed |
| PASS_WITH_ACCEPTED_LIMITATIONS | 0 | All mandatory checks passed with recorded accepted limitations |
| FAIL | 1 | A check failed |
| BLOCKED | 2 | State, schema, selection or evidence consistency could not be trusted |
| INCOMPLETE | 3 | Mandatory evidence is unavailable or inapplicable |
| STALE | 4 | Mandatory evidence is stale |

Structural blocking takes precedence, followed by mandatory failure, mandatory
staleness, then missing or inapplicable mandatory evidence. A contextual
failure also prevents success. Accepted limitations never override a failed
mandatory check. Validation and byte snapshots are reused only during one
invocation; watched files and directory membership are rechecked before the
report is returned. The report is not a release-state authority. Consequential
operations still require their own fresh checks and separate owner approvals.
Shared consequential-operation locking remains a Phase 8 requirement.

Uploaded-stage checks also validate the retained upload approval's original
scope and recorded time, the upload output, asset verification and the complete
staged payload. Older records without a verifiable upload timestamp or bound
receipts remain inspectable but cannot establish eligibility through check.

Post-promotion checks also validate the retained promotion approval scope,
release-state binding and successful Wrangler output. The original promotion
record does not independently timestamp the operation. Live production
verification is required for a current production result.

### Historical inspection and recovery boundaries

The check validates the original preparation, baseline, acceptance and retained
release records under supported schemas. It reports historical validity and
current baseline/tooling identity separately. Closed, rolled-back and
superseded candidates remain ineligible for further release operations. Historical
inspection does not execute the historical tooling or collect live evidence.
Incomplete historical bindings remain incomplete. The existing guarded recovery
procedures govern uncertain operations. Orphaned output, staging, authorization,
receipt, confirmation and closeout artifacts block a new preparation-stage action.

Retained rollback evidence is checked against the original release context,
authorization window, both version observations, output and configuration.
Historical approval expiry is evaluated at the recorded operation time. It grants
no permission for another operation. Retained production evidence must satisfy
the applicable production verification contract. The report's authorization is
always NOT_EVALUATED, with an explicit authorization notice in both formats.
INAPPLICABLE is limited to an explicitly registered contextual policy and its
allowed stages and limitation. Mandatory evidence cannot be waived this way.

### Snapshot and executable boundaries

The candidate tree is inventoried before stage derivation. Watched file bytes
and directory membership are checked again before returning a result. Current
source, tooling, Git and dependency identities and baseline selection are
rechecked for current eligibility. A changed snapshot fails closed. These checks
cannot prevent changes after the final read. Phase 8 must introduce shared locks
for consequential operations and revalidate immediately before each operation.

Live check execution pins the repository verifier script and module to the
validated checkout, uses the fixed Windows PowerShell location, and validates
the plan-pinned Wrangler bundle before credential handoff. The fixed version-view
bootstrap accepts built-in Node modules only. An incompatible bundle fails
closed. Windows, Node, Git and the reviewed checkout remain trust anchors.
No owner key is needed for inspection. Protected filesystem access and review
of changes to the guard and verifier remain necessary.


## Phase 8 shared operation control

The guarded operations use the canonical permanent deployment root and the
account/Worker scope under `operation-control`. The local lock covers final
validation, authorization consumption, execution, verification and authoritative
publication. Existing narrower locks are acquired only inside the shared boundary.
The coordinator never treats a Phase 7 check as authorization.

Operation records are create-only. The reservation binds the owner nonce,
process identity and release. Intent precedes the effect marker, and the
authorization ledger prevents reuse. Result and event hashes are checked when
looking for unresolved operations. A missing lock does not clear a journal.
A failed or uncertain operation can leave the environment blocked.

Use `-Action operation-status` to inspect the local control state. For a
confirmed abandoned operation, `-Action recover-operation -RunnerArguments
@('--operation-id', 'EXACT_UUID')` requests an interactive owner decision.
An upload recovery also requires the exact version ID and original authorization
path. Recovery uses existing guarded local recovery and authenticated read-only
verification. It never retries a remote mutation. Missing receipts, an ambiguous
remote result, changed evidence, a different host or an unverifiable process
identity require owner investigation. Preserve the journal and lock.

If recovery itself was interrupted, inspect the recovery owner record and its
SHA-256. `-Action retire-recovery-gate -RunnerArguments @('--owner-sha256',
'EXACT_SHA256')` can archive a verified abandoned recovery gate after an
interactive owner decision. It leaves the original operation blocked. An
incomplete owner record, a reboot before pre-intent recovery, an unsupported
filesystem, or an unresolved outcome requires a separately reviewed manual
investigation. Never delete a lock or edit a journal to force progress.

#### Investigating an uncertain operation

Run the permanent entrypoint with -Action operation-status and retain the
operation ID, release identity, journal and original authorization references.
Check the recorded host and process identity before considering recovery.
For a remote operation, use the approved authenticated read-only verifier and
retained evidence to establish the exact account, Worker, version, deployment,
traffic and rollback identity as applicable. For an upload, also establish the
exact uploaded version and its binding to the original candidate and approval.
A missing response alone cannot establish that no effect occurred.

If the evidence conclusively establishes the outcome, use the documented
recover-operation action with the original operation ID. Upload recovery also
requires --version-id and --authorization pointing to the original approval.
Review the interactive recovery challenge. If evidence is ambiguous, preserve
all records and leave the environment blocked for owner investigation. Never
repeat an upload, promotion or rollback to resolve uncertainty. If recovery was
interrupted, review the recovery owner record and its SHA-256 before using
retire-recovery-gate for a confirmed abandoned owner. This does not clear the
original operation. Never delete locks or rewrite journals to force progress.

### Candidate commands

Use the permanent PowerShell entrypoint and a full candidate ID. These commands
delegate to the existing guarded workflow. The evidence paths must be explicit
and under the permanent deployment root.

```powershell
$pcm = 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1'
$id = 'cand-FULL_SHA256'
& $pcm -Action check -RunnerArguments @('--candidate-id', $id)
& $pcm -Action upload-approved -RunnerArguments @('--candidate-id', $id)
& $pcm -Action preview-candidate -RunnerArguments @('--candidate-id', $id, '--evidence', 'C:\Users\HP\PCM-deployment\evidence\PREVIEW.json')
& $pcm -Action promote-approved -RunnerArguments @('--candidate-id', $id)
& $pcm -Action confirm-candidate -RunnerArguments @('--candidate-id', $id, '--evidence', 'C:\Users\HP\PCM-deployment\evidence\PRODUCTION-SMOKE.json')
& $pcm -Action accept-candidate-baseline -RunnerArguments @('--candidate-id', $id, '--review-by', 'YYYY-MM-DD')
# If acceptance succeeded and closeout was interrupted:
& $pcm -Action close-candidate -RunnerArguments @('--candidate-id', $id)
```

Upload and promotion require separate interactive owner decisions. Protected
preview evidence remains mandatory. Baseline acceptance is a third decision.
Successful acceptance coordinates administrative closeout after fresh checks.
A failed smoke check keeps the release open. Rollback remains separately
authorized through the existing guarded command.

### Coordination limits

This is local coordination for compliant processes using the canonical root.
Independent computers, direct dashboard or Wrangler activity, privileged writers,
and filesystem or power-loss races remain outside its guarantees. Use the guarded
entrypoint and reconcile remote identity immediately before consequential work.
Use supported local Windows storage with atomic directory creation and hard-link
publication. File contents are flushed before publication, but directory metadata
and hardware durability cannot be guaranteed across power loss.

### Isolated test execution

The test-only loader redirects operation control into disposable temporary
fixtures. It must never be used for a real release. Native process tests use
independent Node processes. Set `PCM_PHASE8_FIXTURE_ROOT`, `TEMP` and `TMP` to
a fresh disposable directory and preload
`tools/deployment-preflight/operation-coordinator.fixture.mjs` with Node's
`--import` for the isolated regression run. Child CLI fixtures that need the
loader must explicitly preload it as well. The production entrypoint never
loads the fixture module.
