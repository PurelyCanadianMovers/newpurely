[CmdletBinding()]
param(
    [string]$RunDir,
    [string]$Url,
    [switch]$Restart,
    [switch]$SelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:ProfilePath = 'C:\Users\HP\PCM-deployment\chrome-profiles\pcm-preview-9222'
$script:CdpBase = 'http://127.0.0.1:9222'
$script:RecoveryFeatures = '--disable-features=Prerender2,SpeculationRulesPrerender2'

function Test-DedicatedChromeCommandLine {
    param([AllowNull()][string]$CommandLine)
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $false }
    $index = $CommandLine.IndexOf($script:ProfilePath, [StringComparison]::OrdinalIgnoreCase)
    if ($index -lt 0) { return $false }
    $before = $CommandLine.Substring(0, $index)
    $afterIndex = $index + $script:ProfilePath.Length
    $after = if ($afterIndex -lt $CommandLine.Length) { $CommandLine.Substring($afterIndex) } else { '' }
    if ($before -notmatch '(?i)--user-data-dir\s*=\s*"?$') { return $false }
    if ($after.Length -gt 0 -and $after[0] -ne '"' -and -not [char]::IsWhiteSpace($after[0])) { return $false }
    return $true
}

function Get-PreviewStartUrl {
    param($State, $Plan)
    if ($State.worker -ne 'newpurely' -or $State.versionId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$') {
        throw 'Retained release state does not identify the expected Worker version.'
    }
    $preview = $null
    if (-not [uri]::TryCreate([string]$State.previewUrl, [UriKind]::Absolute, [ref]$preview) -or $preview.Scheme -ne 'https' -or $preview.UserInfo -or $preview.Query -or $preview.Fragment -or $preview.AbsolutePath -notin @('/', '') -or -not $preview.Host.StartsWith($State.versionId.Substring(0, 8) + '-newpurely.', [StringComparison]::OrdinalIgnoreCase) -or -not $preview.Host.EndsWith('.workers.dev', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Retained release-state preview URL is invalid or does not identify this version.'
    }
    $routes = $Plan.smokeRequirements.routes
    if ($Plan.worker -ne 'newpurely' -or -not ($routes -is [array]) -or $routes.Count -eq 0) {
        throw 'Retained release plan does not contain preview routes.'
    }
    $route = [string]$routes[0]
    if ($route -notmatch '^/(?:[A-Za-z0-9._~-]+/)*$' -or $route -match '(^|/)\.\.?(/|$)') {
        throw 'First preview route in the retained release plan is invalid.'
    }
    return ([uri]::new($preview, $route)).AbsoluteUri
}

function Get-DedicatedChromeProcessTree {
    [CmdletBinding()]
    param(
        [AllowNull()][object[]]$ProcessSnapshot,
        [switch]$UseProcessSnapshot
    )
    if ($UseProcessSnapshot) { $all = @($ProcessSnapshot) }
    else { $all = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'chrome.exe'") }
    $roots = @($all | Where-Object { Test-DedicatedChromeCommandLine $_.CommandLine })
    if ($roots.Count -eq 0) { return @() }
    $ids = [System.Collections.Generic.HashSet[long]]::new()
    foreach ($root in $roots) { [void]$ids.Add([long]$root.ProcessId) }
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($process in $all) {
            if ($ids.Contains([long]$process.ParentProcessId) -and $ids.Add([long]$process.ProcessId)) { $changed = $true }
        }
    }
    return @($all | Where-Object { $ids.Contains([long]$_.ProcessId) })
}

function Test-RecoveryFlags {
    [CmdletBinding()]
    param([AllowNull()][string]$CommandLine)
    if ([string]::IsNullOrWhiteSpace($CommandLine)) { return $false }
    return ($CommandLine -match [regex]::Escape($script:RecoveryFeatures))
}

function Test-CdpPortListening {
    [CmdletBinding()]
    param([int]$TimeoutMilliseconds = 300)
    $client = New-Object System.Net.Sockets.TcpClient
    $asyncResult = $null
    try {
        $asyncResult = $client.BeginConnect('127.0.0.1', 9222, $null, $null)
        if (-not $asyncResult.AsyncWaitHandle.WaitOne($TimeoutMilliseconds, $false)) { return $false }
        $client.EndConnect($asyncResult)
        return $true
    } catch { return $false }
    finally {
        if ($asyncResult -and $asyncResult.AsyncWaitHandle) { $asyncResult.AsyncWaitHandle.Close() }
        $client.Close()
    }
}

function Test-ValidCdpVersion {
    [CmdletBinding()]
    param($Response)
    if (-not $Response) { return $false }
    $socketProperty = $Response.PSObject.Properties['webSocketDebuggerUrl']
    return ($socketProperty -and $socketProperty.Value -is [string] -and -not [string]::IsNullOrWhiteSpace($socketProperty.Value))
}

function Get-CdpStartupDecision {
    [CmdletBinding()]
    param(
        [bool]$Restart,
        [int]$DedicatedProcessCount,
        [bool]$CdpAvailable,
        [bool]$PortListening
    )
    if ($PortListening -and -not $CdpAvailable) { return 'BLOCK_OCCUPIED_PORT' }
    if ($Restart) {
        if ($CdpAvailable -and $DedicatedProcessCount -eq 0) { return 'BLOCK_UNATTRIBUTED_CDP' }
        if ($DedicatedProcessCount -gt 0) { return 'RESTART_DEDICATED' }
        return 'LAUNCH'
    }
    if ($DedicatedProcessCount -gt 0 -and -not $CdpAvailable) { return 'BLOCK_DEDICATED_BACKGROUND' }
    if ($CdpAvailable -and $DedicatedProcessCount -eq 0) { return 'BLOCK_UNATTRIBUTED_CDP' }
    if ($CdpAvailable) { return 'REUSE_CDP' }
    return 'LAUNCH'
}

function Test-CdpLaunchRequired {
    [CmdletBinding()]
    param([Parameter(Mandatory = $true)][string]$Decision)
    return ($Decision -eq 'LAUNCH' -or $Decision -eq 'RESTART_DEDICATED')
}

function Get-CdpVersion {
    try { return Invoke-RestMethod "$script:CdpBase/json/version" -TimeoutSec 2 }
    catch { return $null }
}

if ($SelfTest) {
    $quoted = '"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="' + $script:ProfilePath + '" --remote-debugging-port=9222'
    $unquoted = 'chrome.exe --user-data-dir=' + $script:ProfilePath + ' --remote-debugging-port=9222'
    $other = 'chrome.exe --user-data-dir=C:\Users\HP\AppData\Local\Google\Chrome\User Data'
    $prefix = 'chrome.exe --user-data-dir=' + $script:ProfilePath + '-other'
    if (-not (Test-DedicatedChromeCommandLine $quoted) -or -not (Test-DedicatedChromeCommandLine $unquoted) -or (Test-DedicatedChromeCommandLine $other) -or (Test-DedicatedChromeCommandLine $prefix)) {
        throw 'Dedicated-profile process matcher regression failed.'
    }
    if (-not (Test-RecoveryFlags ($quoted + ' ' + $script:RecoveryFeatures)) -or (Test-RecoveryFlags $quoted) -or (Test-RecoveryFlags $null)) {
        throw 'PowerShell 5.1 recovery-flag validation regression failed.'
    }
    if (-not (Test-ValidCdpVersion ([pscustomobject]@{ webSocketDebuggerUrl = 'ws://127.0.0.1:9222/devtools/browser/test' })) -or
        (Test-ValidCdpVersion ([pscustomobject]@{ browser = 'Chrome' })) -or
        (Test-ValidCdpVersion ([pscustomobject]@{ webSocketDebuggerUrl = 17 })) -or
        (Test-ValidCdpVersion $null)) {
        throw 'Malformed, missing, or unavailable CDP endpoint validation regression failed.'
    }
    $zeroProcesses = @()
    if (@(Get-DedicatedChromeProcessTree -ProcessSnapshot $zeroProcesses -UseProcessSnapshot).Count -ne 0) {
        throw 'Zero-process fixture returned a dedicated Chrome process.'
    }
    $singleRoot = [pscustomobject]@{ ProcessId = 101; ParentProcessId = 1; CommandLine = $quoted }
    $singleFixture = @(
        $singleRoot,
        [pscustomobject]@{ ProcessId = 102; ParentProcessId = 101; CommandLine = 'chrome.exe --type=renderer' },
        [pscustomobject]@{ ProcessId = 201; ParentProcessId = 1; CommandLine = $other },
        [pscustomobject]@{ ProcessId = 202; ParentProcessId = 201; CommandLine = 'chrome.exe --type=renderer' }
    )
    $singleTree = @(Get-DedicatedChromeProcessTree -ProcessSnapshot $singleFixture -UseProcessSnapshot)
    if ($singleTree.Count -ne 2 -or @($singleTree | Where-Object { $_.ProcessId -in @(101, 102) }).Count -ne 2) {
        throw 'Single dedicated-profile process-tree fixture failed or included unrelated Chrome.'
    }
    $secondRoot = [pscustomobject]@{ ProcessId = 301; ParentProcessId = 1; CommandLine = $unquoted }
    $multipleFixture = @($singleFixture + @($secondRoot, [pscustomobject]@{ ProcessId = 302; ParentProcessId = 301; CommandLine = 'chrome.exe --type=gpu-process' }))
    $multipleTree = @(Get-DedicatedChromeProcessTree -ProcessSnapshot $multipleFixture -UseProcessSnapshot)
    if ($multipleTree.Count -ne 4 -or @($multipleTree | Where-Object { $_.ProcessId -in @(101, 102, 301, 302) }).Count -ne 4) {
        throw 'Multiple dedicated-profile process-tree fixture failed or included unrelated Chrome.'
    }
    $decisions = @(
        (Get-CdpStartupDecision -Restart:$false -DedicatedProcessCount:0 -CdpAvailable:$false -PortListening:$false),
        (Get-CdpStartupDecision -Restart:$false -DedicatedProcessCount:1 -CdpAvailable:$true -PortListening:$true),
        (Get-CdpStartupDecision -Restart:$true -DedicatedProcessCount:4 -CdpAvailable:$true -PortListening:$true),
        (Get-CdpStartupDecision -Restart:$false -DedicatedProcessCount:0 -CdpAvailable:$false -PortListening:$true),
        (Get-CdpStartupDecision -Restart:$true -DedicatedProcessCount:0 -CdpAvailable:$true -PortListening:$true),
        (Get-CdpStartupDecision -Restart:$false -DedicatedProcessCount:1 -CdpAvailable:$false -PortListening:$false)
    )
    $expectedDecisions = @('LAUNCH', 'REUSE_CDP', 'RESTART_DEDICATED', 'BLOCK_OCCUPIED_PORT', 'BLOCK_UNATTRIBUTED_CDP', 'BLOCK_DEDICATED_BACKGROUND')
    if (($decisions -join ',') -cne ($expectedDecisions -join ',')) { throw 'CDP occupied, unavailable, or restart decision fixture failed.' }
    if (-not (Test-CdpLaunchRequired 'LAUNCH') -or -not (Test-CdpLaunchRequired 'RESTART_DEDICATED') -or (Test-CdpLaunchRequired 'REUSE_CDP')) {
        throw 'CDP launch transition regression failed.'
    }
    $sampleState = [pscustomobject]@{ worker = 'newpurely'; versionId = '01234567-89ab-4cde-8f01-234567890abc'; previewUrl = 'https://01234567-newpurely.edwardkita.workers.dev/' }
    $samplePlan = [pscustomobject]@{ worker = 'newpurely'; smokeRequirements = [pscustomobject]@{ routes = @('/ottawa-long-distance-movers/') } }
    if ((Get-PreviewStartUrl $sampleState $samplePlan) -ne 'https://01234567-newpurely.edwardkita.workers.dev/ottawa-long-distance-movers/') {
        throw 'Retained preview URL derivation regression failed.'
    }
    Write-Output ("SELFTEST PASS: Windows PowerShell {0}; profile process fixtures, CDP safety, recovery flags, launch transition, and retained preview URL binding." -f $PSVersionTable.PSVersion.ToString())
    exit 0
}

if (-not [string]::IsNullOrWhiteSpace($RunDir) -and -not [string]::IsNullOrWhiteSpace($Url)) { throw 'Use either -RunDir or -Url, not both.' }
if (-not [string]::IsNullOrWhiteSpace($RunDir)) {
    $resolvedRun = (Resolve-Path -LiteralPath $RunDir).Path
    $statePath = Join-Path $resolvedRun 'release\release-state.json'
    $planPath = Join-Path $resolvedRun 'release\release-plan.json'
    if (-not (Test-Path -LiteralPath $statePath -PathType Leaf) -or -not (Test-Path -LiteralPath $planPath -PathType Leaf)) {
        throw 'The run must contain its retained release state and release plan.'
    }
    $state = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
    $plan = Get-Content -Raw -LiteralPath $planPath | ConvertFrom-Json
    $startUrl = Get-PreviewStartUrl $state $plan
} elseif (-not [string]::IsNullOrWhiteSpace($Url)) {
    $explicitUri = $null
    if (-not [uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$explicitUri) -or $explicitUri.UserInfo -or $explicitUri.Query -or $explicitUri.Fragment) {
        throw 'Explicit local or production URL is invalid.'
    }
    $isLocal = $explicitUri.Scheme -eq 'http' -and $explicitUri.Host -eq '127.0.0.1' -and $explicitUri.Port -eq 4174
    $isProduction = $explicitUri.Scheme -eq 'https' -and $explicitUri.Host -eq 'purelycanadianmovers.com'
    if (-not ($isLocal -or $isProduction)) { throw 'Explicit URL is allowed only for the established local preview server or canonical production host; protected previews must use -RunDir.' }
    $startUrl = $explicitUri.AbsoluteUri
} else {
    throw 'Specify the guarded protected-preview run directory with -RunDir, or the exact local/production URL with -Url.'
}

if (-not (Test-Path -LiteralPath $script:ProfilePath -PathType Container)) { throw "Existing dedicated Chrome profile is missing: $script:ProfilePath" }
$chromeCandidates = @()
if ($env:ProgramFiles) { $chromeCandidates += Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe' }
if (${env:ProgramFiles(x86)}) { $chromeCandidates += Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe' }
$chrome = $chromeCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $chrome) { throw 'Installed Chrome executable was not found in the standard Windows locations.' }

$processTree = @(Get-DedicatedChromeProcessTree)
$cdp = Get-CdpVersion
$cdpAvailable = Test-ValidCdpVersion $cdp
$portListening = Test-CdpPortListening
$startupDecision = Get-CdpStartupDecision -Restart:$Restart -DedicatedProcessCount $processTree.Count -CdpAvailable:$cdpAvailable -PortListening:$portListening
switch ($startupDecision) {
    'BLOCK_OCCUPIED_PORT' { throw 'CDP port 9222 is occupied by an unresponsive or non-CDP service; refusing to terminate or reuse it.' }
    'BLOCK_UNATTRIBUTED_CDP' { throw 'CDP is active but no Chrome process can be tied to the dedicated profile; refusing to reuse or terminate an unknown browser.' }
    'BLOCK_DEDICATED_BACKGROUND' { throw 'Dedicated Chrome background processes remain while CDP is unavailable. Run this launcher once with -Restart; it will stop only the exact dedicated-profile process tree.' }
    'RESTART_DEDICATED' {
        if ($processTree.Count -gt 0) {
        $rootProcesses = @($processTree | Where-Object { Test-DedicatedChromeCommandLine $_.CommandLine })
        foreach ($root in $rootProcesses) {
            $window = Get-Process -Id $root.ProcessId -ErrorAction SilentlyContinue
            if ($window -and $window.MainWindowHandle -ne 0) { [void]$window.CloseMainWindow() }
        }
        Start-Sleep -Seconds 2
        $remaining = @(Get-DedicatedChromeProcessTree)
        foreach ($process in $remaining) { Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop }
        Start-Sleep -Milliseconds 500
        $remainingTree = @(Get-DedicatedChromeProcessTree)
        if ($remainingTree.Count -gt 0) { throw 'Dedicated Chrome background processes remain after controlled restart.' }
        if ((Test-ValidCdpVersion (Get-CdpVersion)) -or (Test-CdpPortListening)) { throw 'CDP port 9222 remains occupied after stopping the dedicated profile; refusing to launch another browser.' }
        }
    }
}

if (Test-CdpLaunchRequired $startupDecision) {
    $arguments = @(
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=9222',
        "--user-data-dir=`"$script:ProfilePath`"",
        '--no-first-run',
        '--no-default-browser-check',
        $script:RecoveryFeatures,
        "`"$startUrl`""
    )
    Start-Process -FilePath $chrome -ArgumentList $arguments | Out-Null
}

$cdp = $null
for ($attempt = 0; $attempt -lt 40 -and -not $cdp; $attempt++) {
    Start-Sleep -Milliseconds 500
    $candidateCdp = Get-CdpVersion
    if (Test-ValidCdpVersion $candidateCdp) { $cdp = $candidateCdp }
}
if (-not $cdp) {
    if (Test-CdpPortListening) { throw 'CDP port 9222 is occupied but did not return a valid Chrome debugging endpoint.' }
    throw 'Dedicated Chrome did not expose CDP on 127.0.0.1:9222.'
}
$processTree = @(Get-DedicatedChromeProcessTree)
$root = $processTree | Where-Object { Test-DedicatedChromeCommandLine $_.CommandLine } | Select-Object -First 1
$flagsActive = [bool]($root -and (Test-RecoveryFlags $root.CommandLine))
$targets = Invoke-RestMethod "$script:CdpBase/json/list" -TimeoutSec 3
$pageTargets = @($targets | Where-Object { $_.type -eq 'page' })
Write-Output ("Browser={0}; CDP=True; dedicated profile verified=True; recovery flags active={1}; page tabs={2}" -f $cdp.Browser, $flagsActive, $pageTargets.Count)
Write-Output "Required exact starting URL: $startUrl"
if (-not $flagsActive) { Write-Warning 'This existing Chrome process was not started with the recovery flags. Use -Restart to apply them before troubleshooting empty Playwright URL state.' }
Write-Output 'Before collection, complete any existing Access sign-in in the same profile and leave exactly one page tab at the printed URL. The collector still requires exact Playwright page.url() and exact runtime title; CDP metadata alone is not accepted.'
