Set-StrictMode -Version 2.0

function Get-CfField {
    param($Object, [string]$Name)
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -ne $property) {
        if ($property.Value -is [array]) { Write-Output -NoEnumerate $property.Value } else { return $property.Value }
        return
    }
    if ($Object -is [System.Collections.IDictionary] -and $Object.Contains($Name)) {
        if ($Object[$Name] -is [array]) { Write-Output -NoEnumerate $Object[$Name] } else { return $Object[$Name] }
        return
    }
    return $null
}

function Get-CfPropertyRecord {
    param($Object, [string]$Name)
    $present = $false
    $value = $null
    if ($null -ne $Object) {
        if ($Object -is [System.Collections.IDictionary]) {
            if ($Object.Contains($Name)) { $present = $true; $value = $Object[$Name] }
        } else {
            $property = $Object.PSObject.Properties[$Name]
            if ($null -ne $property) { $present = $true; $value = $property.Value }
        }
    }
    $type = 'missing'
    if ($present) {
        if ($null -eq $value) { $type = 'null' }
        elseif ($value -is [array]) { $type = 'array' }
        elseif ($value -is [string]) { $type = 'string' }
        elseif ($value -is [bool]) { $type = 'boolean' }
        elseif ($value -is [System.ValueType]) { $type = 'number' }
        else { $type = 'object' }
    }
    [pscustomobject]@{ Present=$present; Type=$type; Value=$value }
}

function Get-CfFieldEvidence {
    param($Object, [string]$Name)
    $record = Get-CfPropertyRecord $Object $Name
    [ordered]@{ presence=$(if ($record.Present) {'present'} else {'missing'}); type=$record.Type; value=$record.Value }
}

function Get-CfCompatibilityFlagRecord {
    param($Runtime)
    if ($null -eq $Runtime -or ($Runtime -isnot [System.Collections.IDictionary] -and $Runtime -isnot [pscustomobject])) {
        return [pscustomobject]@{ Present=$false; Type='missing'; Value=$null; Path='resources.script_runtime.compatibility_flags'; ParentValid=$false; OmittedInterpretedAsEmpty=$false }
    }
    $record = Get-CfPropertyRecord $Runtime 'compatibility_flags'
    $record | Add-Member -NotePropertyName Path -NotePropertyValue 'resources.script_runtime.compatibility_flags'
    $record | Add-Member -NotePropertyName ParentValid -NotePropertyValue $true
    $record | Add-Member -NotePropertyName OmittedInterpretedAsEmpty -NotePropertyValue (-not $record.Present)
    if (-not $record.Present) {
        $record.Type = 'array'
        $record.Value = @()
    }
    $record
}

function Get-CfCompatibilityDateRecord {
    param($Version)
    $resources = Get-CfField $Version 'resources'
    $runtime = Get-CfField $resources 'script_runtime'
    $record = Get-CfPropertyRecord $runtime 'compatibility_date'
    $path = 'resources.script_runtime.compatibility_date'
    if (-not $record.Present) {
        $metadata = Get-CfField $Version 'metadata'
        $record = Get-CfPropertyRecord $metadata 'compatibility_date'
        $path = 'metadata.compatibility_date'
    }
    if (-not $record.Present) {
        $record = Get-CfPropertyRecord $Version 'compatibility_date'
        $path = 'compatibility_date'
    }
    $record | Add-Member -NotePropertyName Path -NotePropertyValue $path
    $record
}

function New-CfCheck {
    param([string]$Name, [ValidateSet('PASS','BLOCKED','MISMATCH')][string]$Status, [string]$Detail)
    [pscustomobject]@{ name = $Name; status = $Status; detail = $Detail }
}

