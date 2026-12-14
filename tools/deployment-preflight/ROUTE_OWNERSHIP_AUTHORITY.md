# Portable route ownership authority

This authority protects the deployment workflow's 64 route-to-writer mappings and the evidence used to classify independently generated static routes. It is independent of historical Codex worktrees and of the repository's local Git object database.

## Current bootstrap authority under owner review

The historical Git commit `5ef5ecf77b758a3dbcae4817a350c0717cf4ef0a` is unsigned. The portable capsule verifies the commit object, its registry tree/blob path, and a parent-linked ancestry path to approved tooling revision `d2d27f8467462f303978cbb39b785250be484db9`. The current source bytes match Git blob `82dc62a7013b53ee05ce35e7c65cf9bf67998d04`, are 30,632 bytes, and have SHA-256 `9ee46b0173032f1f885af2dc539738bcada53a851d3097a926891b1b8784d431`.

The ownership snapshot remains unchanged. Its SHA-256 is `6200672d3da4df66771415dd7de45e1388e69d120b49f5badb3b9f869ed12fc6`, it contains 64 routes, and its canonical routes-array SHA-256 is `71fccfc373cf1b338f92a2c2246ee6ee27ec9e079afa6e83f5e1be55fb88cc90`.

The provenance capsule SHA-256 is `233bc60b9c6c8cc3c43cb5be24243a98ff2bca46217a0406baea47b7d60e476f`. The exact canonical authority payload is `tools/deployment-preflight/route-ownership-authority.json`; its SHA-256 is `c64081ccac7045188221442272931123e3711ee88d616e6b19434214694e8a4b`. Signing this exact payload is Ed's explicit approval of the attestation and mappings. The signature is a new owner attestation; it is not an original-committer signature and does not retroactively sign the historical commit.

No owner public key or signature is installed yet. Runtime ownership loading therefore fails closed until Ed completes the signing checkpoint and the public key fingerprint is pinned. Do not treat this bootstrap as accepted before that checkpoint.

## Trust and verification model

The detached Ed25519 signature is verified against a public key pinned by its DER-encoded SPKI SHA-256 fingerprint in `route-ownership-authority.mjs`. The public key PEM may be committed because it is public; the independent fingerprint must also be recorded in owner-controlled records outside this repository. The verifier also pins the exact authority payload SHA-256, preventing accidental payload replacement or replay of an older signed authority. The signed payload binds the provenance capsule, source commit/path/blob/byte length/SHA-256, approved tooling revision, snapshot bytes, canonical mapping digest, route count, purpose, signer key ID, and owner approval statement.

Canonical authority JSON uses UTF-8, lexicographically sorted object keys, compact JSON separators, JSON string escaping, safe integer values only, and exactly one final LF. The detached signature covers those exact bytes. The verifier rejects noncanonical encodings, duplicate-key representations, unknown fields, and legacy or unsupported schemas.

The verifier recomputes Git object IDs from the raw objects in the capsule, validates the commit parent links, resolves the registry path in both the historical and approved revision trees, and compares the raw source blob to the checked-out source bytes. It verifies the signature before accepting the provenance and exposes no route map until every check passes. Existing route syntax, unique ownership, owner type, static-route evidence, and per-release evidence capture checks remain in force.

The commit is unsigned, so Git's historical author/committer fields alone are not an identity proof. The owner signature attests that the portable object proof was independently checked against the preserved authoritative repository. A repository attacker who replaces the source, snapshot, capsule, signature, or authority payload without the owner's key is rejected by the signature and pinned payload digest. Replacing the verifier or its pins is a separate code change and must be rejected through trusted commit review, explicit owner approval, and future branch protections. A compromised owner key can authorize false evidence; key custody, recovery, revocation, and rotation are therefore part of this control.

The existing verifier code is also fingerprint-pinned by the reviewed Git commit used for deployment tooling. Local verification cannot protect itself if an attacker is authorized to replace the verifier, the pinned key, and the trusted Git revision. Repository branch protections are not currently configured; their future setup remains a separate owner-authorized task.

## Owner-controlled key creation

Use the installed OpenSSL from Git for Windows (`C:\Program Files\Git\usr\bin\openssl.exe`). Generate the key on Ed's Windows account in a directory outside the website repository, `PCM-deployment`, and all Codex worktrees. For example:

```powershell
$openssl = 'C:\Program Files\Git\usr\bin\openssl.exe'
$keyRoot = Join-Path $env:USERPROFILE 'PCM-Deployment-Authority'
New-Item -ItemType Directory -Path $keyRoot -Force | Out-Null
$privateKey = Join-Path $keyRoot 'pcm-deployment-authority-ed25519-encrypted.pem'
$publicKey = Join-Path $keyRoot 'pcm-deployment-authority-ed25519-public.pem'
& $openssl genpkey -algorithm ED25519 -aes-256-cbc -out $privateKey
if ($LASTEXITCODE -ne 0) { throw 'Ed25519 key generation failed.' }
& $openssl pkey -in $privateKey -pubout -out $publicKey
if ($LASTEXITCODE -ne 0) { throw 'Public key export failed.' }
```

OpenSSL prompts interactively for the private-key encryption passphrase. Enter it only in the local prompt. Do not add a passphrase argument, redirect the prompt, or copy the private key into the repository, deployment directory, cloud storage, or Codex worktrees.

Calculate the DER public-key fingerprint without printing the key:

