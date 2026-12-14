# PCM PowerShell, Preview, and Guarded Deployment Runbook

This runbook records the Windows recovery commands and deployment boundaries for Purely Canadian Movers website work. Run deployment commands from the authorized interactive Windows HP account. Administrator access is not needed. Never paste credentials, tokens, authorization headers, or full credential-bearing API responses into Codex.

## Dedicated Chrome preview and immediate browser recovery

Use only the existing profile **C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222**. Do not use regular Chrome, create a profile, copy cookies, or close Chrome processes by name alone. The version-controlled launcher is `tools/deployment-preflight/launch-dedicated-chrome.ps1`; the older unversioned `C:\Users\HP\PCM-deployment\tools\launch-pcm-chrome.cmd` does not implement profile-scoped background-process recovery or the recovery flags and is superseded for guarded preview operations.

The launcher supports the installed Windows PowerShell 5.1 runtime (`powershell.exe`); PowerShell 7 is not required. It uses PowerShell 5.1-compatible case-insensitive recovery-flag matching and wraps process-query results as arrays before reading `.Count`, including the zero-process case. A controlled `-Restart` both stops only the dedicated process tree and proceeds to launch the browser again. Its `-SelfTest` runs under the actual Windows PowerShell executable and exercises zero, one, and multiple dedicated-profile process trees, unrelated Chrome isolation, recovery flags, CDP startup decisions and launch transition, and release-state URL binding. It refuses to reuse or terminate an unattributed CDP endpoint and refuses to launch when port 9222 is occupied by an invalid/non-CDP listener.

The previously successful direct Windows PowerShell startup is a fallback only when no process is using the dedicated profile and port 9222 is free. Start the installed Chrome executable with the exact existing `--user-data-dir=C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222`, `--remote-debugging-address=127.0.0.1`, `--remote-debugging-port=9222`, and `--disable-features=Prerender2,SpeculationRulesPrerender2` arguments. Do not terminate Chrome in this fallback. If a dedicated-profile process remains, use the version-controlled launcher with `-Restart`; if an unknown service owns port 9222, stop. Wait until the sole page target has the exact selected URL and required title before starting collection. CDP metadata alone does not satisfy the collector's Playwright page identity check.

Before producing an owner command, read the tooling commit directly from Git and validate its full 40-character SHA rather than typing or shortening it:

```powershell
$toolRoot = 'C:\Users\HP\.codex\worktrees\APPROVED-TOOLING\New project'
$headRows = @(git -C $toolRoot rev-parse HEAD)
if ($LASTEXITCODE -ne 0 -or $headRows.Count -ne 1 -or ([string]$headRows[0] -notmatch '^[0-9a-fA-F]{40}$')) {
    throw 'Could not obtain the full tooling commit SHA from Git.'
}
$toolCommit = ([string]$headRows[0]).ToLowerInvariant()
"Tooling commit: $toolCommit"
```

