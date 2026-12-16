[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Plan','Snapshot','VerifyLocal','Encrypt','Verify','Restore','Finish','RecoverWorktree')][string]$Action,
    [string]$Destination,
    [string]$Repository = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
    [string]$Deployment = (Join-Path $HOME 'PCM-deployment'),
    [ValidateSet('pilot','full')][string]$Scope = 'pilot',
    [string]$Previous,
    [string]$EncryptedDestination,
    [string]$ArchiveDirectory,
    [string]$RestoreDestination,
    [ValidatePattern('^$|^[a-f0-9]{64}$')][string]$ExpectedArchiveSha256,
    [string]$PayloadRoot,
    [int]$WorktreeIndex = -1,
    [ValidatePattern('^$|^[a-f0-9]{64}$')][string]$ExpectedManifestSha256,
    [string]$BinaryApprovalFile,
    [ValidatePattern('^$|^[a-f0-9]{64}$')][string]$BinaryApprovalSha256,
    [string]$HistoricalFile,
    [ValidatePattern('^$|^[a-f0-9]{64}$')][string]$HistoricalSha256,
    [string]$SevenZip = 'C:\Program Files\7-Zip\7z.exe'
)
$ErrorActionPreference = 'Stop'
if ($ArchiveDirectory) {
    if ($Action -ne 'Restore' -or $Destination -or $EncryptedDestination -or -not $RestoreDestination -or -not $ExpectedArchiveSha256) {
        throw 'External restore requires only ArchiveDirectory, RestoreDestination and ExpectedArchiveSha256.'
    }
} elseif ($ExpectedArchiveSha256) {
    throw 'ExpectedArchiveSha256 requires an external ArchiveDirectory.'
}
if ($Action -eq 'RecoverWorktree') {
    if (-not $PayloadRoot -or $WorktreeIndex -lt 0 -or -not $RestoreDestination -or -not $ExpectedManifestSha256 -or $Destination -or $ArchiveDirectory -or $EncryptedDestination) { throw 'RecoverWorktree requires a payload, index, new destination and independent manifest checksum.' }
} elseif ($PayloadRoot -or $WorktreeIndex -ge 0 -or $ExpectedManifestSha256) { throw 'Worktree recovery inputs require RecoverWorktree.' }
if ($Action -notin @('Plan','RecoverWorktree') -and -not $Destination -and -not $ArchiveDirectory) {
    throw 'Supply a snapshot destination or complete external restoration parameters.'
}
if ($EncryptedDestination -and $Action -notin @('Encrypt','Verify','Finish','Restore')) { throw 'EncryptedDestination is not valid for this action.' }
if ($RestoreDestination -and $Action -notin @('Restore','RecoverWorktree')) { throw 'RestoreDestination applies only to Restore or RecoverWorktree.' }
if ($Previous -and $Action -ne 'Snapshot') { throw 'Previous applies only to Snapshot.' }
if ($BinaryApprovalFile -or $BinaryApprovalSha256) {
    if ($Action -notin @('Plan','Snapshot') -or -not $BinaryApprovalFile -or -not $BinaryApprovalSha256) {
        throw 'Binary approval requires a file and independent SHA-256 for Plan or Snapshot.'
    }
}
if ($HistoricalFile -or $HistoricalSha256) {
    if ($Action -notin @('Plan','Snapshot') -or -not $HistoricalFile -or -not $HistoricalSha256) { throw 'Historical coverage requires an independently pinned policy for Plan or Snapshot.' }
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$arguments = @(
    (Join-Path $PSScriptRoot 'backup.mjs'), $Action.ToLowerInvariant(),
    '--repo', [IO.Path]::GetFullPath($Repository),
    '--deployment', [IO.Path]::GetFullPath($Deployment),
    '--mode', $Scope, '--7zip', [IO.Path]::GetFullPath($SevenZip)
)
if ($Destination) { $arguments += @('--destination', [IO.Path]::GetFullPath($Destination)) }
if ($Previous) { $arguments += @('--previous', [IO.Path]::GetFullPath($Previous)) }
if ($EncryptedDestination) { $arguments += @('--encrypted-destination', [IO.Path]::GetFullPath($EncryptedDestination)) }
if ($ArchiveDirectory) { $arguments += @('--archive-directory', [IO.Path]::GetFullPath($ArchiveDirectory)) }
if ($RestoreDestination) { $arguments += @('--restore-destination', [IO.Path]::GetFullPath($RestoreDestination)) }
if ($ExpectedArchiveSha256) { $arguments += @('--expected-archive-sha256', $ExpectedArchiveSha256) }
if ($PayloadRoot) { $arguments += @('--payload-root', [IO.Path]::GetFullPath($PayloadRoot), '--worktree-index', [string]$WorktreeIndex, '--expected-manifest-sha256', $ExpectedManifestSha256) }
if ($BinaryApprovalFile) { $arguments += @('--binary-approval-file', [IO.Path]::GetFullPath($BinaryApprovalFile), '--binary-approval-sha256', $BinaryApprovalSha256) }
if ($HistoricalFile) { $arguments += @('--historical-file', [IO.Path]::GetFullPath($HistoricalFile), '--historical-sha256', $HistoricalSha256) }
& $node @arguments
exit $LASTEXITCODE
