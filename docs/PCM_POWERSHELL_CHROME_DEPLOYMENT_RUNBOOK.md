# Windows PowerShell and browser operator reference

This is a Windows execution supplement to the primary [PCM website maintenance and guarded deployment guide](../tools/deployment-preflight/README.md). It does not define a second deployment workflow. The guarded runner remains the sole authority for candidate, approval, release-state, promotion, recovery, baseline, and closeout decisions; see [`WORKFLOW.md`](../tools/deployment-preflight/WORKFLOW.md).

## Interactive owner environment

Use the normal Ed Windows account and Windows PowerShell 5.1 (`powershell.exe`). Administrator access is not required. Start with the permanent entry point from any directory:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action help
```

The permanent repository is `C:\Users\HP\PCM-website`. The release-state root is `C:\Users\HP\PCM-deployment`. Do not set `PCM_DEPLOYMENT_ROOT` to a repository or worktree; the entry point sets it for its child process and rejects conflicting overrides. The current accepted baseline remains selected only through `C:\Users\HP\PCM-deployment\current-selection.json`.

Before producing a release-specific command, obtain the full tooling commit from Git and validate its 40-character form instead of typing or shortening it:

```powershell
$toolRoot = 'C:\Users\HP\PCM-website'
$headRows = @(git -C $toolRoot rev-parse HEAD)
if ($LASTEXITCODE -ne 0 -or $headRows.Count -ne 1 -or ([string]$headRows[0] -notmatch '^[0-9a-fA-F]{40}$')) {
    throw 'Could not obtain the full tooling commit SHA from Git.'
}
$toolCommit = ([string]$headRows[0]).ToLowerInvariant()
"Tooling commit: $toolCommit"
```

## Read-only production verification

The version-controlled PowerShell verifier is `C:\Users\HP\PCM-website\tools\deployment-verifier\Verify-Cloudflare-Production.ps1`. It reads the existing Windows Credential Manager target `PCM-Cloudflare-API-Token` and makes GET-only Cloudflare requests. Invoke it only in Ed's authenticated Windows PowerShell session, using the expected version, Worker configuration, rollback version, and unique evidence output path derived from the current accepted baseline and release record. Never put the token in a command, environment variable, file, screenshot, or chat. If the credential cannot be retrieved from the owner's session, stop; do not recreate, export, copy, or work around it.


For a read-only local environment and baseline-selection check, run:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action doctor
```

This does not access Cloudflare or make a release change. For a production verifier call, first identify the expected values from the current accepted baseline/release and use a unique evidence file:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-verifier\Verify-Cloudflare-Production.ps1' `
  -ExpectedVersionId 'EXACT_EXPECTED_VERSION_UUID' `
  -WorkerName 'newpurely' `
  -ExpectedTrafficPercentage 100 `
  -AccountId 'REVIEWED_ACCOUNT_ID' `
  -ExpectedCompatibilityDate 'EXACT_EXPECTED_DATE' `
  -ExpectedCompatibilityFlags @() `
  -ExpectedRollbackVersionId 'EXACT_IMMEDIATE_ROLLBACK_UUID' `
  -EvidencePath 'C:\Users\HP\PCM-deployment\evidence\UNIQUE-verification.json'
if ($LASTEXITCODE -ne 0) { throw 'Production verification did not pass; preserve evidence and stop.' }
```

Replace every `EXACT_*` and `UNIQUE_*` placeholder only from the exact accepted record and current run. Do not reuse the December 14 version, rollback, or evidence values for a later release. The verifier reads the owner-controlled Credential Manager entry itself; the command must not contain a credential.
A saved PASS is evidence for the exact timestamp and expected identity it names. It is not fresh verification for a later release. For deployment, the guarded workflow must collect and bind the required fresh verification at its specified checkpoints.

## Dedicated browser evidence

Use only `C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222` through the repository's `tools\deployment-preflight\launch-dedicated-chrome.ps1`. For a protected preview, pass the exact guarded run directory so the launcher derives the required preview URL from release state. Complete Cloudflare Access sign-in/MFA in that same profile if requested, and leave the exact candidate route open for the collector. A login page, wrong route, wrong version, ambiguous tab, or missing runtime title is a stop condition.

The launcher scopes any restart to the dedicated profile and refuses to terminate an unattributed process using port 9222. Do not use regular Chrome, create a new profile, copy cookies, terminate Chrome by process name, or treat CDP metadata as proof that the page is at the required URL. If the CDP endpoint or page identity is ambiguous, stop and preserve the run evidence.

For a protected preview, the direct Windows PowerShell startup is a fallback only when no process is using the dedicated profile and port 9222 is free. Do not terminate Chrome in this fallback. If a dedicated-profile process remains, use the version-controlled launcher with `-Restart`; it scopes recovery to that profile and launches with `--disable-features=Prerender2,SpeculationRulesPrerender2`. The collector requires the exact Playwright page URL. Main-frame/evaluated metadata only as diagnostics; they never substitute for page identity. When evidence collection is interrupted, resume the same hash-bound checkpoint while its evidence remains valid.

## Temporary files and failures

The guarded entry point verifies that the active Windows temporary directory supports hard links before running. A failure is commonly caused by a restricted execution environment. Retry only from the owner's normal interactive Windows environment after confirming its configured TEMP location; do not disable the check, loosen ACLs, or replace atomic evidence handling.

For any nonzero exit, preserve the run and inspect it with the entry point's read-only `workflow report` action. Use only the recovery procedure supported for the recorded release state. After an uncertain upload or promotion result, obtain fresh authenticated production identity and traffic evidence before any retry. Never replay approval or assume a rollback occurred.

Historical worktree paths and release-specific command examples in prior revisions of this document are superseded by the permanent roots and entry point above. The historical release evidence itself is retained unchanged in `PCM-deployment`.