For a protected Worker preview, pass the run directory. The launcher reads `release/release-state.json` and `release/release-plan.json`; it derives the required route from their retained `previewUrl` and route list. Never guess a Workers hostname from a version ID. For local preview or the canonical production smoke homepage, use `-Url` only with the established local server (`127.0.0.1:4174`) or `https://purelycanadianmovers.com`:

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $toolRoot = 'C:\Users\HP\.codex\worktrees\APPROVED-TOOLING\New project'
    $env:PCM_DEPLOYMENT_ROOT = $toolRoot
    Set-Location -LiteralPath $toolRoot
    $runDir = 'C:\Users\HP\PCM-deployment\runs\EXACT-RELEASE'
    powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $toolRoot 'tools/deployment-preflight/launch-dedicated-chrome.ps1') -RunDir $runDir
    if ($LASTEXITCODE -ne 0) { throw 'Dedicated Chrome preparation failed.' }
}
```

The launcher reuses a CDP session only when it can attribute port 9222 to the dedicated profile. If a Chrome background process remains after its window closes and CDP is unavailable, rerun the same command with `-Restart`. It closes dedicated-profile windows, then terminates only the process tree rooted at the exact profile argument. If the endpoint or process tree cannot be safely attributed, it stops without touching Chrome. New launches use `--remote-debugging-address=127.0.0.1`, port 9222, the existing profile, and `--disable-features=Prerender2,SpeculationRulesPrerender2`.

In the Ottawa smoke incident, this controlled restart with prerendering disabled resolved the observed empty Playwright URL. The precise underlying cause was not established. The collector now waits for the exact Playwright page URL and exact candidate runtime title. It reports missing, empty, invalid, and exception states, and includes main-frame/evaluated metadata only as diagnostics. Those alternate signals never substitute for exact `page.url()` identity. Do not weaken route validation or repeat successful manual reviews; resume the same hash-bound checkpoint directory while its evidence remains valid.

The collector prints the required full starting URL. Complete the existing Cloudflare Access sign-in/MFA in the same dedicated browser if requested, then leave exactly one page tab at that printed URL before collection. A login page, redirect, or another version is not a pass. For local preview, start the existing static server against the candidate `package\site-copy`, then use `-Url 'http://127.0.0.1:4174/EXACT-ROUTE/'`. Stop the server with Ctrl+C when finished.


**Current authoritative deployment tooling checkout (2026-12-03):** `C:\Users\HP\.codex\worktrees\pcm-edmonton-montreal-release-integration\New project`, branch `codex/pcm-edmonton-montreal-release-integration`. Verify exact current branch, commit, cleanliness and required features; the PCM accepted package remains the only production payload source.
## Cloudflare read-only production verifier

The authorized Windows Credential Manager target is `PCM-Cloudflare-API-Token`. The verifier reads it without printing the value and uses read-only Cloudflare GET requests. Use the normal interactive PowerShell session; do not run as Administrator. If Codex cannot access the credential, immediately give the owner the exact read-only verifier command in the permanent operator guide (with version, configuration, rollback, and evidence values from the current accepted baseline). Do not request, recreate, export, copy, or work around the credential. The historical command below is retained only as a Cost Guide example and must not be reused for a new release:

```powershell
& 'C:\Users\HP\OneDrive - Purely Canadian Movers Inc\Documents\New project\tools\deployment-verifier\Verify-Cloudflare-Production.ps1' -ExpectedVersionId 'e2061c76-5ab1-4cd7-91f7-3d6476b9c3d2' -WorkerName 'newpurely' -ExpectedTrafficPercentage 100 -AccountId '87d37152261b38bd2744258ef6120ec7' -ExpectedCompatibilityDate '2026-06-01' -ExpectedCompatibilityFlags @() -ExpectedRollbackVersionId '4ec3926f-c504-4edb-8fb2-820483e8a2b6' -EvidencePath 'C:\Users\HP\PCM-deployment\evidence\cost-guide-v974-production-verification-20261030.json'
```

This retained Cost Guide command is historical and must not be reused for new releases. Under the approved verifier contract, when the exact version response has a valid `resources.script_runtime` object and omits `compatibility_flags`, the verifier records that omission and interprets it as an empty array, then compares it to the expected flags. Explicit `null`, malformed values, missing parent objects, invalid types, and nonmatching arrays remain `BLOCKED` or `MISMATCH` as appropriate. Exit 0 is `PASS`; exit 2 is `MISMATCH`; exit 3 is `BLOCKED`. Preserve successful evidence and do not repeat the same check unless production state or required evidence changes. Close the PowerShell session after any temporary credential use so session variables are cleared.

## Public asset HTTP and SHA-256 check

For a production asset check, run this in PowerShell. It downloads only the named public assets to a temporary file, prints status and SHA-256, and deletes each temporary file. Use the approved candidate hashes after promotion; use the baseline hashes when checking the current baseline.

```powershell
$expectedState = 'Candidate'
$assets = @(
    @{ Url = 'https://purelycanadianmovers.com/long-distance-moving-cost-canada/index.html'; Baseline = '3e818c1ab40d18c833263c9af7458efc0cd3121f88ecbe5b9779dc3c5c9b88d9'; Candidate = '17058085d59dada7f3530686a6493937130177c4ebd8a5241860699cbee9e18b' },
    @{ Url = 'https://purelycanadianmovers.com/assets/conversion-boost.js'; Baseline = 'cb2aa844c493cbc72724bc4755504c0a3049dd6bfdd944471c4c628d422b9d11'; Candidate = '557c69d667b6fd84e669e8f00d8e7496cb4a041e4fc89c9f65cfc9b039a27e5c' }
)
foreach ($asset in $assets) {
    $tempFile = [System.IO.Path]::GetTempFileName()
    try {
        $response = Invoke-WebRequest -Uri $asset.Url -OutFile $tempFile -PassThru -UseBasicParsing
        $expectedHash = $asset[$expectedState]
        if ($asset.Url.EndsWith('.html')) {
            $nodeCode = "import { readFileSync } from 'node:fs'; import { verifyProductionHtml } from './tools/deployment-preflight/smoke-evidence.mjs'; const r = verifyProductionHtml(readFileSync(process.argv[1]), process.argv[2], true); console.log(JSON.stringify({ rawResponseSha256: r.rawResponseSha256, comparisonSha256: r.comparisonSha256, cloudflareInsightsBeaconApplied: r.cloudflareInsightsBeaconApplied }));"
            $comparison = (& node --input-type=module -e $nodeCode -- $tempFile $expectedHash | ConvertFrom-Json)
            if ($LASTEXITCODE -ne 0) { throw 'The guarded production HTML hash comparison failed.' }
            [pscustomobject]@{ Url = $asset.Url; Status = [int]$response.StatusCode; RawSha256 = $comparison.rawResponseSha256; ComparisonSha256 = $comparison.comparisonSha256; InsightsBeaconApplied = $comparison.cloudflareInsightsBeaconApplied; MatchesExpected = ($comparison.comparisonSha256 -eq $expectedHash) }
        } else {
            $actual = (Get-FileHash -LiteralPath $tempFile -Algorithm SHA256).Hash.ToLowerInvariant()
            [pscustomobject]@{ Url = $asset.Url; Status = [int]$response.StatusCode; Sha256 = $actual; MatchesExpected = ($actual -eq $expectedHash) }
        }
    } finally {
        Remove-Item -LiteralPath $tempFile -Force -ErrorAction SilentlyContinue
    }
}
```

Both statuses must be 200, and each comparison hash must match the selected baseline or candidate SHA-256. The HTML comparison calls the existing `verifyProductionHtml` policy function: it reports both the raw hash and comparison hash and accepts only its exact single Cloudflare Insights insertion rule. A policy mismatch stops verification. The JavaScript asset is compared byte for byte. Run from the repository root with the project's locked Node dependencies installed. Do not print response bodies or modify the response bytes.

## Complete Worker package and guarded release

The guarded workflow is documented in `tools/deployment-preflight/WORKFLOW.md`; its runner is `tools/deployment-preflight/guarded-deployment-runner.mjs`. A complete deployable package includes the full accepted production snapshot (`site-copy`, `worker/index.mjs`, and `wrangler.toml`), not just changed files. The run must bind a complete candidate manifest and a release plan to the accepted baseline, compare every package file, report all changed and unchanged hashes, preserve Worker bindings/configuration, retain rollback details, and list any verification exception. Apply only the explicitly approved replacements. Never regenerate pages during package assembly.

The Cost Guide v974 preparation is retained at `C:\Users\HP\PCM-deployment\runs\cost-guide-alpha-complete-snapshot-20261030`. Its package contains 363 files, including `worker/index.mjs` and `wrangler.toml`; its candidate manifest covers all 363. Comparison against the accepted v974 baseline found only the two approved asset differences. The release plan and candidate manifest are separate and hash-bound. The local asset inventory is owner-attested, not a Cloudflare-native inventory. Compatibility flags remain unavailable in the API and are still an explicit one-release exception/limitation, never PASS. The exception reference is `release-evidence\compatibility-flags-exception-reference.json`; its source record remains separately retained in `.reconciliation\cost-guide-v974-one-time-exception-20261030\release-evidence\compatibility-flags-exception.json`. Revalidate production version, 100% traffic, changed asset hashes, configuration, bindings, compatibility date/flags, and rollback immediately before any upload. Any baseline mismatch invalidates the prepared release evidence.

The exact repo-root commands for the guarded run are:

```powershell
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow verify --run-dir 'C:\Users\HP\PCM-deployment\runs\cost-guide-alpha-complete-snapshot-20261030'
node tools/deployment-preflight/guarded-deployment-runner.mjs workflow report --run-dir 'C:\Users\HP\PCM-deployment\runs\cost-guide-alpha-complete-snapshot-20261030'
```

Use verify for a fresh read-only production check, then report to review the retained run. These commands do not upload or promote. Do not reuse this release plan for another release.

## Required manual fallback

When Codex cannot access Windows Credential Manager, local TCP/CDP, or a local browser because of its execution environment, stop after one focused diagnostic. State the exact failed operation and give the complete verified PowerShell command for the user's normal Windows session. Do not repeat equivalent access attempts. For a browser restriction, let the user visually inspect the exact candidate if it opens in dedicated Chrome. For credential retrieval failure, use the existing read-only verifier above; never request or expose a token.

## Approval boundaries

Follow: Prepare → Verify → Browser Access Check → Interactive Preview → User Visual Approval → Production Baseline Check → Complete Release Package → Upload Approval → Inactive Upload → Preview Verification → Promotion Approval → Production Verification → Git Reconciliation.

Preparation and verification do not grant upload approval. Upload approval authorizes only the exact candidate and inactive upload; it does not authorize promotion. Promotion requires a separate approval after protected preview verification. Never upload an incomplete package, treat unknown metadata as PASS, or change production files, deployment scripts, credentials, or security policy to make a check pass. Preserve completed evidence and repeat a check only after a material state/evidence change or when an approval requires it.

## Toronto reliability requirements for future runs

For the approved local tooling, set `PCM_DEPLOYMENT_ROOT` to `C:\Users\HP\.codex\worktrees\pcm-edmonton-montreal-release-integration\New project`; it must be the checkout containing the guarded runner and verifier, never the deployment data directory. Verify its branch and `HEAD` before use. The permanent `codex/prerender-current-main` checkout is dirty and lacks this consolidated tooling. Set process execution policy only when required by the documented PowerShell verifier. Before presenting a command, check every executable path, argument, evidence input and output directory; use explicit absolute paths, a unique destination for a new verification attempt, and an explicit `$LASTEXITCODE` check. Refuse to overwrite request, run, or evidence files. Use the existing evidence directory only for a supported checkpoint resume.

Before browser collection, check `http://127.0.0.1:9222/json/version`, then verify that the authenticated dedicated Chrome session has exactly one eligible page tab at the collector's exact required URL, including path, query and fragment. Reuse the authorized profile; do not copy cookies, create profiles, or repeatedly retry an inaccessible CDP endpoint. Ask for owner authorization before Computer Use. Save each completed check and layout approval through the supported hash-bound checkpoint flow and resume from the same evidence directory. Keep the full collection window within 24 hours, finalize within 15 minutes of the last checkpoint, and complete downstream validation within 24 hours of the latest original checkpoint. Never alter evidence timestamps or regenerate artifacts to renew evidence.

