# PCM backup and recovery

Use Windows PowerShell 5.1, Node.js, Git and 7-Zip. Run from a restricted local account. Keep passphrases private at native 7-Zip prompts; never pass them in arguments, logs or chat. No scheduling, upload or retention deletion is performed.

## Local pilot

    $backup = 'C:\path\to\tools\backup\Invoke-PCMBackup.ps1'
    $repo = Join-Path $HOME 'PCM-website'
    $dep = Join-Path $HOME 'PCM-deployment'
    $pilot = Join-Path $HOME ('pcm-pilot-' + [guid]::NewGuid().ToString('N'))
    & $backup -Action Plan -Repository $repo -Deployment $dep -Scope pilot
    & $backup -Action Snapshot -Repository $repo -Deployment $dep -Scope pilot -Destination $pilot
    & $backup -Action VerifyLocal -Repository $repo -Deployment $dep -Destination $pilot
    & $backup -Action Finish -Repository $repo -Deployment $dep -Destination $pilot

Finish encrypts, checks the archive inventory and bytes, and restores into a new isolated directory. Enter the same passphrase privately at each native prompt. Preserve the archive SHA-256 separately in an owner-controlled record. The local encrypted set contains recovery.7z, SHA256SUMS.txt and RECOVERY.json. A local copy is not an off-device backup.

## Full and incremental snapshots

    & $backup -Action Plan -Scope full -Repository $repo -Deployment $dep
    & $backup -Action Snapshot -Scope full -Repository $repo -Deployment $dep -Destination $newFull
    & $backup -Action Snapshot -Scope full -Repository $repo -Deployment $dep -Destination $newDelta -Previous $newFull

A delta requires its complete verified parent chain. Only standalone full snapshots can be encrypted. Pilot scope selects the current package and representative records; it does not prove full infrastructure coverage. Full scope walks the deployment root, subject to exclusions, plus repository refs, worktrees and changed files. Unclassified binaries stop capture. Review exclusions and operational coverage before relying on a full backup. No off-device transfer is inferred.

A separately reviewed binary policy may be supplied to Plan or Snapshot with -BinaryApprovalFile and -BinaryApprovalSha256. Its JSON schema is pcm-backup-binary-approvals/v1 with a sha256 array of approved file hashes. The checksum must come from an independent owner-controlled record. Do not approve unknown binaries merely to make a run pass. No historical screenshot fingerprints are embedded in the tooling.

## Restore

Use a trusted tool copy, a new isolated local destination and the independently recorded archive hash. Keep the three encrypted-set files together.

    & $backup -Action Restore -Repository $repo -Deployment $dep `
      -ArchiveDirectory $download -RestoreDestination $newRestore `
      -ExpectedArchiveSha256 $ownerRecordedHash

For a local verified snapshot use -Destination, optionally -EncryptedDestination and a new -RestoreDestination. External and local inputs cannot be combined. Recovery verifies the archive hash before extraction and checks restored files, Git refs, package bytes and signed ownership. Confirm the off-device origin separately. Never resume deployment automatically from restored records.

To reconstruct supported Git working state in a separate new checkout, use the canonical manifest hash from an independent record, not merely the downloaded manifest:

    & $backup -Action RecoverWorktree -Repository $repo -Deployment $dep `
      -PayloadRoot $restoredPayload -WorktreeIndex $index `
      -RestoreDestination $newCheckout -ExpectedManifestSha256 $ownerManifestHash

The bundle preserves reachable refs and worktree heads; staged blobs and index entries are stored separately from changed working files. This reconstructs supported staged, unstaged, deleted and untracked files, including different staged and working bytes. It is not a byte-for-byte copy of Git administrative metadata or unchanged checkout files. Unsupported index flags, conflicts, submodules and unsafe files stop capture. Ordinary file restoration alone does not reconstruct the index.

## Boundaries

Destinations must be new, outside live repositories, worktrees, deployment storage, known OneDrive paths and network drives. Other sync clients, filesystem permissions and privileged writers require owner review. Capture checks source and operation state before and after, but is not an atomic filesystem snapshot. Do not assume an interrupted remote operation can be resolved automatically.

Known credential paths and browser profiles are excluded; content screening is heuristic. Git history is preserved, so suspected literal secrets or excluded historical paths block capture rather than rewriting history. Unclassified binary files require review. The private owner signing key and its recovery copy are outside scope. Preserve original evidence.

Proposed cadence: daily local deltas, checkpoints after release closeout and baseline acceptance, weekly encrypted off-device sets, monthly full points and quarterly isolated restore tests. Retention targets: 14 daily, 8 weekly and 12 monthly points, retaining all required parents. Scheduling, transfer and retention enforcement require separate approval. Do not run interactive encryption unattended.

## Historical coverage policy

For Plan and Snapshot, supply -HistoricalFile and -HistoricalSha256 together. Record the policy hash independently after review. The JSON schema is pcm-historical-coverage/v1 with entries containing sourcePath (deployment-relative), bytes, sha256, manifestEntry, manifest, restoration, volumes and dependencies. Each evidence object has an absolute path and sha256. The manifest is the Phase 4P preservation-manifest.jsonl. The restoration record and required archive volumes must be independently reviewed and pinned. Dependencies must include the recovery instructions and any other necessary recovery material. A hash establishes identity, not content safety or proof of owner approval. Only exact source paths are referenced. Retain the policy, independent hash and all referenced volumes and recovery dependencies separately. An unavailable dependency blocks a new plan or snapshot. Restoring the operational snapshot alone does not restore referenced historical files; recover them separately from the historical archive. Never treat local checks as proof of off-device availability. Unclassified binaries remain blocked. Plan reports unresolved counts and does not create a backup.

Historical restoration evidence must use pcm-historical-restoration/v1 with state PRIOR_RESTORE_OWNER_ACCEPTED, manifestSha256, ordered volumeSha256 and acceptanceEvidence (path and SHA-256). The proof records the retained acceptance evidence and is bound by the independently reviewed policy hash. Validate the original acceptance evidence and independently record the policy hash before operational use. Historical dependencies must be recovered separately if their local paths are unavailable. No private key or passphrase belongs in the policy.
