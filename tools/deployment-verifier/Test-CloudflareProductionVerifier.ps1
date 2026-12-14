$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'CloudflareProductionVerifier.psm1') -Force
$script:passed=0; $script:failed=0
$root=Join-Path ([System.IO.Path]::GetTempPath()) ('pcm-cf-verifier-tests-'+[Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $root)
$versionId='cde7ee6c-3911-4730-8125-65ebaaf18896'
$bindings=@{ASSETS='assets';ESTIMATE_NOTIFY_FROM='secrets_store_secret';ESTIMATE_NOTIFY_TO='secrets_store_secret';RESEND_API_KEY='secrets_store_secret'}
function New-Responses {
    param([string]$ActiveVersion=$versionId,[double]$Percentage=100,[switch]$NoCompatibility,[switch]$NoScriptRuntime,[switch]$Malformed,[switch]$AuthFailure,[switch]$NoEtag,[switch]$TimestampCompatibilityDate,[ValidateSet('empty','missing','null','nonempty','wrong-type','invalid-array-value')][string]$FlagMode='empty',[string]$VersionResponseId=$versionId)
    $allocation=@([pscustomobject]@{version_id=$ActiveVersion;percentage=$Percentage})
    if($Percentage -lt 100){$allocation+=,[pscustomobject]@{version_id='other-version';percentage=(100-$Percentage)}}
    $deployDoc=[pscustomobject]@{success=$true;result=[pscustomobject]@{deployments=@([pscustomobject]@{id='synthetic-deployment';versions=$allocation})}}
    $compatibilityDate='2026-06-01';if($TimestampCompatibilityDate){$compatibilityDate='2026-06-01T00:00:00Z'}
    $runtimeData=[ordered]@{compatibility_date=$compatibilityDate}
    switch($FlagMode){
        'empty' {$runtimeData['compatibility_flags']=@()}
        'missing' { }
        'null' {$runtimeData['compatibility_flags']=$null}
        'nonempty' {$runtimeData['compatibility_flags']=@('test_compat_flag')}
        'wrong-type' {$runtimeData['compatibility_flags']='not-an-array'}
        'invalid-array-value' {$runtimeData['compatibility_flags']=@('valid_flag',$null)}
    }
    $runtime=[pscustomobject]$runtimeData
    if($NoCompatibility){$runtime=[pscustomobject]@{}}
    $etag='synthetic-etag';if($NoEtag){$etag=$null}
    $resources=[ordered]@{script_runtime=$runtime;script=[pscustomobject]@{etag=$etag;handlers=@('fetch')};bindings=@(
        [pscustomobject]@{name='ASSETS';type='assets';secret_text='DO_NOT_WRITE_THIS'};
        [pscustomobject]@{name='ESTIMATE_NOTIFY_FROM';type='secrets_store_secret';text='DO_NOT_WRITE_THIS'};
        [pscustomobject]@{name='ESTIMATE_NOTIFY_TO';type='secrets_store_secret';text='DO_NOT_WRITE_THIS'};
        [pscustomobject]@{name='RESEND_API_KEY';type='secrets_store_secret';text='DO_NOT_WRITE_THIS'})}
    if($NoScriptRuntime){$resources.Remove('script_runtime')}
    $versionDoc=[pscustomobject]@{success=$true;result=[pscustomobject]@{id=$VersionResponseId;number=1001;metadata=[pscustomobject]@{};resources=[pscustomobject]$resources}}
    if($Malformed){$deployDoc=[pscustomobject]@{success=$true;result=[pscustomobject]@{deployments='not-an-array'}}}
    if($AuthFailure){$deployDoc=[pscustomobject]@{success=$false;result=$null}}
    return @{deployments=$deployDoc;version=$versionDoc}
}
function Run-Case {
    param([string]$Name,[hashtable]$Responses,[string]$ExpectedResult,[string]$ExpectedCheck,[string]$ExpectedStatus,[string[]]$ExpectedFlags=@(),[string[]]$ExpectedEvidenceFlags=$null,[string]$ExpectedFlagPresence='present',[string]$ExpectedFlagType='array',[string]$ExpectedFlagStatus='PASS',[switch]$ExpectedOmittedInterpretedAsEmpty,[switch]$ExpectedInvalidFlagMember,[switch]$CheckTrafficEvidence)
    $path=Join-Path $root ($Name+'.json')
    $getApi={param($uri) if($uri -match '/deployments\?') { $doc=$Responses.deployments } else { $doc=$Responses.version }; $status=200; if($doc.success -eq $false){$status=401}; [pscustomobject]@{StatusCode=$status;Document=$doc} }.GetNewClosure()
    $r=Invoke-CloudflareProductionVerification -ExpectedVersionId $versionId -WorkerName 'newpurely' -ExpectedTrafficPercentage 100 `
        -AccountId 'synthetic-account' -ExpectedCompatibilityDate '2026-06-01' -ExpectedCompatibilityFlags $ExpectedFlags `
        -ExpectedBindings $bindings -GetApi $getApi -EvidencePath $path
    $check=@($r.Checks | Where-Object {$_.name -eq $ExpectedCheck}) | Select-Object -First 1
    $saved=Get-Content -LiteralPath $path -Raw; $savedDoc=ConvertFrom-Json -InputObject $saved
    $flagCheck=@($r.Checks | Where-Object {$_.name -eq 'compatibility flags'}) | Select-Object -First 1
    $flagEvidence=$savedDoc.api_evidence[1].result.compatibility_flags
    $flagEvidenceOk=($flagEvidence.presence -eq $ExpectedFlagPresence -and $flagEvidence.type -eq $ExpectedFlagType -and $saved -notmatch 'compatibility_flags\s*"?\s*:\s*\[\s*null')
    if($ExpectedOmittedInterpretedAsEmpty) {
        $actualFlagEvidence=@($flagEvidence.value)
        $flagEvidenceOk=$flagEvidenceOk -and $flagEvidence.omitted_interpreted_as_empty -eq $true -and ($flagEvidence.value -is [array]) -and $actualFlagEvidence.Count -eq 0
    } elseif($ExpectedInvalidFlagMember) {
        $actualFlagEvidence=@($flagEvidence.value)
        $flagEvidenceOk=$flagEvidenceOk -and $actualFlagEvidence.Count -eq 2 -and $actualFlagEvidence[0] -ceq 'valid_flag' -and $null -eq $actualFlagEvidence[1]
    } elseif($ExpectedFlagType -eq 'array'){
        $actualFlagEvidence=@($flagEvidence.value)
        $evidenceFlags=$ExpectedFlags;if($null -ne $ExpectedEvidenceFlags){$evidenceFlags=$ExpectedEvidenceFlags}
        $flagEvidenceOk=$flagEvidenceOk -and ($flagEvidence.value -is [array]) -and ($actualFlagEvidence.Count -eq $evidenceFlags.Count) -and (($actualFlagEvidence -join "`n") -ceq ($evidenceFlags -join "`n"))
    } elseif($ExpectedFlagType -eq 'string') { $flagEvidenceOk=$flagEvidenceOk -and ($flagEvidence.value -ceq 'not-an-array') }
    elseif($ExpectedFlagType -eq 'null' -or $ExpectedFlagType -eq 'missing') { $flagEvidenceOk=$flagEvidenceOk -and ($null -eq $flagEvidence.value) }
    $trafficEvidenceOk=$true
    if($CheckTrafficEvidence){
        $allocationEvidence=$savedDoc.api_evidence[0].result.deployments.value[0].versions.value[0]
        $trafficEvidenceOk=($allocationEvidence.version_id.presence -eq 'present' -and $allocationEvidence.version_id.type -eq 'string' -and $allocationEvidence.version_id.value -eq $versionId -and $allocationEvidence.percentage.presence -eq 'present' -and $allocationEvidence.percentage.type -eq 'number' -and [double]$allocationEvidence.percentage.value -eq 100 -and $savedDoc.observed_production_allocations[0].version_id.value -eq $versionId)
    }
    $ok=($r.Result -eq $ExpectedResult -and $null -ne $check -and $check.status -eq $ExpectedStatus -and $null -ne $flagCheck -and $flagCheck.status -eq $ExpectedFlagStatus -and $flagEvidenceOk -and $trafficEvidenceOk -and $saved -notmatch 'DO_NOT_WRITE_THIS')
    if($ok){$script:passed++;"PASS TEST: $Name";if($Name -eq 'success'){$sample=[ordered]@{compatibility_flags=$flagEvidence;active_allocation=$savedDoc.api_evidence[0].result.deployments.value[0].versions.value[0]};'EXAMPLE SANITIZED EVIDENCE: '+(ConvertTo-Json -InputObject $sample -Compress -Depth 8)}}else{$script:failed++;"FAIL TEST: $Name (result=$($r.Result), check=$($check.status), flags=$($flagCheck.status), evidence=$($flagEvidence.presence)/$($flagEvidence.type)); checks=" + (($r.Checks | ForEach-Object { $_.name+':'+$_.status }) -join ',')}
}
function Run-DiagnosticCase {
    param([string]$Name,[string]$Mode,[string]$ExpectedCategory,[string]$ExpectedException,[Nullable[int]]$ExpectedStatus=$null)
    $path=Join-Path $root ($Name+'.json')
    $responses=New-Responses
    $getApi={
        param($uri)
        if($uri -match '/deployments\?'){
            switch($Mode){
                'http401' { return [pscustomobject]@{StatusCode=401;Document=[pscustomobject]@{success=$false;result=$null;errors=@(@{message='SECRET_CANARY_RESPONSE'})}} }
                'http403' { return [pscustomobject]@{StatusCode=403;Document=[pscustomobject]@{success=$false;result=$null;errors=@(@{message='SECRET_CANARY_RESPONSE'})}} }
                'dns' { throw [System.Net.WebException]::new('SECRET_CANARY_EXCEPTION',[System.Net.WebExceptionStatus]::NameResolutionFailure) }
                'tls' { throw [System.Net.WebException]::new('SECRET_CANARY_EXCEPTION',[System.Net.WebExceptionStatus]::SecureChannelFailure) }
                'malformed-request' { throw [System.UriFormatException]::new('SECRET_CANARY_EXCEPTION') }
                'unknown' { throw [System.Exception]::new('SECRET_CANARY_EXCEPTION') }
            }
        }
        [pscustomobject]@{StatusCode=200;Document=$responses.version}
    }.GetNewClosure()
    $r=Invoke-CloudflareProductionVerification -ExpectedVersionId $versionId -WorkerName 'newpurely' -ExpectedTrafficPercentage 100 `
        -AccountId 'synthetic-account' -ExpectedCompatibilityDate '2026-06-01' -ExpectedCompatibilityFlags @() `
        -ExpectedBindings $bindings -GetApi $getApi -EvidencePath $path
    $saved=Get-Content -LiteralPath $path -Raw; $doc=ConvertFrom-Json -InputObject $saved
    $entry=$doc.api_evidence[0]; $check=@($r.Checks | Where-Object {$_.name -eq 'deployments'}) | Select-Object -First 1
    $statusOk=if($null -eq $ExpectedStatus){$null -eq $entry.error.http_status}else{[int]$entry.error.http_status -eq $ExpectedStatus}
    $ok=($r.Result -eq 'BLOCKED' -and $entry.error.category -eq $ExpectedCategory -and $entry.error.exception_type -eq $ExpectedException -and $statusOk -and $check.detail -match [regex]::Escape($ExpectedCategory) -and $saved -notmatch 'SECRET_CANARY|Authorization|Bearer\s')
    if($ok){$script:passed++;"PASS TEST: $Name"}else{$script:failed++;"FAIL TEST: $Name (category=$($entry.error.category), exception=$($entry.error.exception_type), status=$($entry.error.http_status)); detail=$($check.detail)"}
}
try {
    Run-Case 'success' (New-Responses) 'PASS' 'active version and traffic' 'PASS' -CheckTrafficEvidence
    Run-Case 'explicit-empty-flags' (New-Responses -FlagMode empty) 'PASS' 'compatibility flags' 'PASS'
    Run-Case 'omitted-flags-empty-expected' (New-Responses -FlagMode missing) 'PASS' 'compatibility flags' 'PASS' -ExpectedFlagPresence 'missing' -ExpectedFlagType 'missing' -ExpectedOmittedInterpretedAsEmpty
    Run-Case 'omitted-flags-nonempty-expected' (New-Responses -FlagMode missing) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlags @('test_compat_flag') -ExpectedFlagPresence 'missing' -ExpectedFlagType 'missing' -ExpectedOmittedInterpretedAsEmpty -ExpectedFlagStatus 'BLOCKED'
    Run-Case 'null-flags' (New-Responses -FlagMode null) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlagPresence 'present' -ExpectedFlagType 'null' -ExpectedFlagStatus 'BLOCKED'
    Run-Case 'nonempty-flags' (New-Responses -FlagMode nonempty) 'PASS' 'compatibility flags' 'PASS' -ExpectedFlags @('test_compat_flag')
    Run-Case 'flags-mismatch' (New-Responses -FlagMode nonempty) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlags @('other_flag') -ExpectedEvidenceFlags @('test_compat_flag') -ExpectedFlagStatus 'BLOCKED'
    Run-Case 'unexpected-flags-type' (New-Responses -FlagMode wrong-type) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlagPresence 'present' -ExpectedFlagType 'string' -ExpectedFlagStatus 'BLOCKED'
    Run-Case 'invalid-flags-array-member' (New-Responses -FlagMode invalid-array-value) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlagStatus 'BLOCKED' -ExpectedInvalidFlagMember
    Run-Case 'timestamp-compatibility-date' (New-Responses -TimestampCompatibilityDate) 'PASS' 'compatibility date' 'PASS'
    Run-Case 'incorrect-version' (New-Responses -ActiveVersion 'bc50ed35-d23f-4cd5-84cc-15d7e3604787') 'MISMATCH' 'active version and traffic' 'MISMATCH'
    Run-Case 'unexpected-traffic' (New-Responses -Percentage 60) 'MISMATCH' 'active version and traffic' 'MISMATCH'
    Run-Case 'missing-compatibility' (New-Responses -NoCompatibility) 'BLOCKED' 'compatibility date' 'BLOCKED' -ExpectedFlagPresence 'missing' -ExpectedFlagType 'missing' -ExpectedOmittedInterpretedAsEmpty
    Run-Case 'missing-script-runtime' (New-Responses -NoScriptRuntime) 'BLOCKED' 'compatibility flags' 'BLOCKED' -ExpectedFlagPresence 'missing' -ExpectedFlagType 'missing' -ExpectedFlagStatus 'BLOCKED'
    Run-Case 'malformed-deployments' (New-Responses -Malformed) 'BLOCKED' 'active version and traffic' 'BLOCKED'
    Run-Case 'authentication-failure' (New-Responses -AuthFailure) 'BLOCKED' 'deployments' 'BLOCKED'
    Run-Case 'version-id-inconsistent' (New-Responses -VersionResponseId 'bc50ed35-d23f-4cd5-84cc-15d7e3604787') 'MISMATCH' 'version identity' 'MISMATCH'
    Run-Case 'missing-script-fingerprint' (New-Responses -NoEtag) 'BLOCKED' 'version source fingerprint' 'BLOCKED'
    Run-DiagnosticCase 'http-401-diagnostic' 'http401' 'HTTP authentication rejection' 'None' 401
    Run-DiagnosticCase 'http-403-diagnostic' 'http403' 'API permission rejection' 'None' 403
    Run-DiagnosticCase 'dns-diagnostic' 'dns' 'DNS or connection failure' 'WebException'
    Run-DiagnosticCase 'tls-diagnostic' 'tls' 'TLS failure' 'WebException'
    Run-DiagnosticCase 'request-format-diagnostic' 'malformed-request' 'Request formatting failure' 'UriFormatException'
    Run-DiagnosticCase 'unknown-diagnostic' 'unknown' 'Unknown failure' 'Exception'
    foreach ($rollbackMode in @('correct','wrong','unavailable')) {
        $responses=New-Responses
        $responses.version.result.resources.script_runtime | Add-Member -NotePropertyName assets -NotePropertyValue ([pscustomobject]@{html_handling='none';not_found_handling='none';raw_run_worker_first=$true;base_path='/';raw_redirects="/old /new 301`n"})
        $rollbackId='22222222-2222-4222-8222-222222222222'
        $getApi={param($uri)
            if($uri -match '/deployments\?'){return [pscustomobject]@{StatusCode=200;Document=$responses.deployments}}
            if($uri.EndsWith('/'+$rollbackId)){
                if($rollbackMode -eq 'unavailable'){return [pscustomobject]@{StatusCode=403;Document=[pscustomobject]@{success=$false;result=$null}}}
                $id=$rollbackId;if($rollbackMode -eq 'wrong'){$id=$versionId}
                return [pscustomobject]@{StatusCode=200;Document=[pscustomobject]@{success=$true;result=[pscustomobject]@{id=$id;number=99;confidential='DO_NOT_WRITE_THIS'}}}
            }
            return [pscustomobject]@{StatusCode=200;Document=$responses.version}
        }.GetNewClosure()
        $path=Join-Path $root ('rollback-'+$rollbackMode+'.json')
        $r=Invoke-CloudflareProductionVerification -ExpectedVersionId $versionId -WorkerName newpurely -ExpectedTrafficPercentage 100 -AccountId synthetic -ExpectedCompatibilityDate '2026-06-01' -ExpectedCompatibilityFlags @() -ExpectedBindings $bindings -GetApi $getApi -EvidencePath $path -ExpectedRollbackVersionId $rollbackId
        $saved=Get-Content -LiteralPath $path -Raw;$doc=$saved|ConvertFrom-Json
        $expectedResult=@{correct='PASS';wrong='MISMATCH';unavailable='BLOCKED'}[$rollbackMode]
        $hash=[Security.Cryptography.SHA256]::Create();try{$expectedHash=([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes("/old /new 301`n")))).Replace('-','').ToLowerInvariant()}finally{$hash.Dispose()}
        if($r.Result -eq $expectedResult -and $doc.api_evidence[1].result.redirects_sha256.value -eq $expectedHash -and $doc.api_evidence[1].result.asset_settings.run_worker_first.value -eq $true -and $doc.observed_version_id -eq $versionId -and $saved -notmatch 'DO_NOT_WRITE_THIS'){$script:passed++;"PASS TEST: fresh-assets-redirects-and-rollback-$rollbackMode"}else{$script:failed++;"FAIL TEST: fresh-assets-redirects-and-rollback-$rollbackMode"}
    }
    $credentialDiagnostic=Get-CfFailureDiagnostic -Exception ([System.InvalidOperationException]::new('SECRET_CANARY_CREDENTIAL')) -Phase Credential
    if($credentialDiagnostic.category -eq 'Credential retrieval failure' -and $credentialDiagnostic.exception_type -eq 'InvalidOperationException' -and $null -eq $credentialDiagnostic.http_status -and (ConvertTo-Json $credentialDiagnostic -Compress) -notmatch 'SECRET_CANARY'){$script:passed++;'PASS TEST: credential-retrieval-diagnostic'}else{$script:failed++;'FAIL TEST: credential-retrieval-diagnostic'}
} finally { Remove-Item -LiteralPath $root -Recurse -Force }
"TEST SUMMARY: $script:passed passed; $script:failed failed"
if($script:failed -gt 0){exit 1}
