import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
let entry = join(repoRoot, 'tools', 'deployment-preflight', 'Invoke-PCMDeployment.ps1');
let testedRepository = repoRoot;
const deployRoot = 'C:\\Users\\HP\\PCM-deployment';
const existingRun = join(deployRoot, 'runs', 'cost-guide-alpha-complete-snapshot-20261030');
const missingEvidence = join(deployRoot, 'evidence', `phase5-missing-${process.pid}-${Date.now()}.json`);
let tempRoot;

test.before(async () => {
  tempRoot = await mkdtemp(join(os.tmpdir(), 'pcm-entrypoint-test-'));
  if (resolve(repoRoot).toLowerCase() !== 'c:\\users\\hp\\pcm-website') {
    // Test the actual entrypoint in a disposable Git fixture. The production
    // script continues to require its fixed permanent repository path.
    testedRepository = join(tempRoot, 'repo');
    await mkdir(testedRepository);
    await cp(join(repoRoot, 'tools'), join(testedRepository, 'tools'), {
      recursive: true, filter: source => !/[\\\\/]node_modules(?:[\\\\/]|$)/i.test(source),
    });
    const deps = join(testedRepository, 'tools', 'deployment-preflight', 'node_modules');
    await mkdir(deps, { recursive: true });
    for (const name of ['parse5', 'entities']) {
      await cp(join(repoRoot, 'tools', 'deployment-preflight', 'node_modules', name), join(deps, name), { recursive: true });
    }
    const init = spawnSync('git', ['-C', testedRepository, 'init', '-q'], { encoding: 'utf8', windowsHide: true });
    assert.equal(init.status, 0, init.stderr);
    entry = join(testedRepository, 'tools', 'deployment-preflight', 'Invoke-PCMDeployment.ps1');
    const source = await readFile(entry, 'utf8');
    await writeFile(entry, source.replace("C:\\Users\\HP\\PCM-website", testedRepository.replaceAll("'", "''")), 'utf8');
    const gitArgs=['-C',testedRepository];
    for(const args of [['add','.'],['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','isolated fixture']]) {
      const result=spawnSync('git',[...gitArgs,...args],{encoding:'utf8',windowsHide:true});assert.equal(result.status,0,result.stderr);
    }
  }
});
test.after(async () => { if (tempRoot) await rm(tempRoot, { recursive: true, force: true }); });

function psQuote(value) { return `'${String(value).replaceAll("'", "''")}'`; }
async function invokePowerShell(body, { cwd = tempRoot, env = process.env } = {}) {
  const harness = join(tempRoot, `invoke-${Math.random().toString(16).slice(2)}.ps1`);
  await writeFile(harness, body, 'utf8');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', harness], {
    cwd, env, encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
}
function command(args) {
  return `& ${psQuote(entry)} ${args}\nexit $LASTEXITCODE\n`;
}

test('entry point works from outside the repository and delegates help to the guarded runner', async () => {
  const result = await invokePowerShell(command('-Action help'));
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Workflow: node guarded-deployment-runner\.mjs workflow prepare/);
});

test('doctor initializes and validates the permanent environment without a production action', async () => {
  const result = await invokePowerShell(command('-Action doctor'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS: permanent repository, deployment root, accepted baseline selection/);
  assert.ok(result.stdout.toLowerCase().includes(testedRepository.toLowerCase()));
  assert.match(result.stdout, /C:\\Users\\HP\\PCM-deployment/);
});
test('mismatched deployment-root override fails closed', async () => {
  const env = { ...process.env, PCM_DEPLOYMENT_ROOT: tempRoot };
  const result = await invokePowerShell(command('-Action help'), { env });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /must identify the permanent deployment root/);
});

test('unsupported actions and missing action fail without delegation', async () => {
  const unsupported = await invokePowerShell(command('-Action deploy'));
  assert.equal(unsupported.status, 2);
  assert.match(unsupported.stderr, /action must be doctor, help, workflow/);
  const missing = await invokePowerShell(`& ${psQuote(entry)}\nexit $LASTEXITCODE\n`);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /supply an explicit action/);
});

test('candidate actions require explicit selectors and preparation input', async () => {
  for (const [action, option] of [['prepare','--changes'], ['report','--candidate-id'], ['resume','--candidate-id']]) {
    const result = await invokePowerShell(command('-Action ' + action));
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes('missing required runner input: ' + option));
  }
});

test('resume rejects an unsupported verification flag before selecting any candidate', async () => {
  const body = `& ${psQuote(entry)} -Action resume -RunnerArguments @(' --unused')\nexit $LASTEXITCODE\n`;
  const invalid = await invokePowerShell(body);
  assert.equal(invalid.status, 2);
  const args = `& ${psQuote(entry)} -Action resume -RunnerArguments @('--candidate-id','cand-000000000000','--refresh-verification','yes')\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(args);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /Refresh verification must be true or false/);
});

test('workflow upload requires its separate authorization input', async () => {
  const body = `& ${psQuote(entry)} -Action workflow -RunnerArguments @('upload','--run-dir',${psQuote(existingRun)})\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(body);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing required runner input: --authorization/);
});