Run the executable guarded workflow against the actual candidate, manifest, release records, fingerprints and authorization bindings before requesting an owner command. Regression tests alone do not establish actual-release readiness. Collect all offline blockers first. Never provide an interactive approval phrase as a standalone PowerShell command; the owner enters it only in the visible terminal waiting for that exact guarded action.


## Halifax PowerShell and preview reliability rules

- Enclose each multi-step owner command in one **& { ... }** script block. Set PCM_DEPLOYMENT_ROOT to **C:\Users\HP\.codex\worktrees\pcm-edmonton-montreal-release-integration\New project**, not the PCM deployment data directory.
- Use the established Chrome launcher **C:\Users\HP\PCM-deployment\tools\launch-pcm-chrome.cmd** and profile **C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222**. Reuse an available session. For CDP targets, first assign the response, then filter it (for example, assign Invoke-RestMethod for /json/list to $targets and filter $targets afterward). Do not embed the request inside a filtering pipeline.
- Check Git cleanliness without calling .Trim() on possibly empty output: assign $dirty = @(git status --porcelain), check $LASTEXITCODE, then test $dirty.Count. Check $LASTEXITCODE after every native command whose success controls the next step.
- Avoid duplicating JSON checks already performed strictly by the guarded runner. Before adding any wrapper assertion, inspect the actual saved JSON schema and test the exact property/type against real evidence. The guarded runner remains authoritative for release, evidence, and approval validation.
- Collect fresh production smoke, run guarded confirmation, accept the baseline, and complete guarded closeout before source reconciliation. Reconcile source in a separate physical worktree, then consolidate tooling and documentation in another. Never modify release-bound files before closeout.
- Before interactive promotion approval, validate all discoverable prerequisites. Use guarded account-configuration relocation only when the reviewed config bytes, account ID, and schema all match. Archive an expired, unused promotion authorization only through the guarded archive operation; retain the original byte-for-byte. Renew expired preview evidence through a new supported collection, preserve historical evidence, and reuse checkpoints only while hashes, policy bindings, and the bounded 24-hour freshness conditions remain valid. The workflow must freshly verify production identity/traffic, candidate availability/configuration, and rollback immediately before promotion. Never alter evidence timestamps or bypass freshness checks.


