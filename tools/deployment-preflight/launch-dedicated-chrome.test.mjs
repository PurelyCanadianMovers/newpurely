import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const launcher = new URL('./launch-dedicated-chrome.ps1', import.meta.url);
const operatorGuide = new URL('../../docs/PCM_POWERSHELL_CHROME_DEPLOYMENT_RUNBOOK.md', import.meta.url);
const workflowGuide = new URL('./WORKFLOW.md', import.meta.url);

test('dedicated Chrome launcher self-test covers scoped restart identity and retained preview URL', () => {
  const result = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(launcher), '-SelfTest',
  ], { encoding: 'utf8', windowsHide: true });
  if (result.error?.code === 'ENOENT') { assert.fail('The actual Windows PowerShell 5.1 runtime is required for this test.'); }
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /SELFTEST PASS: Windows PowerShell 5\.1\./);
  assert.match(result.stdout, /profile process fixtures, CDP safety, recovery flags, launch transition, and retained preview URL binding/);
});

test('dedicated Chrome launcher rejects unsupported URLs under Windows PowerShell 5.1', () => {
  const result = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(launcher), '-Url', 'file:///C:/not-allowed',
  ], { encoding: 'utf8', windowsHide: true });
  if (result.error?.code === 'ENOENT') { assert.fail('The actual Windows PowerShell 5.1 runtime is required for this test.'); }
  assert.notEqual(result.status, 0, 'unsupported URL must fail before interacting with Chrome');
  assert.match(result.stderr, /Explicit URL is allowed only/);
});

test('owner guide requires full Git SHA, retained state URL, scoped restart flags and strict Playwright identity', async () => {
  const text = await readFile(operatorGuide, 'utf8');
  assert.match(text, /git -C \$toolRoot rev-parse HEAD/);
  assert.match(text, /\[0-9a-fA-F\]\{40\}/);
  assert.match(text, /launch-dedicated-chrome\.ps1/);
  assert.match(text, /-Restart/);
  assert.match(text, /Windows PowerShell 5\.1/);
  assert.match(text, /Prerender2,SpeculationRulesPrerender2/);
  assert.match(text, /exact Playwright page URL/i);
  assert.match(text, /main-frame\/evaluated metadata only as diagnostics/i);
  assert.match(text, /same .*checkpoint/i);
  assert.match(text, /direct Windows PowerShell startup is a fallback only when no process is using the dedicated profile and port 9222 is free/i);
  assert.match(text, /Do not terminate Chrome in this fallback/i);
});

test('workflow documentation records the controlled restart result without claiming its root cause', async () => {
  const text = await readFile(workflowGuide, 'utf8');
  assert.match(text, /controlled restart of the existing dedicated Chrome profile with `--disable-features=Prerender2,SpeculationRulesPrerender2` restored successful collection/i);
  assert.match(text, /does not establish the precise underlying cause/i);
});