function Get-CfFailureDiagnostic {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]$Exception,
        [ValidateSet('Request','Credential')][string]$Phase='Request',
        [Nullable[int]]$HttpStatus=$null
    )
    $exceptionType = 'Unknown'
    if ($null -ne $Exception) {
        try { $exceptionType = [string]$Exception.GetType().Name } catch { }
    }
    if ([string]::IsNullOrWhiteSpace($exceptionType) -or $exceptionType -notmatch '^[A-Za-z][A-Za-z0-9_]{0,79}$') { $exceptionType='Unknown' }

    $status = $HttpStatus
    if ($null -eq $status -and $null -ne $Exception) {
        try { if ($null -ne $Exception.Response -and $null -ne $Exception.Response.StatusCode) { $status=[int]$Exception.Response.StatusCode } } catch { }
    }
    $category = 'Unknown failure'
    if ($Phase -eq 'Credential') { $category='Credential retrieval failure' }
    elseif ($null -ne $status -and $status -eq 401) { $category='HTTP authentication rejection' }
    elseif ($null -ne $status -and $status -eq 403) { $category='API permission rejection' }
    elseif ($Exception -is [System.UriFormatException] -or $Exception -is [System.ArgumentException]) { $category='Request formatting failure' }
    elseif ($Exception -is [System.Net.WebException]) {
        switch ([string]$Exception.Status) {
            'NameResolutionFailure' { $category='DNS or connection failure' }
            'ProxyNameResolutionFailure' { $category='DNS or connection failure' }
            'ConnectFailure' { $category='DNS or connection failure' }
            'SecureChannelFailure' { $category='TLS failure' }
            'TrustFailure' { $category='TLS failure' }
            'ReceiveFailure' { $category='DNS or connection failure' }
            'SendFailure' { $category='DNS or connection failure' }
        }
        if ($category -eq 'Unknown failure' -and $Exception.InnerException -is [System.Security.Authentication.AuthenticationException]) { $category='TLS failure' }
        if ($category -eq 'Unknown failure' -and $Exception.InnerException -is [System.Net.Sockets.SocketException]) {
            if ([string]$Exception.InnerException.SocketErrorCode -in @('HostNotFound','TryAgain','NoData','NoRecovery')) { $category='DNS or connection failure' }
            elseif ([string]$Exception.InnerException.SocketErrorCode -in @('ConnectionRefused','TimedOut','NetworkUnreachable','HostUnreachable')) { $category='DNS or connection failure' }
        }
    }
    elseif ($Exception -is [System.Security.Authentication.AuthenticationException]) { $category='TLS failure' }

    [pscustomobject]@{
        category=$category
        exception_type=$exceptionType
        http_status=$(if ($null -ne $status) { [int]$status } else { $null })
    }
}

function Test-CfCompatibilityDate {
    param([string]$Observed, [string]$Expected)
    if ($Observed -ceq $Expected) { return $true }
    $parsed = [DateTimeOffset]::MinValue
    $style = [System.Globalization.DateTimeStyles]::AssumeUniversal
    if ([DateTimeOffset]::TryParse($Observed,[System.Globalization.CultureInfo]::InvariantCulture,$style,[ref]$parsed)) {
        return ($parsed.Offset -eq [TimeSpan]::Zero -and $parsed.UtcDateTime.ToString('yyyy-MM-dd') -ceq $Expected -and $parsed.TimeOfDay -eq [TimeSpan]::Zero)
    }
    return $false
}