### Copy-paste dedicated Chrome/CDP startup

Set the exact local or protected preview route in this block. If the dedicated profile is open without CDP, close only that dedicated Chrome window first. This block reuses an available CDP session; otherwise it invokes the established launcher. The launcher uses the configured profile.

~~~powershell
& {
    $ErrorActionPreference = 'Stop'
    $profile = 'C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222'
    $launcher = 'C:\Users\HP\PCM-deployment\tools\launch-pcm-chrome.cmd'
    $previewUrl = 'https://EXACT-UPLOADED-VERSION-HOST/EXACT-ROUTE/'

    $cdp = $null
    try { $cdp = Invoke-RestMethod 'http://127.0.0.1:9222/json/version' -TimeoutSec 3 } catch { }
    if (-not $cdp -or -not $cdp.webSocketDebuggerUrl) {
        & $launcher
        if ($LASTEXITCODE -ne 0) { throw 'Dedicated Chrome launcher failed.' }
        Start-Sleep -Seconds 2
        $cdp = Invoke-RestMethod 'http://127.0.0.1:9222/json/version' -TimeoutSec 3
    }

    $chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
    Start-Process -FilePath $chrome -ArgumentList @("--user-data-dir=$profile", $previewUrl)
    Start-Sleep -Seconds 1
    $targets = Invoke-RestMethod 'http://127.0.0.1:9222/json/list' -TimeoutSec 3
    $target = @($targets | Where-Object { $_.type -eq 'page' -and $_.url -eq $previewUrl })
    if ($target.Count -ne 1) { throw "Expected one exact preview page; found $($target.Count)." }
    '{0}; CDP available: {1}; page: {2}' -f $cdp.Browser, [bool]$cdp.webSocketDebuggerUrl, $target[0].url
}
~~~

