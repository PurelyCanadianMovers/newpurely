import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {readAccountBinding,readAccountBindingFile,validateAccountEnvironment,validatePlanAccount,validateAccountEvidence,validateReviewedAccountBinding} from './account-binding.mjs';
import {runAuthenticatedWrangler,parseCli} from './guarded-deployment-runner.mjs';
const version='11111111-1111-4111-8111-111111111111';
const account=await readAccountBinding(),other='f'.repeat(32);
function evidence(id=account.id){const prefix='https://api.cloudflare.com/client/v4/accounts/'+id+'/workers/scripts/newpurely/';return {worker:'newpurely',observed_version_id:version,verified_at_utc:new Date().toISOString(),observed_production_allocations:[{version_id:{value:version},percentage:{value:100}}],api_evidence:[{endpoint:prefix+'deployments',http_status:200,success:true},{endpoint:prefix+'versions/'+version,http_status:200,success:true,result:{id:{value:version}}}]};}
test('controlled account is explicit and matching authenticated resource evidence passes',()=>{
  assert.match(account.id,/^[a-f0-9]{32}$/);assert.equal(validateAccountEvidence(evidence(),account.id,version).accountId,account.id);
});
test('authenticated resource evidence for another account stops',()=>assert.throws(()=>validateAccountEvidence(evidence(other),account.id,version),/Authenticated evidence/));
test('stale or incomplete authenticated account evidence stops',()=>{
  const e=evidence();e.verified_at_utc='2000-01-01T00:00:00Z';assert.throws(()=>validateAccountEvidence(e,account.id,version));
  const missing=evidence();missing.api_evidence.pop();assert.throws(()=>validateAccountEvidence(missing,account.id,version));
});
for(const key of ['CLOUDFLARE_ACCOUNT_ID','CF_ACCOUNT_ID','cloudflare_account_id','CLOUDFLARE_ENV','WRANGLER_ENV','WRANGLER_CONFIG','CLOUDFLARE_API_BASE_URL'])test('conflicting override rejected: '+key,()=>assert.throws(()=>validateAccountEnvironment(account.id,{[key]:other})));
test('matching environment account is allowed; CLI overrides are rejected',()=>{
  validateAccountEnvironment(account.id,{CLOUDFLARE_ACCOUNT_ID:account.id});
  for(const args of [['--account-id',other],['--env=preview'],['-e','preview']])assert.throws(()=>validateAccountEnvironment(account.id,{},args));
  assert.throws(()=>parseCli(['upload','--release-dir','X','--authorization','Y','--account-id',other]));
});
test('configuration account and reviewed account-config hash must match',async()=>{
  await validatePlanAccount({account},'account_id = "'+account.id+'"',{});
  await assert.rejects(validatePlanAccount({account},'account_id = "'+other+'"',{}));
  await assert.rejects(validatePlanAccount({account:{...account,configSha256:'0'.repeat(64)}},'',{}));
  await assert.rejects(validatePlanAccount({},'',{}));
});
test('identical reviewed account configuration relocated to another worktree passes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pcm-account-relocation-'));
  try{
    const bytes=Buffer.from(JSON.stringify({schema:'pcm-deployment-account/v1',worker:'newpurely',accountId:account.id},null,2)+'\n');
    const originalPath=join(dir,'original','deployment-account.json'),currentPath=join(dir,'relocated','deployment-account.json');
    const {mkdir}=await import('node:fs/promises');await mkdir(join(dir,'original'));
    await mkdir(join(dir,'relocated'));await writeFile(originalPath,bytes);await writeFile(currentPath,bytes);
    const configSha256=createHash('sha256').update(bytes).digest('hex');
    const current=await readAccountBindingFile(currentPath);
    await validateReviewedAccountBinding({id:account.id,configPath:originalPath,configSha256},current);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('relocated account binding rejects missing original or relocated configuration',async()=>{
  const reviewed={id:account.id,configPath:join(tmpdir(),'pcm-definitely-missing-account-config.json'),configSha256:'a'.repeat(64)};
  await assert.rejects(validateReviewedAccountBinding(reviewed,{id:account.id,configPath:join(tmpdir(),'relocated-config'),configSha256:reviewed.configSha256}),/Original reviewed account configuration/);
  await assert.rejects(validateReviewedAccountBinding(reviewed,null));
  await assert.rejects(readAccountBindingFile(join(tmpdir(),'pcm-definitely-missing-current-account-config.json')));
});
test('relocated account binding rejects changed bytes, wrong account ID and invalid schema',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pcm-account-relocation-invalid-'));
  try{
    const path=join(dir,'deployment-account.json');
    const current={id:account.id,configPath:join(tmpdir(),'relocated-config'),configSha256:'a'.repeat(64)};
    for(const config of [
      {schema:'pcm-deployment-account/v1',worker:'newpurely',accountId:account.id},
      {schema:'pcm-deployment-account/v1',worker:'newpurely',accountId:other},
      {schema:'wrong/v1',worker:'newpurely',accountId:account.id}
    ]){
      const bytes=Buffer.from(JSON.stringify(config));await writeFile(path,bytes);
      const reviewed={id:account.id,configPath:path,configSha256:'b'.repeat(64)};
      await assert.rejects(validateReviewedAccountBinding(reviewed,current),/does not match the exact reviewed configuration/);
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('relocated account binding rejects malformed reviewed identity and hash',async()=>{
  await assert.rejects(validateReviewedAccountBinding({id:other,configPath:join(tmpdir(),'x'),configSha256:'a'.repeat(64)},{id:account.id,configPath:join(tmpdir(),'y'),configSha256:'a'.repeat(64)}));
  await assert.rejects(validateReviewedAccountBinding({id:account.id,configPath:join(tmpdir(),'x'),configSha256:'bad'},{id:account.id,configPath:join(tmpdir(),'y'),configSha256:'a'.repeat(64)}));
});
test('active tooling account configuration must exist and satisfy the controlled schema',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pcm-active-account-config-'));
  try{
    const missing=join(dir,'missing.json');await assert.rejects(readAccountBindingFile(missing));
    const invalid=join(dir,'invalid.json');await writeFile(invalid,JSON.stringify({schema:'wrong/v1',worker:'newpurely',accountId:account.id}));
    await assert.rejects(readAccountBindingFile(invalid),/Invalid controlled account configuration/);
    const wrongId=join(dir,'wrong-id.json');const wrongBytes=Buffer.from(JSON.stringify({schema:'pcm-deployment-account/v1',worker:'newpurely',accountId:other}));await writeFile(wrongId,wrongBytes);
    const wrong=await readAccountBindingFile(wrongId);
    await assert.rejects(validateReviewedAccountBinding({id:account.id,configPath:wrongId,configSha256:createHash('sha256').update(wrongBytes).digest('hex')},wrong));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('secure handoff pins account in child environment and credential payload',()=>{
  let observed;
  const r=runAuthenticatedWrangler('C:/synthetic/wrangler.cjs',['versions','view','11111111-1111-4111-8111-111111111111','--name','newpurely','--json'],'C:/synthetic',{versionView:true,accountId:account.id,baseEnv:{},spawnWrapperSync:(_cmd,_args,options)=>{
    observed={account:options.env.CLOUDFLARE_ACCOUNT_ID,payload:JSON.parse(Buffer.from(options.env.PCM_WRANGLER_PAYLOAD,'base64'))};
    return {status:0,stdout:JSON.stringify({exitCode:0,stdout:'SYNTHETIC',stderr:''})};
  }});
  assert.equal(r.exitCode,0);assert.equal(observed.account,account.id);assert.equal(observed.payload.accountId,account.id);
});