```powershell
$keyFingerprint = node -e "const fs=require('node:fs'),c=require('node:crypto');const k=c.createPublicKey(fs.readFileSync(process.argv[1]));if(k.asymmetricKeyType!=='ed25519')process.exit(2);console.log(c.createHash('sha256').update(k.export({format:'der',type:'spki'})).digest('hex'))" $publicKey
$keyFingerprint
```

Record this fingerprint independently in Ed's owner-controlled records. Copy only the public key to `tools/deployment-preflight/route-ownership-owner-public-key.pem`. Set `PINNED_OWNER_PUBLIC_KEY_DER_SHA256` in `route-ownership-authority.mjs` to the independently recorded lowercase fingerprint. This pinning edit must be reviewed with the authority changes. The exact authority payload hash is already pinned in that module.

Use this guarded edit after copying the PEM. It refuses an unexpected existing pin or a malformed fingerprint:

```powershell
$modulePath = 'C:\Users\HP\PCM-website\tools\deployment-preflight\route-ownership-authority.mjs'
if ($keyFingerprint -notmatch '^[0-9a-f]{64}$') { throw 'Invalid owner key fingerprint.' }
$module = [IO.File]::ReadAllText($modulePath)
$old = 'export const PINNED_OWNER_PUBLIC_KEY_DER_SHA256 = null;'
if (($module.Length - $module.Replace($old, '').Length) -ne $old.Length) { throw 'Expected exactly one uninitialized owner key pin.' }
$new = "export const PINNED_OWNER_PUBLIC_KEY_DER_SHA256 = '$keyFingerprint';"
[IO.File]::WriteAllText($modulePath, $module.Replace($old, $new), [Text.UTF8Encoding]::new($false))
```

## Encrypted recovery copy

Use 7-Zip's graphical interface to archive only the encrypted private-key PEM to a separate offline recovery medium. Select 7z format, AES-256 encryption, and encrypted file names; enter a second strong passphrase interactively. Keep the archive passphrase separate from the key passphrase. Verify the archive in 7-Zip before storing it. Do not upload the recovery archive to OneDrive, GitHub, or another cloud service. Keep the public key and its fingerprint in the owner-controlled recovery record. Never create an unencrypted private-key copy.

## Review and sign the current payload

Before signing, Ed and Watson should compare the summary above to the exact authority JSON and capsule, confirm all 64 ownership mappings remain unchanged, and independently record the payload and capsule fingerprints. The OpenSSL signature covers the exact canonical authority file bytes, including the final LF.

After the public key has been placed in the approved public-key path and its DER fingerprint pinned, Ed signs locally:

```powershell
$openssl = 'C:\Program Files\Git\usr\bin\openssl.exe'
$keyRoot = Join-Path $env:USERPROFILE 'PCM-Deployment-Authority'
$privateKey = Join-Path $keyRoot 'pcm-deployment-authority-ed25519-encrypted.pem'
$payload = 'C:\Users\HP\PCM-website\tools\deployment-preflight\route-ownership-authority.json'
$signature = 'C:\Users\HP\PCM-website\tools\deployment-preflight\route-ownership-authority.sig'
& $openssl pkeyutl -sign -rawin -inkey $privateKey -in $payload -out $signature
if ($LASTEXITCODE -ne 0) { throw 'Authority signing failed.' }
$publicKey = 'C:\Users\HP\PCM-website\tools\deployment-preflight\route-ownership-owner-public-key.pem'
& $openssl pkeyutl -verify -pubin -inkey $publicKey -rawin -in $payload -sigfile $signature
if ($LASTEXITCODE -ne 0) { throw 'Authority signature verification failed.' }
```

OpenSSL prompts for the encrypted key passphrase. The command arguments contain only file paths. Do not send the private key or passphrase to anyone. Stop after this owner signing checkpoint; do not create Commit 2 until the signature, public-key pin, clean-checkout verification, and full regression suites have been independently checked.

## Future ownership updates

An ownership update requires an approved source revision and its exact registry source file. From a clean, preserved source checkout, prepare a new capsule and payload in a new empty review directory:

```powershell
node tools/deployment-preflight/prepare-route-ownership-authority.mjs `
  'C:\PATH\TO\PRESERVED-SOURCE-REPOSITORY' `
  'HISTORICAL_COMMIT_SHA40' `
  'APPROVED_TOOLING_REVISION_SHA40' `
  --snapshot 'C:\PATH\TO\REVIEWED\route-ownership-snapshot.json' `
  --output-dir 'C:\PATH\TO\NEW-EMPTY-AUTHORITY-REVIEW-DIRECTORY'
```

Review the source, routes, static-route evidence, generated capsule, and exact payload fingerprint. Ed signs only the reviewed payload. A replacement authority commit must update the signed payload, capsule, detached signature, snapshot as approved, and the verifier's pinned authority payload digest in one reviewed source change. Never update the owner key pin without an explicitly reviewed key rotation. For planned rotation, retain the old key and authority evidence. Prepare a canonical rotation statement binding the old and new DER fingerprints and the authority payload digest; Ed signs it with the old key and separately signs the authority with the new key. Verify the old-key rotation signature before changing the pinned public key and fingerprint in an owner-reviewed verifier update. The runtime currently accepts one pinned key; it does not claim to verify a dual-signature transition itself. If the old key is lost or compromised, stop and require a separate owner identity, revocation, and recovery decision rather than trusting a replacement key supplied by the authority payload.

## Acceptance checks

The authority tests use only ephemeral test keys. They cover byte, mapping, fingerprint, missing-file, malformed-payload, commit/parent/tree/blob, signature, untrusted replacement, and clean no-Git checkout cases. Production verification accepts only the owner-pinned key and exact payload digest; test keys are never trusted by runtime code.
