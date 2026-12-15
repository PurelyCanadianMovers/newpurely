[CmdletBinding()]
param(
    [Parameter(Position=0)]
    [string]$Action,
    [Parameter(Position=1)]
    [string[]]$RunnerArguments = @()
)

$ErrorActionPreference = 'Stop'
$script:PermanentRepository = 'C:\Users\HP\PCM-website'
$script:PermanentDeploymentRoot = 'C:\Users\HP\PCM-deployment'
$script:RunnerRelativePath = 'tools\deployment-preflight\guarded-deployment-runner.mjs'
$script:WranglerEntry = 'C:\pcm-callback-deployment-tools\node_modules\wrangler\bin\wrangler.js'
$script:ChromeProfile = 'C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222'

function Stop-EntryPoint([string]$Message, [int]$Code = 2) {
    [Console]::Error.WriteLine("PCM deployment entry point: $Message")
    return $Code
}

function Get-CanonicalPath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path) -or -not [IO.Path]::IsPathRooted($Path)) {
        throw "Path must be an explicit absolute path: $Path"
    }
    return [IO.Path]::GetFullPath($Path).TrimEnd('\')
}

function Test-PathWithin([string]$Path, [string]$Root) {
    $fullPath = Get-CanonicalPath $Path
    $fullRoot = (Get-CanonicalPath $Root).TrimEnd('\')
    return $fullPath.Equals($fullRoot, [StringComparison]::OrdinalIgnoreCase) -or
        $fullPath.StartsWith(($fullRoot + '\'), [StringComparison]::OrdinalIgnoreCase)
}
function Resolve-GitReportedPath([string]$Base, [string]$ReportedPath) {
    if ([IO.Path]::IsPathRooted($ReportedPath)) { return [IO.Path]::GetFullPath($ReportedPath).TrimEnd('\') }
    return [IO.Path]::GetFullPath((Join-Path $Base $ReportedPath)).TrimEnd('\')
}

function Get-ActionContract([string]$RequestedAction, [string[]]$Arguments) {
    $candidateRequirements = @{
        'prepare' = @('--changes'); 'list' = @(); 'report' = @('--candidate-id'); 'resume' = @('--candidate-id'); 'check' = @('--candidate-id')
        'upload-approved' = @('--candidate-id'); 'preview-candidate' = @('--candidate-id','--evidence')
        'promote-approved' = @('--candidate-id'); 'confirm-candidate' = @('--candidate-id','--evidence')
        'accept-candidate-baseline' = @('--candidate-id','--review-by'); 'close-candidate' = @('--candidate-id')
    }
    $workflowRequirements = @{
        'prepare' = @('--selection','--changes','--run-dir')
        'import-candidate' = @('--selection','--changes','--approved-changes','--candidate-package','--candidate-manifest-sha256','--run-dir')
        'verify' = @('--run-dir'); 'report' = @('--run-dir')
        'upload' = @('--run-dir','--authorization'); 'upload-approved' = @('--run-dir')
        'recover' = @('--run-dir','--authorization','--version-id')
        'reconcile-approved-test' = @('--run-dir')
        'bind-source-root' = @('--run-dir','--source-root','--approved-source-commit','--approved-source-branch')
        'tooling-successor-challenge' = @('--run-dir')
        'bind-tooling-successor' = @('--run-dir','--approval-text','--approver')
        'revalidate-upload' = @('--run-dir','--version-id')
        'recover-post-promotion' = @('--run-dir')
        'archive-expired-promotion-authorization' = @('--run-dir','--expected-sha256')
        'preview' = @('--run-dir','--evidence'); 'promote' = @('--run-dir','--authorization')
        'promote-approved' = @('--run-dir'); 'confirm' = @('--run-dir','--evidence')
        'closeout' = @('--run-dir')
    }
    $directRequirements = @{
        'prepare' = @('--package','--baseline','--acceptance','--allowlist','--worker-version','--release-dir')
        'upload' = @('--release-dir','--authorization')
        'promote' = @('--release-dir','--authorization')
        'rollback' = @('--release-dir','--authorization')
        'accept-baseline' = @('--draft-dir','--selection','--expected-current-version','--output-dir','--baseline-sha256','--manifest-sha256','--release-plan','--release-plan-sha256','--release-state','--confirmation-evidence','--confirmation-sha256','--verification-sha256','--approver','--approved-at','--review-by')
    }

    if ($RequestedAction -eq 'doctor') {
        if ($Arguments.Count -ne 0) { throw 'doctor accepts no additional arguments' }
        return @{ NodeArguments = @(); WorkflowAction = 'doctor'; Options = @{}; Required = @() }
    }
    if ($RequestedAction -in @('operation-status','recover-operation','retire-recovery-gate')) {
        $map = @{ 'operation-status' = 'status'; 'recover-operation' = 'recover'; 'retire-recovery-gate' = 'retire-gate' }
        $required = switch ($RequestedAction) {
            'recover-operation' { @('--operation-id') }
            'retire-recovery-gate' { @('--owner-sha256') }
            default { @() }
        }
        $allowed = switch ($RequestedAction) {
            'recover-operation' { @('--operation-id','--version-id','--authorization') }
            'retire-recovery-gate' { @('--owner-sha256') }
            default { @() }
        }
        if (($Arguments.Count % 2) -ne 0) { throw 'operation-control arguments must be pairs' }
        $options = @{}
        for ($i=0; $i -lt $Arguments.Count; $i+=2) {
            $key=[string]$Arguments[$i]; $value=[string]$Arguments[$i+1]
            if ($key -notin $allowed -or -not $value -or $value.StartsWith('--') -or $options.ContainsKey($key)) { throw 'invalid operation-control argument' }
            $options[$key]=$value
        }
        foreach ($key in $required) { if (-not $options.ContainsKey($key)) { throw "missing required input: $key" } }
        return @{ NodeArguments = @('operation-control',$map[$RequestedAction]) + @($Arguments); WorkflowAction = $RequestedAction; Options = $options; Required = $required }
    }

    if ($RequestedAction -eq 'help') {
        if ($Arguments.Count -ne 0) { throw 'help accepts no additional arguments' }
        return @{ NodeArguments = @('--help'); WorkflowAction = $null; Options = @{}; Required = @() }
    }
    if ($candidateRequirements.ContainsKey($RequestedAction) -and -not ($RequestedAction -eq 'prepare' -and $Arguments -contains '--package')) {
        $required = $candidateRequirements[$RequestedAction]
        $tail = @($Arguments)
        $nodeArguments = @('candidate-lifecycle', $RequestedAction) + $tail
        $contractAction = 'candidate-' + $RequestedAction
    }
    elseif ($RequestedAction -eq 'workflow') {
        if ($Arguments.Count -lt 1 -or -not $workflowRequirements.ContainsKey($Arguments[0])) {
            throw 'workflow requires one supported guarded workflow action'
        }
        $subAction = $Arguments[0]
        $tail = @($Arguments | Select-Object -Skip 1)
        $required = $workflowRequirements[$subAction]
        $nodeArguments = @('workflow') + @($Arguments)
        $contractAction = $subAction
    }
    elseif ($directRequirements.ContainsKey($RequestedAction)) {
        $required = $directRequirements[$RequestedAction]
        $nodeArguments = @($RequestedAction) + @($Arguments)
        $tail = @($Arguments)
        $contractAction = $RequestedAction
    }
    else {
        throw 'action must be doctor, help, workflow, prepare, list, report, resume, check, upload, promote, rollback, or accept-baseline'
    }

    if (($tail.Count % 2) -ne 0) { throw 'runner arguments must be complete --option value pairs' }
    $options = @{}
    for ($i = 0; $i -lt $tail.Count; $i += 2) {
        $name = [string]$tail[$i]
        $value = [string]$tail[$i + 1]
        if (-not $name.StartsWith('--') -or [string]::IsNullOrWhiteSpace($value) -or $value.StartsWith('--')) {
            throw "invalid runner argument pair at $name"
        }
        if ($options.ContainsKey($name)) { throw "duplicate runner option: $name" }
        $options[$name] = $value
    }
    foreach ($name in $required) {
        if (-not $options.ContainsKey($name)) { throw "missing required runner input: $name" }
    }
    return @{ NodeArguments = $nodeArguments; WorkflowAction = $contractAction; Options = $options; Required = $required }
}

function Invoke-PCMDeploymentEntryPoint {
    $originalLocation = Get-Location
    $oldDeploymentRoot = $env:PCM_DEPLOYMENT_ROOT
    $pushed = $false
    try {
        $repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
        if (-not $repositoryRoot.Equals($script:PermanentRepository, [StringComparison]::OrdinalIgnoreCase)) {
            throw "entry point is not running from the permanent repository at $($script:PermanentRepository)"
        }
        if (-not (Test-Path -LiteralPath $repositoryRoot -PathType Container) -or
            -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.git'))) {
            throw 'permanent repository or Git metadata is missing'
        }
        $repositoryItem = Get-Item -LiteralPath $repositoryRoot -Force
        if (($repositoryItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or -not (Resolve-Path -LiteralPath $repositoryRoot).Path.Equals($repositoryRoot, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'permanent repository root must be a canonical ordinary directory'
        }
        $gitRoot = & git.exe -C $repositoryRoot rev-parse --show-toplevel 2>$null
        if ($LASTEXITCODE -ne 0 -or -not ([IO.Path]::GetFullPath(([string]$gitRoot).Trim()).TrimEnd('\')).Equals($repositoryRoot, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'permanent repository Git root did not validate'
        }

        $deploymentRoot = $script:PermanentDeploymentRoot
        if ($env:PCM_DEPLOYMENT_ROOT) {
            $configuredRoot = Get-CanonicalPath $env:PCM_DEPLOYMENT_ROOT
            if (-not $configuredRoot.Equals($deploymentRoot, [StringComparison]::OrdinalIgnoreCase)) {
                throw "PCM_DEPLOYMENT_ROOT must identify the permanent deployment root $deploymentRoot"
            }
        }
        if (-not (Test-Path -LiteralPath $deploymentRoot -PathType Container)) { throw 'permanent deployment root is missing' }
        $deploymentItem = Get-Item -LiteralPath $deploymentRoot -Force
        if (($deploymentItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or -not (Resolve-Path -LiteralPath $deploymentRoot).Path.Equals($deploymentRoot, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'permanent deployment root must be a canonical ordinary directory'
        }
        foreach ($relative in @('runs','requests','evidence','accepted','baseline-drafts','recoveries','current-selection.json')) {
            $requiredPath = Join-Path $deploymentRoot $relative
            $requiredType = if ($relative -eq 'current-selection.json') { 'Leaf' } else { 'Container' }
            if (-not (Test-Path -LiteralPath $requiredPath -PathType $requiredType)) { throw "required deployment path is missing: $relative" }
            $requiredItem = Get-Item -LiteralPath $requiredPath -Force
            if (($requiredItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or -not (Resolve-Path -LiteralPath $requiredPath).Path.Equals($requiredPath, [StringComparison]::OrdinalIgnoreCase)) {
                throw "required deployment path must be a canonical ordinary file or directory: $relative"
            }
        }

        $contract = Get-ActionContract $Action $RunnerArguments
        if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -lt 1) {
            throw 'run this entry point with Windows PowerShell 5.1 (powershell.exe)'
        }
        if (-not [string]::IsNullOrEmpty($env:NODE_OPTIONS) -or -not [string]::IsNullOrEmpty($env:NODE_PATH)) {
            throw 'NODE_OPTIONS and NODE_PATH must be unset for guarded execution'
        }
        $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $nodeCommand) { throw 'Node.js 20.19 or later is required on PATH' }
        $nodeExe = $nodeCommand.Source
        $nodeVersionText = & $nodeExe --version 2>$null
        if ($LASTEXITCODE -ne 0 -or $nodeVersionText -notmatch '^v(\d+)\.(\d+)\.(\d+)') { throw 'could not determine the Node.js version' }
        $nodeVersion = [Version]::Parse("$($Matches[1]).$($Matches[2]).$($Matches[3])")
        if ($nodeVersion -lt [Version]'20.19.0') { throw "Node.js 20.19 or later is required; found $nodeVersionText" }

        # Verify the reviewed bootstrap before loading repository JavaScript.
        $bootstrapSource = @'

const fs=require('node:fs'),p=require('node:path'),c=require('node:crypto'),cp=require('node:child_process'),u=require('node:url');
const root=process.argv[2],rel='tools/deployment-preflight/candidate-lifecycle.mjs',file=p.join(root,...rel.split('/'));
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)));env.GIT_NO_REPLACE_OBJECTS='1';
const git=(...args)=>cp.execFileSync('git',['-C',root,...args],{encoding:'utf8',env,windowsHide:true,timeout:20000}).trim();
const oid=b=>c.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
(async()=>{
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||fs.realpathSync(file).toLowerCase()!==p.resolve(file).toLowerCase())throw Error('Unsafe bootstrap file');
 const expected=git('rev-parse','HEAD:'+rel),bytes=fs.readFileSync(file);
 if(oid(bytes)!==expected){
  const attrs=git('check-attr','text','eol','filter','ident','working-tree-encoding','--',rel);
  const value=k=>attrs.split(/\r?\n/).find(s=>s.includes(': '+k+': '))?.split(': ').at(-1);
  const auto=(()=>{try{return git('config','--get','core.autocrlf').toLowerCase()}catch{return ''}})();
  const text=bytes.toString('latin1'),allowed=value('text')!=='unset'&&value('eol')!=='lf'&&(value('eol')==='crlf'||(value('eol')==='unspecified'&&auto==='true'));
  if(!allowed||bytes.includes(0)||/([^\r]|^)\n|\r(?!\n)/.test(text)||['filter','ident','working-tree-encoding'].some(k=>!['unspecified','unset'].includes(value(k)))||oid(Buffer.from(text.replace(/\r\n/g,'\n'),'latin1'))!==expected)throw Error('Bootstrap bytes differ from Git');
 }
 const mod=await import(u.pathToFileURL(file).href);
 await mod.verifyTrackedCheckout(root);
})().catch(e=>{console.error('PCM bootstrap integrity: '+e.message);process.exitCode=1});

'@
        $bootstrapEncoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($bootstrapSource))
        & $nodeExe -e "eval(Buffer.from(process.argv[1],'base64').toString('utf8'))" $bootstrapEncoded $repositoryRoot
        if ($LASTEXITCODE -ne 0) { throw 'protected checkout bootstrap failed' }

        $runner = Join-Path $repositoryRoot $script:RunnerRelativePath
        if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) { throw 'guarded deployment runner is missing' }
        $toolRoot = Split-Path -Parent $runner
        # Discovery and inspection must never install dependencies or run a write probe.
        if ($Action -ne 'help' -and $Action -notin @('list','report','resume','check')) {
            $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1
            if (-not $npmCommand) { throw 'npm.cmd is required to initialize locked deployment-tool dependencies' }
            $oldLocation = Get-Location
            Set-Location -LiteralPath $toolRoot
            try {
                & $nodeExe --input-type=module -e "await import('parse5')" *> $null
                $dependencyExit = $LASTEXITCODE
            } finally { Set-Location -LiteralPath $oldLocation }
            if ($dependencyExit -ne 0) {
                [Console]::WriteLine('Installing the lockfile-pinned deployment parser with npm ci (scripts disabled).')
                & $npmCommand.Source ci --prefix $toolRoot --ignore-scripts --no-audit --no-fund
                if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }
            }
            $wranglerPackageRoot = Split-Path -Parent (Split-Path -Parent $script:WranglerEntry)
            $wranglerPackagePath = Join-Path $wranglerPackageRoot 'package.json'
            $wranglerDistPath = Join-Path $wranglerPackageRoot 'wrangler-dist\cli.js'
            if (-not (Test-Path -LiteralPath $script:WranglerEntry -PathType Leaf) -or
                -not (Test-Path -LiteralPath $wranglerDistPath -PathType Leaf) -or
                -not (Test-Path -LiteralPath $wranglerPackagePath -PathType Leaf) -or
                -not (Test-Path -LiteralPath (Join-Path $toolRoot 'guarded-wrangler-assets.cjs') -PathType Leaf)) {
                throw 'the existing integrity-checked Wrangler installation or asset guard is missing; restore the approved Wrangler installation before continuing'
            }
            $wranglerPackage = Get-Content -LiteralPath $wranglerPackagePath -Raw | ConvertFrom-Json
            if ($wranglerPackage.name -ne 'wrangler' -or $wranglerPackage.version -notmatch '^\d+\.\d+\.\d+') { throw 'the installed Wrangler package identity is invalid' }
            if ($contract.WorkflowAction -eq 'preview' -and -not (Test-Path -LiteralPath $script:ChromeProfile -PathType Container)) {
                throw 'the dedicated PCM preview Chrome profile is missing; do not substitute a regular browser profile'
            }
            $hardLinkProbe = "const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const d=fs.mkdtempSync(path.join(os.tmpdir(),'pcm-deployment-link-'));const a=path.join(d,'source.tmp'),b=path.join(d,'link.tmp');try{fs.writeFileSync(a,'probe');fs.linkSync(a,b);if(fs.readFileSync(b,'utf8')!=='probe')process.exitCode=1;}finally{try{fs.unlinkSync(b)}catch{}try{fs.unlinkSync(a)}catch{}try{fs.rmdirSync(d)}catch{}}"
            & $nodeExe -e $hardLinkProbe *> $null
            if ($LASTEXITCODE -ne 0) { throw 'Windows temporary storage does not support the hard-link operation required by guarded release evidence; use the owner interactive Windows environment and inspect its TEMP directory' }

            $standardPathRoots = @{
                '--run-dir' = (Join-Path $deploymentRoot 'runs'); '--release-dir' = (Join-Path $deploymentRoot 'runs'); '--draft-dir' = (Join-Path $deploymentRoot 'runs')
                '--package' = $deploymentRoot; '--baseline' = $deploymentRoot; '--acceptance' = $deploymentRoot; '--allowlist' = $deploymentRoot
                '--selection' = (Join-Path $deploymentRoot 'current-selection.json'); '--changes' = (Join-Path $deploymentRoot 'requests')
                '--approved-changes' = (Join-Path $deploymentRoot 'runs'); '--candidate-package' = (Join-Path $deploymentRoot 'runs')
                '--authorization' = $deploymentRoot; '--evidence' = (Join-Path $deploymentRoot 'evidence'); '--exception-evidence' = (Join-Path $deploymentRoot 'evidence')
                '--release-plan' = (Join-Path $deploymentRoot 'runs'); '--release-state' = (Join-Path $deploymentRoot 'runs')
                '--confirmation-evidence' = @((Join-Path $deploymentRoot 'evidence'),(Join-Path $deploymentRoot 'runs')); '--production-verification' = (Join-Path $deploymentRoot 'evidence')
                '--preview-evidence' = (Join-Path $deploymentRoot 'evidence'); '--limitation-record' = (Join-Path $deploymentRoot 'evidence')
                '--upload-evidence' = @((Join-Path $deploymentRoot 'evidence'),(Join-Path $deploymentRoot 'runs')); '--prepromotion-evidence' = @((Join-Path $deploymentRoot 'evidence'),(Join-Path $deploymentRoot 'runs'))
                '--uploaded-version-verification' = @((Join-Path $deploymentRoot 'evidence'),(Join-Path $deploymentRoot 'runs')); '--predecessor-package' = $deploymentRoot
                '--predecessor-manifest' = $deploymentRoot; '--predecessor-verification' = @((Join-Path $deploymentRoot 'evidence'),(Join-Path $deploymentRoot 'accepted'),(Join-Path $deploymentRoot 'baselines')); '--manifest' = $deploymentRoot
            }
            foreach ($name in $contract.Options.Keys) {
                if ($name -notmatch '^(--run-dir|--release-dir|--draft-dir|--output-dir|--package|--baseline|--acceptance|--allowlist|--selection|--changes|--approved-changes|--candidate-package|--authorization|--source-root|--evidence|--exception-evidence|--release-plan|--release-state|--confirmation-evidence|--production-verification|--preview-evidence|--limitation-record|--upload-evidence|--prepromotion-evidence|--uploaded-version-verification|--predecessor-package|--predecessor-manifest|--predecessor-verification|--manifest)$') { continue }
                $full = Get-CanonicalPath $contract.Options[$name]
                if ($name -eq '--source-root') {
                    $sourceWorktreeRoot = Join-Path $deploymentRoot 'source-worktrees'
                    if (-not (Test-PathWithin $full $sourceWorktreeRoot) -or -not (Test-Path -LiteralPath $full -PathType Container)) {
                        throw '--source-root must be a clean managed worktree under PCM-deployment\source-worktrees; historical worktree paths are unsupported'
                    }
                    $sourceItem = Get-Item -LiteralPath $full -Force
                    if (($sourceItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or -not (Resolve-Path -LiteralPath $full).Path.Equals($full, [StringComparison]::OrdinalIgnoreCase)) {
                        throw '--source-root must be a canonical ordinary worktree directory'
                    }
                    $sourceTop = & git.exe -C $full rev-parse --show-toplevel 2>$null
                    if ($LASTEXITCODE -ne 0 -or -not ([IO.Path]::GetFullPath(([string]$sourceTop).Trim()).TrimEnd('\')).Equals($full, [StringComparison]::OrdinalIgnoreCase)) { throw '--source-root Git root does not match the requested worktree' }
                    $sourceCommonText = & git.exe -C $full rev-parse --git-common-dir 2>$null
                    if ($LASTEXITCODE -ne 0) { throw 'could not verify source worktree Git metadata' }
                    $sourceCommon = Resolve-GitReportedPath $full ([string]$sourceCommonText).Trim()
                    $toolingCommonText = & git.exe -C $repositoryRoot rev-parse --git-common-dir 2>$null
                    if ($LASTEXITCODE -ne 0) { throw 'could not verify permanent repository Git metadata' }
                    $toolingCommon = Resolve-GitReportedPath $repositoryRoot ([string]$toolingCommonText).Trim()
                    if (-not $sourceCommon.Equals($toolingCommon, [StringComparison]::OrdinalIgnoreCase)) { throw '--source-root must share Git history with the permanent repository, without historical repositories or external alternates' }
                    $alternateText = & git.exe -C $full rev-parse --git-path objects/info/alternates 2>$null
                    if ($LASTEXITCODE -ne 0) { throw 'could not verify the source worktree object store' }
                    $alternatePath = Resolve-GitReportedPath $full ([string]$alternateText).Trim()
                    if ((Test-Path -LiteralPath $alternatePath -PathType Leaf) -and (Get-Item -LiteralPath $alternatePath).Length -gt 0) { throw '--source-root uses external Git object alternates and is not allowed' }
                    $sourceStatus = & git.exe -C $full status --porcelain 2>$null
                    if ($LASTEXITCODE -ne 0 -or $sourceStatus) { throw '--source-root must have a clean Git worktree' }
                    continue
                }
                if (-not (Test-PathWithin $full $deploymentRoot)) { throw "$name must remain under the permanent deployment root" }
                if ($standardPathRoots.ContainsKey($name)) {
                    $matchesStandardRoot = $false
                    foreach ($standardRoot in @($standardPathRoots[$name])) { if (Test-PathWithin $full $standardRoot) { $matchesStandardRoot = $true; break } }
                    if (-not $matchesStandardRoot) { throw "$name must use its standard PCM-deployment location" }
                }
                if ($name -eq '--selection' -and -not $full.Equals((Join-Path $deploymentRoot 'current-selection.json'), [StringComparison]::OrdinalIgnoreCase)) {
                    throw '--selection must use the explicit central current-selection.json authority'
                }
                if ($name -eq '--run-dir' -and -not (Test-PathWithin $full (Join-Path $deploymentRoot 'runs'))) { throw '--run-dir must be under PCM-deployment\runs' }
                if ($name -eq '--changes' -and -not (Test-PathWithin $full (Join-Path $deploymentRoot 'requests'))) { throw '--changes must be under PCM-deployment\requests' }
                $createsRun = ($contract.WorkflowAction -in @('prepare','import-candidate')) -and $name -eq '--run-dir'
                $createsDirectRun = $Action -eq 'prepare' -and $name -eq '--release-dir'
                $createsOutput = $name -eq '--output-dir'
                if ($createsRun -or $createsDirectRun -or $createsOutput) {
                    if (Test-Path -LiteralPath $full) { throw "$name destination already exists; use a new unique destination and preserve existing records" }
                } elseif (-not (Test-Path -LiteralPath $full)) { throw "$name input does not exist" }
            }

            if ($contract.WorkflowAction -in @('prepare','import-candidate') -or $Action -in @('prepare','accept-baseline','doctor')) {
                $selectionPath = Join-Path $deploymentRoot 'current-selection.json'
                $env:PCM_PHASE5_SELECTION_CHECK = $selectionPath
                Push-Location $toolRoot; $pushed = $true
                & $nodeExe --input-type=module -e "import('./owner-attested-baseline.mjs').then(m=>m.readAcceptedSelection(process.env.PCM_PHASE5_SELECTION_CHECK)).catch(e=>{console.error('Accepted selection validation failed: '+e.message);process.exitCode=1})"
                $selectionExit = $LASTEXITCODE
                Pop-Location; $pushed = $false
                Remove-Item Env:PCM_PHASE5_SELECTION_CHECK -ErrorAction SilentlyContinue
                if ($selectionExit -ne 0) { throw 'central accepted baseline selection did not validate; stop and review it without selecting a newer draft' }
            }

            if ($contract.WorkflowAction -in @('upload-approved','promote-approved','candidate-upload-approved','candidate-promote-approved','candidate-accept-candidate-baseline','recover-operation','retire-recovery-gate') -and ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected)) {
                throw 'owner-confirmed upload and promotion require the visible interactive Windows PowerShell terminal'
            }
        }

        if ($Action -eq 'doctor') {
            [Console]::WriteLine("PASS: permanent repository, deployment root, accepted baseline selection, runtimes, locked dependencies, Wrangler v$($wranglerPackage.version), and Windows hard-link support validated.")
            [Console]::WriteLine("Repository: $repositoryRoot")
            [Console]::WriteLine("Deployment root: $deploymentRoot")
            [Console]::WriteLine("Node.js: $nodeVersionText; Windows PowerShell: $($PSVersionTable.PSVersion)")
            $script:PCMEntryExitCode = 0
            return
        }        $env:PCM_DEPLOYMENT_ROOT = $deploymentRoot
        Push-Location -LiteralPath $repositoryRoot; $pushed = $true
        $invokeArguments = @($runner) + @($contract.NodeArguments)
        & $nodeExe @invokeArguments
        $runnerExitCode = $LASTEXITCODE
        $script:PCMEntryExitCode = [int]$runnerExitCode
        return
    }
    catch {
        [Console]::Error.WriteLine("PCM deployment entry point: $($_.Exception.Message)")
        $script:PCMEntryExitCode = 2
        return
    }
    finally {
        if ($pushed) { Pop-Location -ErrorAction SilentlyContinue }
        if ($null -eq $oldDeploymentRoot) { Remove-Item Env:PCM_DEPLOYMENT_ROOT -ErrorAction SilentlyContinue }
        else { $env:PCM_DEPLOYMENT_ROOT = $oldDeploymentRoot }
        Remove-Item Env:PCM_PHASE5_SELECTION_CHECK -ErrorAction SilentlyContinue
        Set-Location -LiteralPath $originalLocation
    }
}

if ([string]::IsNullOrWhiteSpace($Action)) {
    $code = Stop-EntryPoint 'supply an explicit action; no operation is inferred' 2
    exit $code
}
Invoke-PCMDeploymentEntryPoint
exit $script:PCMEntryExitCode