### Owner PowerShell command discipline

Enclose each multi-step owner operation in one `& { ... }` block and stop immediately after a failed native command:

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
    $toolRoot = 'C:\Users\HP\.codex\worktrees\APPROVED-TOOLING\New project'
    $env:PCM_DEPLOYMENT_ROOT = $toolRoot
    Set-Location -LiteralPath $toolRoot

    $branch = git branch --show-current
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the tooling branch.' }
    if ([string]::IsNullOrWhiteSpace($branch)) { throw 'Tooling branch is empty.' }
    $dirty = @(git status --porcelain)
    if ($LASTEXITCODE -ne 0) { throw 'Could not read tooling worktree status.' }
    if ($dirty.Count -ne 0) { throw 'Tooling checkout must be clean before a guarded release.' }

    $cdp = Invoke-RestMethod 'http://127.0.0.1:9222/json/version' -TimeoutSec 3
    if (-not $cdp.webSocketDebuggerUrl) { throw 'Dedicated Chrome CDP is unavailable.' }
    $targets = Invoke-RestMethod 'http://127.0.0.1:9222/json/list' -TimeoutSec 3
    $pageTargets = @($targets | Where-Object { $_.type -eq 'page' })
    if ($pageTargets.Count -ne 1) { throw 'Keep exactly one dedicated preview page tab.' }

    node tools/deployment-preflight/guarded-deployment-runner.mjs workflow report --run-dir 'C:\Users\HP\PCM-deployment\runs\EXACT-run'
    if ($LASTEXITCODE -ne 0) { throw 'Guarded workflow report failed; stop without continuing.' }
}
```

Replace placeholders with the approved checkout and exact run. Reuse the established authenticated profile at `C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222`; when CDP is unavailable, use `C:\Users\HP\PCM-deployment\tools\launch-pcm-chrome.cmd` as documented above. Never create a profile or copy cookies. The guarded runner remains authoritative for release evidence and approval validation; do not add redundant PowerShell JSON checks that can drift from its schema.