test('workflow confirm rejects absent evidence before calling the runner', async () => {
  const body = `& ${psQuote(entry)} -Action workflow -RunnerArguments @('confirm','--run-dir',${psQuote(existingRun)},'--evidence',${psQuote(missingEvidence)})\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(body);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--evidence input does not exist/);
});

test('prepare rejects an existing run directory instead of reusing release state', async () => {
  const selection = join(deployRoot, 'current-selection.json');
  const changes = join(deployRoot, 'requests', 'batch2-five-route-pricing-20261029.json');
  const body = `& ${psQuote(entry)} -Action workflow -RunnerArguments @('prepare','--selection',${psQuote(selection)},'--changes',${psQuote(changes)},'--run-dir',${psQuote(existingRun)})\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(body);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /destination already exists/);
});

test('source-root binding rejects historical worktree locations', async () => {
  const historical = 'C:\\Users\\HP\\.codex\\worktrees\\historical-source';
  const body = `& ${psQuote(entry)} -Action workflow -RunnerArguments @('bind-source-root','--run-dir',${psQuote(existingRun)},'--source-root',${psQuote(historical)},'--approved-source-commit','${'a'.repeat(40)}','--approved-source-branch','codex/old')\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(body);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--source-root must be a clean managed worktree under PCM-deployment\\source-worktrees/);
});

test('runner output and nonzero exit code pass through on a read-only report', async () => {
  const body = `& ${psQuote(entry)} -Action workflow -RunnerArguments @('report','--run-dir',${psQuote(existingRun)})\nexit $LASTEXITCODE\n`;
  const result = await invokePowerShell(body);
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /BLOCKED:/);
  assert.doesNotMatch(result.stdout + result.stderr, /PCM deployment entry point:/);
});

test('entry point rejects a changed bootstrap before importing repository code',async()=>{
  if(testedRepository===repoRoot)return;
  const bootstrap=join(testedRepository,'tools','deployment-preflight','candidate-lifecycle.mjs');
  const original=await readFile(bootstrap);
  try{
    await writeFile(bootstrap,Buffer.concat([original,Buffer.from('\nthrow Error("untrusted fixture");\n')]));
    const result=await invokePowerShell(command('-Action help'));
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/Bootstrap bytes differ|protected checkout bootstrap failed/i);
    assert.doesNotMatch(result.stderr,/untrusted fixture/);
  }finally{await writeFile(bootstrap,original);}
});

test('entry point rejects Node preload and module search overrides before starting Node',async()=>{
  for(const key of ['NODE_OPTIONS','NODE_PATH']){
    const result=await invokePowerShell(command('-Action help'),{env:{...process.env,[key]:key==='NODE_OPTIONS'?'--no-warnings':tempRoot}});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/NODE_OPTIONS|NODE_PATH/);
  }
});

test('check accepts PowerShell 5.1 argument arrays and returns blocked for invalid identities',async()=>{
  const result=await invokePowerShell(command("-Action check -RunnerArguments @('--candidate-id','invalid','--format','json')"));
  assert.equal(result.status,2,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.schema,'pcm-candidate-verification/v1');
  assert.equal(report.result,'BLOCKED');
  assert.equal(report.authorization,'NOT_EVALUATED');
});
test('check rejects missing inputs and cannot invoke consequential actions',async()=>{
  const missing=await invokePowerShell(command('-Action check'));
  assert.equal(missing.status,2);
  assert.match(missing.stderr,/missing required runner input/);
  const invalid=await invokePowerShell(command("-Action check -RunnerArguments @('--candidate-id','invalid','--action','promote','--format','json')"));
  assert.equal(invalid.status,2);
  assert.equal(JSON.parse(invalid.stdout).result,'BLOCKED');
});
test('Windows PowerShell 5.1 propagates every check exit code from an isolated runner',async()=>{
  const root=join(tempRoot,'exit-fixture'),tools=join(root,'tools'),source=join(repoRoot,'tools');
  await mkdir(root);
  await cp(source,tools,{recursive:true,filter:path=>!/[\\/]node_modules(?:[\\/]|$)/i.test(path)});
  const dep=join(tools,'deployment-preflight','node_modules');await mkdir(dep,{recursive:true});
  for(const name of ['parse5','entities'])await cp(join(source,'deployment-preflight','node_modules',name),join(dep,name),{recursive:true});
  const fixtureEntry=join(tools,'deployment-preflight','Invoke-PCMDeployment.ps1');
  const runner=join(tools,'deployment-preflight','guarded-deployment-runner.mjs');
  await writeFile(fixtureEntry,(await readFile(fixtureEntry,'utf8')).replace("C:\\Users\\HP\\PCM-website",root.replaceAll("'","''")));
  const code=await readFile(runner,'utf8'),needle='const {runUnifiedCandidateCheck}=await import(\'./deployment-workflow.mjs\');';
  assert.ok(code.includes(needle));
  await writeFile(runner,code.replace(needle,"process.exit(Number(process.env.PCM_FIXTURE_EXIT));"+needle));
  for(const args of [['init','-q'],['add','.'],['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','isolated exit fixture']]){
    const r=spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);
  }
  for(const exit of [0,1,2,3,4]){
    const body=`& ${psQuote(fixtureEntry)} -Action check -RunnerArguments @('--candidate-id','cand-${'a'.repeat(64)}')\nexit $LASTEXITCODE\n`;
    const r=await invokePowerShell(body,{env:{...process.env,PCM_FIXTURE_EXIT:String(exit)}});
    assert.equal(r.status,exit,r.stderr);
  }
});