function Invoke-CloudflareProductionVerification {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$ExpectedVersionId,
        [Parameter(Mandatory)][string]$WorkerName,
        [Parameter(Mandatory)][ValidateRange(0.000001,100)][double]$ExpectedTrafficPercentage,
        [Parameter(Mandatory)][string]$AccountId,
        [Parameter(Mandatory)][string]$ExpectedCompatibilityDate,
        [Parameter(Mandatory)][AllowEmptyCollection()][string[]]$ExpectedCompatibilityFlags,
        [Parameter(Mandatory)][System.Collections.IDictionary]$ExpectedBindings,
        [Parameter(Mandatory)][scriptblock]$GetApi,
        [Parameter(Mandatory)][string]$EvidencePath,
        [string]$ExpectedRollbackVersionId
    )

    $parent = Split-Path -Parent $EvidencePath
    if (-not [string]::IsNullOrWhiteSpace($parent) -and -not (Test-Path -LiteralPath $parent -PathType Container)) { throw 'Evidence directory does not exist; it will not be created.' }
    if (Test-Path -LiteralPath $EvidencePath) { throw 'Evidence file already exists; choose a new path to avoid replacing prior evidence.' }
    $checks = New-Object 'System.Collections.Generic.List[object]'
    $evidence = New-Object 'System.Collections.Generic.List[object]'
    $activeAllocations = @()
    $observedVersionId = $null
    $base = 'https://api.cloudflare.com/client/v4/accounts/' + $AccountId
    $routes = @(
        [pscustomobject]@{ key='deployments'; uri="$base/workers/scripts/$WorkerName/deployments?per_page=1" },
        [pscustomobject]@{ key='version'; uri="$base/workers/scripts/$WorkerName/versions/$ExpectedVersionId" }
    )
    $docs = @{}
    if ($ExpectedRollbackVersionId) {
        if ($ExpectedRollbackVersionId -eq $ExpectedVersionId -or $ExpectedRollbackVersionId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'Invalid rollback version reference.' }
        $routes += [pscustomobject]@{ key='rollback'; uri="$base/workers/scripts/$WorkerName/versions/$ExpectedRollbackVersionId" }
    }
    $requestFailed = $false
    foreach ($route in $routes) {
        try {
            $response = & $GetApi $route.uri
            $statusCode = [int](Get-CfField $response 'StatusCode')
            $document = Get-CfField $response 'Document'
            $apiSuccess = Get-CfField $document 'success'
            $result = Get-CfField $document 'result'
            $entry = [ordered]@{ endpoint=$route.uri; http_status=$statusCode; success=($apiSuccess -eq $true) }
            if ($route.key -eq 'deployments') {
                $deploymentRecord = Get-CfPropertyRecord $result 'deployments'
                $safeDeployments = @()
                if ($deploymentRecord.Present -and $deploymentRecord.Type -eq 'array') { foreach ($deployment in $deploymentRecord.Value) {
                    $versionRecord = Get-CfPropertyRecord $deployment 'versions'
                    $safeVersions = @()
                    if ($versionRecord.Present -and $versionRecord.Type -eq 'array') { foreach ($version in $versionRecord.Value) {
                        $safeVersions += [ordered]@{
                            version_id=(Get-CfFieldEvidence $version 'version_id')
                            percentage=(Get-CfFieldEvidence $version 'percentage')
                        }
                    } }
                    $versionEvidenceValue = $null
                    if ($versionRecord.Type -eq 'array') { $versionEvidenceValue = $safeVersions }
                    $safeDeployments += [ordered]@{
                        id=(Get-CfFieldEvidence $deployment 'id')
                        versions=[ordered]@{ presence=$(if($versionRecord.Present){'present'}else{'missing'}); type=$versionRecord.Type; value=$versionEvidenceValue }
                    }
                } }
                if ($safeDeployments.Count -gt 0 -and $safeDeployments[0].versions.type -eq 'array') { $activeAllocations = $safeDeployments[0].versions.value }
                $deploymentEvidenceValue = $null
                if ($deploymentRecord.Type -eq 'array') { $deploymentEvidenceValue = $safeDeployments }
                $entry['result'] = [ordered]@{ deployments=[ordered]@{ presence=$(if($deploymentRecord.Present){'present'}else{'missing'}); type=$deploymentRecord.Type; value=$deploymentEvidenceValue } }
            } elseif ($route.key -eq 'rollback') {
                $entry['result'] = [ordered]@{ id=(Get-CfFieldEvidence $result 'id'); number=(Get-CfFieldEvidence $result 'number') }
            } else {
                $metadata = Get-CfField $result 'metadata'
                $resources = Get-CfField $result 'resources'
                $runtime = Get-CfField $resources 'script_runtime'
                $bindings = Get-CfField $resources 'bindings'
                if ($null -eq $bindings) { $bindings = Get-CfField $result 'bindings' }
                $safeBindings = @()
                foreach ($binding in @($bindings)) {
                    $safeBindings += [ordered]@{ name=(Get-CfFieldEvidence $binding 'name'); type=(Get-CfFieldEvidence $binding 'type') }
                }
                $dateRecord = Get-CfCompatibilityDateRecord $result
                $flagsRecord = Get-CfCompatibilityFlagRecord $runtime
                $flagsEvidenceValue = $null
                if ($flagsRecord.OmittedInterpretedAsEmpty) { $flagsEvidenceValue = [object[]]@() }
                elseif ($flagsRecord.Type -eq 'array' -or ($flagsRecord.Present -and $flagsRecord.Type -ne 'null')) { $flagsEvidenceValue = $flagsRecord.Value }
                $scriptInfo = Get-CfField $resources 'script'
                $entry['result'] = [ordered]@{
                    id=(Get-CfFieldEvidence $result 'id'); number=(Get-CfFieldEvidence $result 'number');
                    compatibility_date=[ordered]@{ path=$dateRecord.Path; presence=$(if($dateRecord.Present){'present'}else{'missing'}); type=$dateRecord.Type; value=$dateRecord.Value };
                    compatibility_flags=[ordered]@{ path=$flagsRecord.Path; presence=$(if($flagsRecord.Present){'present'}else{'missing'}); type=$(if($flagsRecord.OmittedInterpretedAsEmpty){'missing'}else{$flagsRecord.Type}); value=$flagsEvidenceValue; omitted_interpreted_as_empty=$flagsRecord.OmittedInterpretedAsEmpty };
                    script_etag=(Get-CfFieldEvidence $scriptInfo 'etag'); script_handlers=(Get-CfFieldEvidence $scriptInfo 'handlers');
                    last_deployed_from=(Get-CfFieldEvidence $scriptInfo 'last_deployed_from');
                    usage_model=(Get-CfFieldEvidence $runtime 'usage_model'); migration_tag=(Get-CfFieldEvidence $runtime 'migration_tag');
                    cpu_ms=(Get-CfFieldEvidence (Get-CfField $runtime 'limits') 'cpu_ms'); bindings=$safeBindings
                }
                $assets = Get-CfField $runtime 'assets'
                $assetSettings = [ordered]@{}
                foreach ($key in @('html_handling','not_found_handling','base_path')) { $assetSettings[$key] = Get-CfFieldEvidence $assets $key }
                $assetSettings['run_worker_first'] = Get-CfFieldEvidence $assets 'raw_run_worker_first'
                $entry['result']['asset_settings'] = $assetSettings
                $rawRedirects = Get-CfField $assets 'raw_redirects'
                $redirectHash = $null
                if ($rawRedirects -is [string]) {
                    $hasher = [Security.Cryptography.SHA256]::Create()
                    try { $redirectHash = ([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($rawRedirects)))).Replace('-','').ToLowerInvariant() }
                    finally { $hasher.Dispose() }
                }
                $entry['result']['redirects_sha256'] = [ordered]@{ presence=$(if($null -ne $redirectHash){'present'}else{'missing'}); type=$(if($null -ne $redirectHash){'string'}else{'null'}); value=$redirectHash }
                $observedVersionId = Get-CfField $result 'id'
            }
            if ($statusCode -ne 200 -or $apiSuccess -ne $true -or $null -eq $result) {
                $requestFailed = $true
                $category='Unknown failure'
                if ($statusCode -eq 401) { $category='HTTP authentication rejection' }
                elseif ($statusCode -eq 403) { $category='API permission rejection' }
                elseif ($statusCode -eq 200) { $category='Malformed API response' }
                $diagnostic=[pscustomobject]@{ category=$category; exception_type='None'; http_status=$(if($statusCode -gt 0){$statusCode}else{$null}) }
                $entry['error']=$diagnostic
                $checks.Add((New-CfCheck $route.key 'BLOCKED' ('Cloudflare GET failed; category: {0}; exception: None; HTTP status: {1}.' -f $category,$(if($statusCode -gt 0){$statusCode}else{'unavailable'}))))
            } else { $docs[$route.key] = $result }
            $evidence.Add([pscustomobject]$entry)
        } catch {
            $requestFailed = $true
            $diagnostic=Get-CfFailureDiagnostic -Exception $_.Exception
            $evidence.Add([pscustomobject]@{ endpoint=$route.uri; http_status=$diagnostic.http_status; success=$false; error=$diagnostic })
            $statusText='unavailable'; if($null -ne $diagnostic.http_status){$statusText=[string]$diagnostic.http_status}
            $checks.Add((New-CfCheck $route.key 'BLOCKED' ('Cloudflare GET failed; category: {0}; exception: {1}; HTTP status: {2}.' -f $diagnostic.category,$diagnostic.exception_type,$statusText)))
        }
    }

    if ($docs.ContainsKey('deployments')) {
        $deploymentList = Get-CfField $docs.deployments 'deployments'
        if ($null -eq $deploymentList -or $deploymentList -isnot [array] -or $deploymentList.Count -lt 1) {
            $checks.Add((New-CfCheck 'active version and traffic' 'BLOCKED' 'Latest deployment list is missing or empty.'))
        } else {
            $allocations = Get-CfField $deploymentList[0] 'versions'
            if ($null -eq $allocations -or $allocations -isnot [array] -or $allocations.Count -lt 1) {
                $checks.Add((New-CfCheck 'active version and traffic' 'BLOCKED' 'Latest deployment allocation list is missing or empty.'))
            } else {
                $sum = 0.0; $valid = $true; $matches = @()
                foreach ($allocation in $allocations) {
                    $id = Get-CfField $allocation 'version_id'; $percentage = 0.0
                    if ([string]::IsNullOrWhiteSpace([string]$id) -or -not [double]::TryParse([string](Get-CfField $allocation 'percentage'), [ref]$percentage) -or $percentage -lt 0 -or $percentage -gt 100) { $valid=$false }
                    else { $sum += $percentage; if ([string]$id -ceq $ExpectedVersionId) { $matches += $percentage } }
                }
                if (-not $valid) { $checks.Add((New-CfCheck 'active version and traffic' 'BLOCKED' 'Allocation entries are incomplete or malformed.')) }
                elseif ([Math]::Abs($sum-100.0) -gt 0.0001) { $checks.Add((New-CfCheck 'active version and traffic' 'BLOCKED' 'Reported allocation percentages do not total 100%.')) }
                elseif ($matches.Count -ne 1 -or [Math]::Abs(([double]$matches[0])-$ExpectedTrafficPercentage) -gt 0.0001) { $checks.Add((New-CfCheck 'active version and traffic' 'MISMATCH' 'Active allocation does not match the requested version and percentage.')) }
                else { $checks.Add((New-CfCheck 'active version and traffic' 'PASS' ('Expected version receives {0}% of production traffic.' -f $ExpectedTrafficPercentage))) }
            }
        }
    }

    if ($docs.ContainsKey('version')) {
        $v = $docs.version
        $id = Get-CfField $v 'id'
        if ([string]::IsNullOrWhiteSpace([string]$id)) { $checks.Add((New-CfCheck 'version identity' 'BLOCKED' 'Version response has no version ID.')) }
        elseif ([string]$id -cne $ExpectedVersionId) { $checks.Add((New-CfCheck 'version identity' 'MISMATCH' 'Version response ID differs from the requested version.')) }
        else { $checks.Add((New-CfCheck 'version identity' 'PASS' 'Version response matches the requested version ID.')) }

        $resources = Get-CfField $v 'resources'; $runtime = Get-CfField $resources 'script_runtime'
        $dateRecord = Get-CfCompatibilityDateRecord $v
        if (-not $dateRecord.Present) { $checks.Add((New-CfCheck 'compatibility date' 'BLOCKED' 'Version compatibility date field is missing.')) }
        elseif ($dateRecord.Type -eq 'null') { $checks.Add((New-CfCheck 'compatibility date' 'BLOCKED' 'Version compatibility date field is explicitly null.')) }
        elseif ($dateRecord.Type -ne 'string') { $checks.Add((New-CfCheck 'compatibility date' 'BLOCKED' 'Version compatibility date has an unexpected type.')) }
        elseif (-not (Test-CfCompatibilityDate ([string]$dateRecord.Value) $ExpectedCompatibilityDate)) { $checks.Add((New-CfCheck 'compatibility date' 'MISMATCH' 'Version compatibility date differs from expectation.')) }
        else { $checks.Add((New-CfCheck 'compatibility date' 'PASS' ([string]$dateRecord.Value))) }

        $flagsRecord = Get-CfCompatibilityFlagRecord $runtime
        if (-not $flagsRecord.ParentValid) { $checks.Add((New-CfCheck 'compatibility flags' 'BLOCKED' 'Version script_runtime object is missing or malformed.')) }
        elseif (-not $flagsRecord.Present) { $actualFlags = @() }
        elseif ($flagsRecord.Type -eq 'null') { $checks.Add((New-CfCheck 'compatibility flags' 'BLOCKED' 'Version compatibility flags field is explicitly null.')) }
        elseif ($flagsRecord.Type -ne 'array') { $checks.Add((New-CfCheck 'compatibility flags' 'BLOCKED' ('Version compatibility flags have unexpected type: ' + $flagsRecord.Type + '.'))) }
        if ($flagsRecord.ParentValid -and (-not $flagsRecord.Present -or $flagsRecord.Type -eq 'array')) {
            $actualFlags = @($flagsRecord.Value)
            $validFlags = $true
            foreach ($flag in $actualFlags) { if ($flag -isnot [string] -or [string]::IsNullOrWhiteSpace($flag)) { $validFlags = $false } }
            if (-not $validFlags) { $checks.Add((New-CfCheck 'compatibility flags' 'BLOCKED' 'Compatibility flags array contains a non-string or empty value.')) }
            else {
                $actualFlags = @($actualFlags | Sort-Object -CaseSensitive)
                $wantedFlags = @($ExpectedCompatibilityFlags | ForEach-Object { [string]$_ } | Sort-Object -CaseSensitive)
                if (($actualFlags -join "`n") -cne ($wantedFlags -join "`n")) { $checks.Add((New-CfCheck 'compatibility flags' 'BLOCKED' 'Version compatibility flags differ from expectation.')) }
                else { $checks.Add((New-CfCheck 'compatibility flags' 'PASS' ('Flags: ' + $(if($actualFlags.Count){$actualFlags -join ', '}else{'none'})))) }
            }
        }

        $resource = $resources; $actualBindings = Get-CfField $resource 'bindings'
        if ($null -eq $actualBindings) { $actualBindings = Get-CfField $v 'bindings' }
        if ($null -eq $actualBindings -or $actualBindings -isnot [array]) { $checks.Add((New-CfCheck 'binding names and types' 'BLOCKED' 'Version binding list is absent or malformed.')) }
        else {
            $actualMap = @{}
            $duplicate = $false
            foreach ($binding in $actualBindings) {
                $bn = Get-CfField $binding 'name'; $bt = Get-CfField $binding 'type'
                if ([string]::IsNullOrWhiteSpace([string]$bn) -or [string]::IsNullOrWhiteSpace([string]$bt) -or $actualMap.ContainsKey([string]$bn)) { $duplicate=$true }
                else { $actualMap[[string]$bn]=[string]$bt }
            }
            if ($duplicate) { $checks.Add((New-CfCheck 'binding names and types' 'BLOCKED' 'Bindings contain missing fields or duplicate names.')) }
            else {
                $same = ($actualMap.Count -eq $ExpectedBindings.Count)
                foreach ($name in $ExpectedBindings.Keys) { if (-not $actualMap.ContainsKey([string]$name) -or $actualMap[[string]$name] -cne [string]$ExpectedBindings[$name]) { $same=$false } }
                if ($same) { $checks.Add((New-CfCheck 'binding names and types' 'PASS' ('Verified {0} binding name/type pairs.' -f $actualMap.Count))) }
                else { $checks.Add((New-CfCheck 'binding names and types' 'MISMATCH' 'Version binding names or types differ from the expected map.')) }
            }
        }
        $scriptInfo = Get-CfField $resources 'script'; $etag = Get-CfField $scriptInfo 'etag'
        if ([string]::IsNullOrWhiteSpace([string]$etag)) { $checks.Add((New-CfCheck 'version source fingerprint' 'BLOCKED' 'Cloudflare version record has no script ETag fingerprint.')) }
        else { $checks.Add((New-CfCheck 'version source fingerprint' 'PASS' 'Cloudflare returned a script ETag for the requested version; it is recorded without source contents.')) }
        $checks.Add((New-CfCheck 'versioned configuration scope' 'PASS' 'Compatibility settings and binding metadata were read from the requested version record; secret values were excluded.'))
    }

    if ($requestFailed -and $checks.Count -eq 0) { $checks.Add((New-CfCheck 'API response' 'BLOCKED' 'Required API evidence unavailable.')) }
    if ($ExpectedRollbackVersionId) {
        if (-not $docs.ContainsKey('rollback')) { $checks.Add((New-CfCheck 'rollback version identity' 'BLOCKED' 'Rollback version GET evidence is unavailable.')) }
        elseif ((Get-CfField $docs.rollback 'id') -cne $ExpectedRollbackVersionId) { $checks.Add((New-CfCheck 'rollback version identity' 'MISMATCH' 'Rollback version identity differs from baseline.')) }
        else { $checks.Add((New-CfCheck 'rollback version identity' 'PASS' 'Recorded rollback version is available; rollback was not executed.')) }
    }
    $overall = 'PASS'
    if (@($checks | Where-Object { $_.status -eq 'MISMATCH' }).Count -gt 0) { $overall='MISMATCH' }
    elseif (@($checks | Where-Object { $_.status -eq 'BLOCKED' }).Count -gt 0) { $overall='BLOCKED' }
    $report = [ordered]@{
        schema='pcm-cloudflare-production-verification/v1'; verified_at_utc=[DateTime]::UtcNow.ToString('o')
        worker=$WorkerName; expected_version_id=$ExpectedVersionId; expected_traffic_percentage=$ExpectedTrafficPercentage
        observed_version_id=$observedVersionId; observed_production_allocations=$activeAllocations
        provenance='Cloudflare v4 API GET responses; endpoints and HTTP statuses recorded. No response body fields outside a sanitized allowlist are persisted.'
        api_evidence=$evidence.ToArray(); checks=$checks.ToArray(); result=$overall
    }
    $json = ConvertTo-Json -InputObject $report -Depth 20
    [System.IO.File]::WriteAllText($EvidencePath, $json, (New-Object System.Text.UTF8Encoding($false)))
    [pscustomobject]@{ Result=$overall; Checks=$checks.ToArray(); EvidencePath=$EvidencePath }
}

Export-ModuleMember -Function Invoke-CloudflareProductionVerification, Get-CfFailureDiagnostic
