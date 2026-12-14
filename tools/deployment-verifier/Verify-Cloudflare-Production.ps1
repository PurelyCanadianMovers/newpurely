[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$ExpectedVersionId,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_-]+$')][string]$WorkerName,
    [Parameter(Mandatory)][ValidateRange(0.000001,100)][double]$ExpectedTrafficPercentage,
    [string]$AccountId = '87d37152261b38bd2744258ef6120ec7',
    [string]$ExpectedCompatibilityDate = '2026-06-01',
    [AllowEmptyCollection()][string[]]$ExpectedCompatibilityFlags = @(),
    [System.Collections.IDictionary]$ExpectedBindings = @{
        ASSETS='assets'; ESTIMATE_NOTIFY_FROM='secrets_store_secret';
        ESTIMATE_NOTIFY_TO='secrets_store_secret'; RESEND_API_KEY='secrets_store_secret'
    },
    [string]$ExpectedConfigurationBase64,
    [ValidatePattern('^$|^[0-9a-fA-F-]{36}$')][string]$ExpectedRollbackVersionId,
    [Parameter(Mandatory)][string]$EvidencePath
)
$ErrorActionPreference = 'Stop'
if ($ExpectedConfigurationBase64) {
    $configuration = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ExpectedConfigurationBase64)) | ConvertFrom-Json
    $ExpectedCompatibilityDate = [string]$configuration.compatibility_date
    $ExpectedCompatibilityFlags = @($configuration.compatibility_flags)
    $ExpectedBindings = @{}
    foreach ($entry in @($configuration.asset_binding) + @($configuration.secret_binding_names_types)) {
        $pair = ([string]$entry).Split(':')
        if ($pair.Count -ne 2 -or -not $pair[0] -or -not $pair[1] -or $ExpectedBindings.ContainsKey($pair[0])) { throw 'Invalid expected binding metadata.' }
        $ExpectedBindings[$pair[0]] = $pair[1]
    }
}
Import-Module (Join-Path $PSScriptRoot 'CloudflareProductionVerifier.psm1') -Force

