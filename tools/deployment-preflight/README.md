# PCM website maintenance and guarded deployment

This is the operator starting point for ordinary website maintenance. The permanent source and tooling checkout is `C:\Users\HP\PCM-website`; all release state stays outside Git under `C:\Users\HP\PCM-deployment`. Do not use historical Codex worktrees as execution roots. The detailed guarded lifecycle and evidence contracts are in [WORKFLOW.md](WORKFLOW.md); Windows browser and credential details are in the [Windows operator reference](../../docs/PCM_POWERSHELL_CHROME_DEPLOYMENT_RUNBOOK.md).

## Start and prepare

Open an interactive **Windows PowerShell 5.1** session as Ed's normal Windows account. The wrapper works from any current directory and resolves the permanent repository from its own location. View its delegated command help:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action help
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action doctor
```

`doctor` is an environment check, not a release action. It validates the permanent roots, central accepted selection, runtime and dependency prerequisites, the existing Wrangler distribution, and temporary hard-link support; it does not contact Cloudflare. If the lockfile-pinned parser dependency is missing, the entry point runs `npm ci` with lifecycle scripts disabled to initialize it before continuing.

Edit website source in this repository. Static pages and deployed assets are under `site-copy/`; the accepted Worker and configuration are `worker/index.mjs` and `wrangler.toml`. Keep candidate packages, requests, approvals, release state, evidence, baselines, and recovery records in `C:\Users\HP\PCM-deployment`, never in Git. Do not rebuild the accepted compiled bundle as part of routine deployment preparation.

For a release, create a new request JSON under `PCM-deployment\requests` and choose a new, unused run directory under `PCM-deployment\runs`. Start with the explicit central baseline selection; the wrapper validates it through the existing accepted-selection reader and does not choose a newest draft:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action workflow -RunnerArguments @(
    'prepare',
    '--selection', 'C:\Users\HP\PCM-deployment\current-selection.json',
    '--changes', 'C:\Users\HP\PCM-deployment\requests\EXACT-request.json',
    '--run-dir', 'C:\Users\HP\PCM-deployment\runs\EXACT-new-run'
)
```

The entry point validates roots, Node.js, locked parser dependencies, the installed integrity-checked Wrangler distribution, the Windows temporary hard-link capability, the action contract, and path ownership before delegating to `guarded-deployment-runner.mjs`. It installs the existing lockfile-pinned parser with `npm ci --ignore-scripts --no-audit --no-fund` only when the import check shows it is missing. It does not create approvals, select baselines, upload, promote, roll back, or accept a new baseline unless the exact corresponding action is explicitly supplied and the existing runner's safeguards pass.

## Verify, approve, promote, close

Use the same entry point for the supported guarded workflow actions, for example:

```powershell
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action workflow -RunnerArguments @('verify', '--run-dir', 'C:\Users\HP\PCM-deployment\runs\EXACT-run')
& 'C:\Users\HP\PCM-website\tools\deployment-preflight\Invoke-PCMDeployment.ps1' -Action workflow -RunnerArguments @('report', '--run-dir', 'C:\Users\HP\PCM-deployment\runs\EXACT-run')
```

Follow the exact release state and command sequence in `WORKFLOW.md`. A normal release retains separate owner decisions for inactive upload and production promotion. Owner-confirmed upload and promotion actions must run in the visible interactive PowerShell terminal. Preview, fresh production verification, immediate rollback availability, baseline acceptance, and closeout remain separate checkpoints. The entry point preserves the runner's output and exit code. A nonzero result means stop and review the same run; do not make a new run or repeat an action until the runner's recorded state and actual production state are understood.

The central `current-selection.json` is the accepted baseline authority. Inspect its selected baseline and acceptance file paths and raw SHA-256 bindings; never infer the baseline from the newest directory or release. Baseline acceptance and selection require their existing owner approval and guarded procedure.

## Environment and owner-only steps

- Required execution runtime: Node.js 20.19 or later, npm, and Windows PowerShell 5.1 (`powershell.exe`).
- The parser dependency is pinned by `tools/deployment-preflight/package-lock.json`. Website dependencies are separate.
- The current runner uses the existing integrity-checked Wrangler installation at `C:\pcm-callback-deployment-tools\node_modules\wrangler`. Do not replace it during a release; its distribution and the reviewed asset guard are fingerprinted into the release plan.
- Production verification reads the Windows Credential Manager target `PCM-Cloudflare-API-Token` and performs GET-only Cloudflare requests. Run it from Ed's authenticated interactive Windows account when required. The verifier never needs the token in a command, environment variable, file, or chat. If it cannot retrieve the credential, stop and ask Ed to run the documented verifier command from that account.
- Browser evidence uses the dedicated profile `C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222` and the version-controlled `launch-dedicated-chrome.ps1`. Complete any existing Cloudflare Access sign-in in that profile. Do not use regular Chrome, copy cookies, create profiles, or substitute a login page for route evidence.
- The launcher probes Windows temporary hard-link support because guarded evidence writes rely on it. If the probe fails, stop and run from the owner's normal Windows environment; do not weaken the evidence writer or change permissions to bypass the failure.
- Route-specific source binding, when required by the retained workflow, uses a clean source worktree created from this permanent repository under `PCM-deployment\source-worktrees`. Do not use historical Codex worktrees or repositories. The bound worktree must have its own named branch, clean status, the approved commit, and the same local Git common directory as this permanent repository, with no external object alternates.

Create that managed source worktree only when the guarded run requires `bind-source-root`; do not create one for ordinary static changes that do not need source ownership evidence. Use the approved source commit and a new per-release branch/path:

```powershell
$sourceWorktreeRoot = 'C:\Users\HP\PCM-deployment\source-worktrees'
$runId = 'EXACT-unique-release-id'
$sourceCommit = 'EXACT-reviewed-40-character-commit'
$sourceBranch = "codex/source-$runId"
$sourcePath = Join-Path $sourceWorktreeRoot $runId
New-Item -ItemType Directory -Path $sourceWorktreeRoot -Force | Out-Null
git -C 'C:\Users\HP\PCM-website' worktree add -b $sourceBranch $sourcePath $sourceCommit
if ($LASTEXITCODE -ne 0) { throw 'Could not create the managed source worktree; preserve the Git metadata and stop.' }
```

Keep it until the release is fully closed and its source binding is no longer needed for recovery. Do not repair Git metadata permissions manually; report an access failure for owner review.

## Failure and recovery

Preserve the run and all evidence. Use `workflow report` and the supported recovery action for the exact recorded state. If upload or promotion outcome is uncertain, perform fresh authenticated production identity and traffic verification before any retry or recovery. Never infer rollback, replay an authorization, overwrite a run, refresh timestamps, or edit accepted baseline records in place. Stop on any baseline, candidate, tooling, account, Worker, evidence freshness, or rollback mismatch.

The current documented limitation `historical-asset-inventory-owner-attested` remains in force until formally retired through its accepted process. This guide does not authorize website or SEO changes, upload, production promotion, rollback, or baseline acceptance by itself.