$credentialTarget = 'PCM-Cloudflare-API-Token'
if (-not ('PCM.ProductionVerifier.Native' -as [type])) {
    $native = @'
using System;
using System.Runtime.InteropServices;
namespace PCM.ProductionVerifier {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public struct CREDENTIAL {
  public UInt32 Flags; public UInt32 Type; public IntPtr TargetName; public IntPtr Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public UInt32 CredentialBlobSize; public IntPtr CredentialBlob; public UInt32 Persist;
  public UInt32 AttributeCount; public IntPtr Attributes; public IntPtr TargetAlias; public IntPtr UserName;
 }
 public static class Native {
  [DllImport("Advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)] public static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);
  [DllImport("Advapi32.dll", EntryPoint="CredFree", SetLastError=false)] public static extern void CredFree(IntPtr credential);
 }
}
'@
    Add-Type -TypeDefinition $native
}
function Get-ReadOnlyTokenSecureString {
    $ptr = [IntPtr]::Zero; $secure = New-Object System.Security.SecureString
    try {
        if (-not [PCM.ProductionVerifier.Native]::CredRead($credentialTarget,1,0,[ref]$ptr) -or -not $ptr) { throw 'unavailable' }
        $credential = [Runtime.InteropServices.Marshal]::PtrToStructure($ptr,[type][PCM.ProductionVerifier.CREDENTIAL])
        if ($credential.CredentialBlobSize -lt 2 -or ($credential.CredentialBlobSize % 2) -ne 0 -or -not $credential.CredentialBlob) { throw 'unavailable' }
        for ($offset=0; $offset -lt $credential.CredentialBlobSize; $offset+=2) {
            $character = [Runtime.InteropServices.Marshal]::ReadInt16($credential.CredentialBlob,$offset)
            if ($character -eq 0) { break }
            $secure.AppendChar([char]([UInt16]$character))
        }
        if ($secure.Length -eq 0) { throw 'unavailable' }
        $secure.MakeReadOnly(); return $secure
    } catch { $secure.Dispose(); throw }
    finally { if ($ptr) { [PCM.ProductionVerifier.Native]::CredFree($ptr) } }
}
function Invoke-CloudflareGet {
    param([string]$Uri,[string]$Token)
    $request=$null; $response=$null; $reader=$null
    try {
        $request=[System.Net.HttpWebRequest]::Create([Uri]$Uri)
        $request.Method='GET'; $request.AllowAutoRedirect=$false; $request.Timeout=30000; $request.ReadWriteTimeout=30000
        $request.Accept='application/json'; $request.UserAgent='PCM-read-only-production-verifier/1.0'
        $request.Headers['Authorization']='Bearer '+$Token
        $response=[System.Net.HttpWebResponse]$request.GetResponse()
        $reader=New-Object System.IO.StreamReader($response.GetResponseStream())
        $body=$reader.ReadToEnd(); $document=$null
        try { $document=ConvertFrom-Json -InputObject $body -ErrorAction Stop } catch { }
        return [pscustomobject]@{ StatusCode=[int]$response.StatusCode; Document=$document }
    } catch [System.Net.WebException] {
        $status=0; $document=$null
        if ($_.Exception.Response) {
            $response=[System.Net.HttpWebResponse]$_.Exception.Response; $status=[int]$response.StatusCode
            try { $reader=New-Object System.IO.StreamReader($response.GetResponseStream()); $body=$reader.ReadToEnd(); $document=ConvertFrom-Json -InputObject $body -ErrorAction Stop } catch { }
        }
        return [pscustomobject]@{ StatusCode=$status; Document=$document }
    } catch { throw 'Cloudflare GET failed; details suppressed; no retry was attempted.' }
    finally {
        if ($reader) { try { $reader.Dispose() } catch {} }
        if ($response) { try { $response.Close() } catch {} }
        if ($request) { try { $request.Headers.Remove('Authorization') } catch {} }
        $body=$null; $document=$null
    }
}

if (-not $IsWindows -and $PSVersionTable.PSVersion.Major -ge 6) {
    Write-Error 'Credential Manager authentication requires Windows.' -ErrorAction Continue
    exit 3
}
$secureToken=$null; $tokenPointer=[IntPtr]::Zero; $plainToken=$null
$diagnosticPhase='Credential'
try {
    $secureToken=Get-ReadOnlyTokenSecureString
    $tokenPointer=[Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($secureToken)
    $plainToken=[Runtime.InteropServices.Marshal]::PtrToStringUni($tokenPointer)
    $diagnosticPhase='Request'
    $transport = { param($uri) Invoke-CloudflareGet -Uri $uri -Token $plainToken }
    $result=Invoke-CloudflareProductionVerification -ExpectedVersionId $ExpectedVersionId -WorkerName $WorkerName `
        -ExpectedTrafficPercentage $ExpectedTrafficPercentage -AccountId $AccountId `
        -ExpectedCompatibilityDate $ExpectedCompatibilityDate -ExpectedCompatibilityFlags $ExpectedCompatibilityFlags `
        -ExpectedBindings $ExpectedBindings -GetApi $transport -EvidencePath $EvidencePath -ExpectedRollbackVersionId $ExpectedRollbackVersionId
    foreach ($check in $result.Checks) { '{0}: {1} — {2}' -f $check.status,$check.name,$check.detail }
    'RESULT: ' + $result.Result
    'Evidence: ' + $result.EvidencePath
    if ($result.Result -eq 'PASS') { exit 0 }
    if ($result.Result -eq 'MISMATCH') { exit 2 }
    exit 3
} catch {
    $diagnostic=Get-CfFailureDiagnostic -Exception $_.Exception -Phase $diagnosticPhase
    'BLOCKED: category: {0}; exception: {1}; HTTP status: unavailable.' -f $diagnostic.category,$diagnostic.exception_type
    exit 3
} finally {
    if ($tokenPointer) { [Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($tokenPointer) }
    $plainToken=$null
    if ($secureToken) { $secureToken.Dispose() }
}
