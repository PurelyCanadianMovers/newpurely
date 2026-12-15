// Small orchestration layer for the existing guarded runner. No approval is
// generated here. Prepare/verify/report are local work plus authenticated GETs.
import { protectOperation, markOperationEffect, inspectOperationControl } from './operation-coordinator.mjs';
import { acceptProductionBaseline, baselineApprovalPhraseForDraft } from './accept-production-baseline.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, writeFile, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAcceptedSelection, readBaselineIdentity, validateBaselineAcceptance, inspectOwnerBaseline, baselineAcceptedLimitations, compatibilityFlagsMatchEvidence, GCVL_CTA_BEHAVIORAL_LIMITATION } from './owner-attested-baseline.mjs';
import { runUnifiedPreflight } from './unified-preflight.mjs';
import { readVerifiedReleaseForCheck, verifyUploadedProvenanceForCheck, verifyPromotionProvenanceForCheck, verifyRollbackProvenanceForCheck, inspectUploadedVersionForCheck, inspectRetainedUploadedForCheck, createReleasePlan, validatePreflightReport, scanCandidate, uploadRelease, recoverUploadedRelease, revalidateUploadedRelease, readGuardedUploadedState, promoteRelease, validatePromotionReadiness, productionVerifyActive, productionVerifyForCheck, createInteractiveApprovalRecord, validateApprovalRecord, resolveRollbackIdentities, validateRetainedProductionForCheck, PRODUCTION_VERIFIER } from './guarded-deployment-runner.mjs';
import { BROWSER_CHECKS, smokePolicy, classifyChangeRisk, deriveSmokePolicy, inferChangeFeatures, addedWorkerRedirects, recordPreviewSmoke, validateSmoke, probeProductionBytes } from './smoke-evidence.mjs';
import { recordRetainedBaseline } from './record-retained-baseline.mjs';
import { routeOwnershipByUrl, routeOwnershipModulePath, routeOwnershipSnapshotPath } from './route-ownership.mjs';
import {readAccountBinding,validateAccountEvidence} from './account-binding.mjs';
import {reconcileApprovedRedirectTest,validatePreparedWorkflowEvidence} from './workflow-evidence-reconciliation.mjs';
import { readPostPromotionState, validatePostPromotionRecoveryEvidence, validatePostPromotionStateFile } from './post-promotion-recovery.mjs';
import { MANUS_RETIREMENT_EVIDENCE_PATHS, assertManusRetirementSmokeScope, isManusRetirementReleaseType, resolveManusRetirementOwners, validateManusRetirementEvidence } from './manus-retirement-workflow.mjs';
import { HERO_IMAGE_REPAIR_POLICY_PATH, HERO_IMAGE_REPAIR_RELEASE_TYPE, assessHeroImageReferenceRepair, isExactHeroImageBundleChange } from './image-reference-repair-eligibility.mjs';
import { createIndependentSourceRootBinding, validateIndependentSourceRootBinding, sourceRootBindingPath, prepareToolingRootSuccessor, validateToolingRootSuccessorChain, toolingSuccessorChallenge, createToolingRootSuccessor } from './independent-source-root.mjs';
import { identityHash, verifyTrackedCheckout, PHASE6_ROOT, atomicWriteNew, createCandidateIdentity, createManagedSourceWorktree, createPreparationIdentity, listPreparationRoots, nextAction, resolveUniqueIdentity, validateLifecycleArtifacts, validateManagedSourceWorktree, validatePreparationIdentity, validatePreparationInputs } from './candidate-lifecycle.mjs';

import { verifyProductionRouteOwnership } from './route-ownership-authority.mjs';
import { EvidenceSession, selectStage, evaluateChecks, makeCheck, buildReport, errorOutcome } from './unified-candidate-verification.mjs';
const HERE=dirname(fileURLToPath(import.meta.url)),REPO=resolve(HERE,'../..');
const sha=b=>createHash('sha256').update(b).digest('hex');
const fail=s=>{throw Error(s);};
const json=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const candidateManifestHash=files=>sha(json({schema:'pcm-release-candidate-manifest/v1',files}));
const load=async p=>JSON.parse(await readFile(p,'utf8'));
const save=async(p,v)=>writeFile(p,json(v),{flag:'wx'});
const inside=(p,root)=>{const r=relative(resolve(root),resolve(p));return r===''||(!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r));};
async function ordinary(p) { const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink())fail('An ordinary source/evidence file is required: '+p); }
async function outsideGit(p) { for(let cursor=resolve(p);;cursor=dirname(cursor)){const exists=await lstat(join(cursor,'.git')).then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false;});if(exists)fail('Workflow output must be outside Git');const st=await lstat(cursor).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});if(st?.isSymbolicLink())fail('Workflow path contains a link');if(dirname(cursor)===cursor)break;} }
const ref=async p=>({path:resolve(p),sha256:sha(await readFile(p))});
function summaryText(s) {
  return [`Status: ${s.status}`,`Risk classification: ${s.riskClassification??'not applicable'}`,`Required preview browser checks: ${s.requiredSmokeTests?.browserChecks?.join(', ')??'none'}`,`Cloudflare account: ${s.accountId??'not recorded'}`,`Requested files: ${s.requested.join(', ')||'(none)'}`,`Changed files: ${s.actual.join(', ')||'(none)'}`,`Source owners: ${s.owners?.map(o=>o.path+' = '+o.sourcePath).join('; ')||'(none)'}`,`Unexpected changes: ${s.unexpected.join(', ')||'(none)'}`,`Verification: ${s.verification}`,`Existing baseline rollback version: ${s.rollback??'unverified'}`,`Immediate rollback version after promotion: ${s.immediateRollback??s.productionVersion??'unverified'}`,`Historical fallback version: ${s.historicalFallback??'unverified'}`,`Known limitations: ${s.knownLimitations?.join(', ')||'none'}. A separate owner approval is required before promotion.`,`Approval scope: ${s.approvalScope}`,'This preparation report does not authorize or perform upload or promotion.'].join('\n');
}
export function identifyOwner(path) {
  if(path==='worker/index.mjs')return {path,owner:'explicitly-allowlisted-worker-source',sourcePath:null,kind:'worker'};
  if(!path.startsWith('site-copy/')||path.includes('\\')||path.split('/').some(p=>!p||p==='.'||p==='..'))fail('Only normalized website asset paths are allowed');
  if(['site-copy/_redirects','site-copy/_headers','site-copy/.assetsignore'].includes(path)||path.includes('/.'))fail('Worker routing and hidden configuration need a separate reviewed change');
  if(!path.endsWith('/index.html')&&path!=='site-copy/index.html')return {path,owner:'checked-in asset',sourcePath:path,kind:'asset'};
  const route=path==='site-copy/index.html'?'/':'/'+path.slice(10,-10);
  const registered=routeOwnershipByUrl.get(route);
  if(registered){if(registered.owner==='generate-spa-routes.mjs')fail('SPA-owned route requires narrow source review; broad generation is forbidden');return {path,route,owner:registered.owner,sourcePath:registered.owner==='checked-in-static-route-source'?path:'tools/'+registered.owner,kind:registered.ownerType,...(registered.independentStaticEvidence?{independentStaticEvidence:registered.independentStaticEvidence}:{})};}
  fail('Authoritative full-page writer is not registered for '+route+'; resolve ownership before preparing');
}
function inferredFeatures(before,after,path) {
  return inferChangeFeatures({path,beforeBytes:Buffer.from(before),afterBytes:Buffer.from(after)});
}
export function assessLimitedBaselineChangeImpact(baseline, changes, owners) {
  const unresolved=(baseline.behavioralLimitations??[]).filter(item=>item.status==='INCOMPLETE');
  if (!unresolved.length) return null;
  const limitation=unresolved.find(item=>item.id===GCVL_CTA_BEHAVIORAL_LIMITATION);
  if(!limitation)fail('limited baseline is missing its unresolved GCVL behavioral limitation');
  const byPath=new Map(owners.map(owner=>[owner.path,owner]));
  const changed=changes.filter(change=>change.before!==change.after);
  const paths=changed.map(change=>{
    const path=change.path,routeHtml=/^site-copy\/(.*)index\.html$/.test(path),route=path==='site-copy/index.html'?'/':routeHtml?'/'+path.slice('site-copy/'.length,-'index.html'.length):null;
    let classification='UNKNOWN',detail='Change path or shared dependency impact cannot be proven unrelated to the unresolved CTA behavior.';
    if(path==='site-copy/great-canadian-vanlines-agent/index.html'||path==='site-copy/contact/index.html'||path==='site-copy/assets/conversion-boost.js'||path==='worker/index.mjs'||path==='wrangler.toml'){
      classification='BLOCKED';detail='Change directly affects the unresolved GCVL CTA, contact handoff, shared conversion code, Worker routing, or runtime configuration.';
    }else if(routeHtml&&route!=='/great-canadian-vanlines-agent/'&&route!=='/contact/'){
      const owner=byPath.get(path),registered=owner?.route===route&&['static-finalizer','checked-in-static-source','full-page-generator'].includes(owner?.kind);
      const before=change.beforeBytes?.toString('utf8')??'',after=change.afterBytes?.toString('utf8')??change.bytes?.toString('utf8')??'';
      const markup=s=>s.replace(/>[^<]*</g,'><').replace(/\s+/g,' ').trim();
      if(registered&&markup(before)===markup(after)){classification='UNRELATED_STATIC_TEXT_ONLY';detail='Registered route HTML changed only in text nodes; markup, links, forms, scripts, and shared assets are byte-identical.';}
      else if(registered&&owner?.kind==='full-page-generator'&&owner.independentStaticEvidence){
        const evidence=owner.independentStaticEvidence;
        const runtime=html=>{
          const refs=[];
          for(const match of html.matchAll(/<script\b([^>]*)>/gi)){const src=match[1].match(/\bsrc=["']([^"']+)["']/i)?.[1];if(src)refs.push(src);}
          for(const match of html.matchAll(/<link\b([^>]*)>/gi)){const attrs=match[1],href=attrs.match(/\bhref=["']([^"']+)["']/i)?.[1],rel=attrs.match(/\brel=["']([^"']+)["']/i)?.[1];if(href&&rel?.toLowerCase().split(/\s+/).includes('stylesheet'))refs.push(href);}
          return [...new Set(refs)].sort();
        };
        const forms=html=>[...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map(([,attrs,body])=>{
          const attr=(name)=>[...attrs.matchAll(/([A-Za-z_:][-A-Za-z0-9_:]*)=["']([^"']*)["']/g)].find(m=>m[1].toLowerCase()===name)?.[2]??'';
          const controls=[...body.matchAll(/<(input|select|textarea|button)\b([^>]*)>/gi)].map(([,tag,a])=>{
            const name=a.match(/\bname=["']([^"']*)["']/i)?.[1]??'';
            const type=a.match(/\btype=["']([^"']*)["']/i)?.[1]||(tag.toLowerCase()==='select'?'select':tag.toLowerCase()==='input'?'text':tag.toLowerCase()==='button'?'submit':'');
            return name+':'+type;
          }).filter(v=>v!==':');
          return {action:attr('action'),method:attr('method').toLowerCase(),controls};
        });
        const inlineScripts=html=>{
          const rows=[];
          for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
            const attrs=match[1],body=match[2],id=attrs.match(/\bid=["']([^"']+)["']/i)?.[1]??null;
            if(/\bsrc=["'][^"']+["']/i.test(attrs)||/\btype=["']application\/ld\+json["']/i.test(attrs))continue;
            rows.push({id,sha256:sha(body)});
          }
          return rows;
        };
        const oldRuntime=runtime(before),newRuntime=runtime(after),oldForms=forms(before),newForms=forms(after);
        const oldHeader=before.match(/<header\b[^>]*>[\s\S]*?<\/header>/i)?.[0]??'',newHeader=after.match(/<header\b[^>]*>[\s\S]*?<\/header>/i)?.[0]??'';
        const oldInline=inlineScripts(before),newInline=inlineScripts(after),inlineChanges=[];
        for(const id of new Set([...oldInline.map(x=>x.id).filter(Boolean),...newInline.map(x=>x.id).filter(Boolean)])){
          const a=oldInline.find(x=>x.id===id)?.sha256??null,b=newInline.find(x=>x.id===id)?.sha256??null;if(a!==b)inlineChanges.push({id,beforeSha256:a,afterSha256:b});
        }
        const hasIndependentEvidence=changed.length===1
          &&path===owner.path&&owner.route===route
          &&evidence.rendering==='static'
          &&evidence.sourcePaths?.includes(owner.sourcePath)
          &&evidence.reproducibilityTests?.length>0
          &&Array.isArray(evidence.reviewedRuntimeDependencies)
          &&JSON.stringify(oldRuntime)===JSON.stringify(newRuntime)
          &&JSON.stringify(oldRuntime)===JSON.stringify([...evidence.reviewedRuntimeDependencies].sort())
          &&JSON.stringify(oldForms)===JSON.stringify(newForms)
          &&oldForms.length>0&&JSON.stringify(oldForms[0])===JSON.stringify(evidence.reviewedFormContract)
          &&oldHeader.length>0&&markup(oldHeader)===markup(newHeader)
          &&JSON.stringify(oldInline.filter(x=>!x.id))===JSON.stringify(newInline.filter(x=>!x.id))
          &&JSON.stringify(inlineChanges)===JSON.stringify(evidence.reviewedInlineScriptTransitions.map(({id,beforeSha256,afterSha256})=>({id,beforeSha256,afterSha256})))
          &&oldInline.length-newInline.length===inlineChanges.filter(x=>x.afterSha256===null).length;
        if(hasIndependentEvidence){classification='UNRELATED_STATIC_ROUTE_WITH_BOUND_EVIDENCE';detail='Single generated route output is independently owned, statically rendered, reproducible by hash-bound route tests, and has reviewed unchanged runtime, navigation, and estimate-form dependencies. Known route-local inline script transition is explicitly hash-reviewed. GCVL/contact/shared conversion/Worker inputs are outside the exact changed inventory; required GCVL production verification remains mandatory.';}
        else {classification='UNKNOWN';detail='Generated route lacks complete bound ownership, reproducibility, runtime, navigation, form, or inline-script dependency evidence.';}
      }
      else {classification='UNKNOWN';detail='Page change is not proven to be static text only or an independently generated static route with complete bound impact evidence.';}
    }
    return {path,route,classification,detail,before:change.before??null,after:change.after??null};
  });
  const eligible=new Set(['UNRELATED_STATIC_TEXT_ONLY','UNRELATED_STATIC_ROUTE_WITH_BOUND_EVIDENCE']);
  const blocked=paths.filter(item=>!eligible.has(item.classification));
  return {schema:'pcm-limited-baseline-change-impact/v1',limitationId:limitation.id,status:blocked.length?'BLOCKED':'PASS',behavioralVerification:'INCOMPLETE',changes:paths,
    reason:blocked.length?'Limited baseline does not authorize changes with direct or uncertain impact on unresolved behavior.':'Every changed path is covered by registered static text-only or independently generated static-route evidence.',
    evidenceRule:'Exact changed inventory, committed ownership evidence, reproducibility tests, runtime dependencies, navigation, forms, inline scripts, shared assets, and direct affected routes are checked; unknown effects fail closed.'};
}
function verifyLimitedBaselineImpact(baseline,workflow,packagePath) {
  const changes=workflow.changes.map(change=>({ ...change,
    beforeBytes:change.before?readFile(join(baseline.package.root,...change.path.split('/'))):Buffer.alloc(0),
    afterBytes:change.after?readFile(join(packagePath,...change.path.split('/'))):null }));
  return Promise.all(changes.map(async change=>({...change,beforeBytes:await change.beforeBytes,afterBytes:await change.afterBytes})))
    .then(resolved=>assessLimitedBaselineChangeImpact(baseline,resolved,workflow.owners));
}
function gitValue(root,args) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)));
  env.GIT_NO_REPLACE_OBJECTS='1';
  const result=spawnSync('git',['-C',root,...args],{encoding:'utf8',env,windowsHide:true,timeout:10000});
  if(result.error||result.status!==0)fail('Could not verify the deployment tooling Git identity');
  return result.stdout.trim();
}
async function bindIndependentSourceRootUnprotected({runDir,sourceRoot,approvedSourceCommit,approvedSourceBranch}) {
  if(!isAbsolute(runDir??'')||!isAbsolute(sourceRoot??''))fail('Run and source roots must be explicit absolute paths');
  const releaseDir=join(runDir,'release'),workflowBytes=await readFile(join(runDir,'workflow.json')),workflow=JSON.parse(workflowBytes.toString('utf8'));
  const planBytes=await readFile(join(releaseDir,'release-plan.json')),plan=JSON.parse(planBytes.toString('utf8'));
  const {releasePlanSha256,...unsigned}=plan;
  if(sha(json(unsigned))!==releasePlanSha256)fail('Release plan integrity validation failed before source-root binding');
  const boundWorkflow={selection:workflow.selection,verificationFiles:workflow.verificationFiles,owners:workflow.owners,...(workflow.redirectChecks?.length?{redirectChecks:workflow.redirectChecks}:{}),...(workflow.limitedBaselineImpact?{limitedBaselineImpact:workflow.limitedBaselineImpact}:{}),...(workflow.manusRetirement?{releaseType:'manus-analytics-retirement',manusRetirement:workflow.manusRetirement}:{}),...(workflow.releaseType===HERO_IMAGE_REPAIR_RELEASE_TYPE?{releaseType:workflow.releaseType,heroImageReferenceRepair:workflow.heroImageReferenceRepair}:{}),...(workflow.candidateLifecycle?{candidateLifecycle:workflow.candidateLifecycle}:{})};
  if(JSON.stringify(plan.workflow)!==JSON.stringify(boundWorkflow))fail('Workflow metadata does not match its immutable release plan');
  const record=await createIndependentSourceRootBinding({workflow,planSha256:releasePlanSha256,workflowSha256:sha(workflowBytes),runDir,sourceRoot,sourceCommit:approvedSourceCommit,sourceBranch:approvedSourceBranch,toolingRoot:REPO,toolingCommit:gitValue(REPO,['rev-parse','HEAD']),toolingBranch:gitValue(REPO,['branch','--show-current'])});
  const path=sourceRootBindingPath(releaseDir),bytes=json(record);
  await markOperationEffect();
  await writeFile(path,bytes,{flag:'wx'});
  return {path,sha256:sha(bytes),sourceRoot:record.sourceRoot,toolingRoot:record.toolingRoot,sourceFileCount:record.sourceFiles.length};
}
async function validateIndependentRouteEvidence(workflow,runDir,plan,workflowBytes) {
  const local=await load(join(runDir,'local-verification.json'));
  let requiresSeparateRoot=false;
  for(const owner of workflow.owners??[]){
    const evidence=owner.independentStaticEvidence;
    if(!evidence)continue;
    for(const path of [...evidence.sourcePaths,...evidence.reproducibilityTests]){
      const absolute=resolve(REPO,path);let bound=workflow.verificationFiles.find(file=>resolve(file.path)===absolute),boundPath=absolute;
      if(!bound){
        const matches=workflow.verificationFiles.filter(file=>typeof file.path==='string'&&file.path.replaceAll('\\','/').toLowerCase().endsWith('/'+path.toLowerCase()));
        if(!matches.length||new Set(matches.map(file=>`${resolve(file.path)}:${file.sha256}`)).size!==1)fail('Independent route source or reproducibility test is not uniquely hash-bound: '+path);
        requiresSeparateRoot=true;bound=matches[0];boundPath=resolve(bound.path);
      }else if(bound.sha256!==(await ref(absolute)).sha256)fail('Independent route source or reproducibility test hash changed: '+path);
      if(evidence.reproducibilityTests.includes(path)&&!local.tests?.some(file=>resolve(file.path)===boundPath&&file.sha256===bound.sha256))fail('Independent route reproducibility test is not recorded as executed: '+path);
    }
  }
  if(!requiresSeparateRoot)return undefined;
  const releaseDir=join(runDir,'release'),bindingPath=sourceRootBindingPath(releaseDir);
  const stat=await lstat(bindingPath).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
  if(!stat||!stat.isFile()||stat.isSymbolicLink()||stat.isReparsePoint?.())fail('Separate authoritative source root requires an immutable source-root binding record');
  const bytes=await readFile(bindingPath),record=JSON.parse(bytes.toString('utf8'));
  const baseChecked=await validateIndependentSourceRootBinding({record,workflow,planSha256:plan.releasePlanSha256,workflowSha256:sha(workflowBytes),runDir,toolingRoot:record.toolingRoot?.path});
  if(baseChecked.recordSha256!==sha(bytes))fail('Separate source-root binding record hash is invalid');
  const successor=await validateToolingRootSuccessorChain({original:record,releaseDir,toolingRoot:REPO});
  const previewPath=join(runDir,'release','release-state-preview.json');
  const preview=await readFile(previewPath).then(value=>JSON.parse(value.toString('utf8')),error=>{if(error.code==='ENOENT')return null;throw error;});
  if(preview&&preview.sourceRootBindingSha256!==baseChecked.recordSha256)fail('Preview release state is not bound to the original immutable separate source root');
  return baseChecked.recordSha256;
}
export async function localChecks(packagePath,changes,tests,features,dependencies,{repositorySourceRoot=null,candidateBinding=null}={}) {
  const files=tests??[];
  for(const feature of features)if(!files.some(t=>t.covers?.includes(feature)))fail('Required local functionality test missing: '+feature);
  const executionRoot=repositorySourceRoot?resolve(repositorySourceRoot):packagePath;
  if(repositorySourceRoot&&!isAbsolute(repositorySourceRoot))fail('Repository source root must be absolute');
  if(repositorySourceRoot&&candidateBinding&&executionRoot!==REPO)fail('Manus repository-source tests must execute from the verified release repository root');
  const toolSourceRoot=repositorySourceRoot?executionRoot:REPO;
  const paths=[join(toolSourceRoot,'tools/deployment-preflight/website-candidate.test.mjs'),...files.map(t=>t.path)];
  const fingerprints=[];
  for(const p of paths){if(!isAbsolute(p)||!inside(p,join(toolSourceRoot,'tools'))||!p.match(/\.test\.(?:mjs|cjs)$/))fail('Local tests must be explicit repository test files');await ordinary(p);fingerprints.push(await ref(p));}
  for(const name of ['validate-candidate-html.mjs','package.json','package-lock.json']){const p=join(toolSourceRoot,'tools/deployment-preflight',name);await ordinary(p);fingerprints.push(await ref(p));}
  for(const t of files)if(t.sha256!==(await ref(t.path)).sha256)fail('Local test source hash mismatch');
  const bindingFiles=[];
  if(candidateBinding){
    const {baselinePackageRoot,baselineManifestSha256,candidateManifestSha256,sourceEvidencePaths=[]}=candidateBinding;
    if(resolve(packagePath)!==resolve(candidateBinding.candidatePackageRoot)||!isAbsolute(baselinePackageRoot)||!/^[a-f0-9]{64}$/.test(baselineManifestSha256??'')||!/^[a-f0-9]{64}$/.test(candidateManifestSha256??''))fail('Manus test execution requires explicit candidate and predecessor package bindings');
    const candidateManifest=await scanCandidate(packagePath),candidateHash=sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidateManifest.files}));
    if(candidateHash!==candidateManifestSha256)fail('Manus candidate manifest changed before required tests');
    const baselineManifest=await scanCandidate(baselinePackageRoot),baselineHash=sha(json({schema:'pcm-release-candidate-manifest/v1',files:baselineManifest.files}));
    if(baselineHash!==baselineManifestSha256)fail('Manus accepted predecessor manifest changed before required tests');
    for(const path of sourceEvidencePaths){await ordinary(path);bindingFiles.push(await ref(path));}
    candidateBinding={...candidateBinding,candidatePackageRoot:resolve(packagePath),baselinePackageRoot:resolve(baselinePackageRoot),sourceRepositoryRoot:executionRoot};
  }
  const run=dependencies.runLocalTests??((args,env,execution)=>{
    const childEnv={...process.env,...env};
    // A parent node:test process must not cause this independent test command
    // to be treated as a recursive runner and silently skip its files.
    delete childEnv.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath,args,{cwd:execution.cwd,encoding:'utf8',timeout:120000,windowsHide:true,env:childEnv});
  });
  const redirectChecks=changes.flatMap(c=>c.redirectChecks??[]);
  const env={PCM_QA_SITE_ROOT:join(packagePath,'site-copy'),PCM_QA_PACKAGE_ROOT:packagePath,PCM_QA_CHANGED_PATHS:JSON.stringify(changes.map(c=>c.path)),PCM_QA_REDIRECT_CHECKS:JSON.stringify(redirectChecks)};
  if(candidateBinding)Object.assign(env,{PCM_QA_SOURCE_REPOSITORY_ROOT:executionRoot,PCM_QA_CANDIDATE_PACKAGE_ROOT:candidateBinding.candidatePackageRoot,PCM_QA_ACCEPTED_PREDECESSOR_PACKAGE_ROOT:candidateBinding.baselinePackageRoot,PCM_QA_CANDIDATE_MANIFEST_SHA256:candidateBinding.candidateManifestSha256,PCM_QA_PREDECESSOR_MANIFEST_SHA256:candidateBinding.baselineManifestSha256});
  const result=await run(['--test',...paths],env,{cwd:executionRoot,verificationContext:candidateBinding?{kind:'manus-repository-source-and-bound-candidate-payload',...candidateBinding}: {kind:'ordinary-candidate-package',candidatePackageRoot:packagePath}});
  if(result.status!==0||result.error)fail(`Required local website tests failed${result.error?`: ${result.error.message}`:''}${result.stderr?`\n${result.stderr}`:''}${result.stdout?`\n${result.stdout}`:''}`);
  // Recheck code after execution. Tests must not rewrite their own sources.
  for(const f of fingerprints)if((await ref(f.path)).sha256!==f.sha256)fail('Local test source changed while running');
  if(candidateBinding){
    const candidateManifest=await scanCandidate(packagePath),candidateHash=sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidateManifest.files}));
    const baselineManifest=await scanCandidate(candidateBinding.baselinePackageRoot),baselineHash=sha(json({schema:'pcm-release-candidate-manifest/v1',files:baselineManifest.files}));
    if(candidateHash!==candidateBinding.candidateManifestSha256)fail('Manus candidate package changed during required repository-source tests');
    if(baselineHash!==candidateBinding.baselineManifestSha256)fail('Manus accepted predecessor package changed during required repository-source tests');
    for(const file of bindingFiles)if((await ref(file.path)).sha256!==file.sha256)fail('Manus source evidence changed during required tests');
  }
  return {status:'PASS',tests:fingerprints,features,exitCode:result.status,...(candidateBinding?{verificationContext:{kind:'manus-repository-source-and-bound-candidate-payload',...candidateBinding,sourceEvidence:bindingFiles}}:{verificationContext:{kind:'ordinary-candidate-package',candidatePackageRoot:packagePath}})};
}
async function validateManusTestExecutionContext(local,workflow,baseline) {
  const execution=local?.verificationContext,expectedSourceEvidence=MANUS_RETIREMENT_EVIDENCE_PATHS.map(path=>resolve(path)).sort();
  if(execution?.kind!=='manus-repository-source-and-bound-candidate-payload'||resolve(execution.sourceRepositoryRoot??'')!==REPO||resolve(execution.candidatePackageRoot??'')!==resolve(workflow.packagePath)||resolve(execution.baselinePackageRoot??'')!==resolve(baseline.package.root))fail('Manus repository-source and candidate-payload test bindings are missing or inconsistent');
  const candidate=await scanCandidate(workflow.packagePath),candidateHash=candidateManifestHash(candidate.files);
  const predecessor=await scanCandidate(baseline.package.root),predecessorHash=candidateManifestHash(predecessor.files);
  if(candidateHash!==execution.candidateManifestSha256||candidateHash!==workflow.candidateManifestSha256)fail('Manus local test record is not bound to the actual candidate package');
  if(predecessorHash!==execution.baselineManifestSha256)fail('Manus local test record is not bound to the accepted predecessor package');
  const recorded=(execution.sourceEvidence??[]).map(file=>resolve(file.path)).sort();
  if(JSON.stringify(recorded)!==JSON.stringify(expectedSourceEvidence))fail('Manus source evidence test bindings are incomplete or unexpected');
  for(const file of execution.sourceEvidence)if((await ref(file.path)).sha256!==file.sha256)fail('Manus source evidence changed after required tests: '+file.path);
  if(local.status!=='PASS'||!Array.isArray(local.tests)||local.tests.some(file=>!isAbsolute(file.path)||!inside(file.path,join(REPO,'tools'))))fail('Manus repository-source test result is incomplete');
}
async function context(runDir,{allowSelectedVersion=null,historical=false}={}) {
  const workflow=await load(join(runDir,'workflow.json'));
  if(workflow.schema!=='pcm-guarded-workflow/v1')fail('Unknown workflow record');
  const plan=await load(join(runDir,'release','release-plan.json'));
  const {releasePlanSha256,...unsignedPlan}=plan;
  if(plan.schema!=='pcm-guarded-release-plan/v1'||sha(json(unsignedPlan))!==releasePlanSha256)fail('Release plan integrity validation failed');
  if(workflow.manusRetirement){
    try{assertManusRetirementSmokeScope(plan,workflow.owners,BROWSER_CHECKS);}catch(error){fail(error.message);}
  }
  const heroImageRelease=workflow.releaseType===HERO_IMAGE_REPAIR_RELEASE_TYPE;
  if(workflow.releaseType!==undefined&&!heroImageRelease&&workflow.releaseType!=='manus-analytics-retirement')fail('Workflow release type is not supported');
  if(heroImageRelease&&workflow.manusRetirement)fail('Image-reference repair cannot be combined with Manus retirement');
  const boundWorkflow={selection:workflow.selection,verificationFiles:workflow.verificationFiles,owners:workflow.owners,...(workflow.redirectChecks?.length?{redirectChecks:workflow.redirectChecks}:{}),...(workflow.limitedBaselineImpact?{limitedBaselineImpact:workflow.limitedBaselineImpact}:{}),...(workflow.manusRetirement?{releaseType:'manus-analytics-retirement',manusRetirement:workflow.manusRetirement}:{}),...(heroImageRelease?{releaseType:HERO_IMAGE_REPAIR_RELEASE_TYPE,heroImageReferenceRepair:workflow.heroImageReferenceRepair}:{})};
  if(workflow.candidateLifecycle)boundWorkflow.candidateLifecycle=workflow.candidateLifecycle;
  if(JSON.stringify(plan.workflow)!==JSON.stringify(boundWorkflow))fail('Workflow metadata does not match the hash-bound release plan');
  let lifecyclePreparation=null;
  if(workflow.candidateLifecycle){
    const {preparation}=await validateLifecycleArtifacts(dirname(runDir));lifecyclePreparation=preparation;
    const candidate=JSON.parse(await readFile(join(runDir,'candidate-identity.json'),'utf8'));
    if(resolve(plan.candidatePackage)!==resolve(workflow.packagePath)||plan.candidateManifestSha256!==workflow.candidateManifestSha256
      ||plan.allowlistSha256!==candidate.inputs.approvedChangesSha256)fail('Release plan does not bind the managed candidate');
    if(workflow.candidateLifecycle.sourceWorktree&&!historical){
      const source=preparation.inputs.sourceRevision;
      if(!source)fail('Managed source revision is missing from preparation identity');
      const checked=await validateManagedSourceWorktree({repoRoot:REPO,deploymentRoot:dirname(dirname(dirname(dirname(runDir)))),preparationId:preparation.preparationId,sourceCommit:source.commit,sourceRef:source.ref});
      if(JSON.stringify(checked)!==JSON.stringify(workflow.candidateLifecycle.sourceWorktree))fail('Managed source worktree differs from the approved binding');
    }else if(!workflow.candidateLifecycle.sourceWorktree&&preparation.inputs.sourceRevision!==null)fail('Managed source worktree binding is missing');
  }
  if(historical){
    const {paths,observedHashes}=lifecyclePreparation?.provenance??{};
    if(!paths||!observedHashes||paths.baseline!==plan.baselinePath||paths.acceptance!==plan.acceptancePath||
      observedHashes.acceptance!==plan.acceptanceSha256||
      workflow.selection.sha256!==observedHashes.selection)fail('Historical baseline references do not bind the preparation');
    await validatePreparationInputs(lifecyclePreparation,REPO,{historical:true});
    const baselineBytes=await readFile(paths.baseline),acceptanceBytes=await readFile(paths.acceptance);
    if(sha(baselineBytes)!==plan.baselineSha256)fail('Historical predecessor baseline changed');
    const identity=await readBaselineIdentity(paths.baseline);
    const acceptance=validateBaselineAcceptance({bytes:acceptanceBytes,baselineBytes,baselineHash:identity.hash,workerName:'newpurely',workerVersion:identity.version});
    if(acceptance.status!=='ACCEPTED'||identity.version!==workflow.productionVersion)fail('Historical predecessor acceptance is invalid');
    const candidate=await scanCandidate(workflow.packagePath);
    if(sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidate.files}))!==workflow.candidateManifestSha256)
      fail('Historical candidate package changed');
    const local=await readFile(join(runDir,'local-verification.json'));
    if(!workflow.verificationFiles?.some(f=>resolve(f.path)===resolve(join(runDir,'local-verification.json'))&&f.sha256===sha(local)))
      fail('Historical local verification is not bound');
    return {workflow,plan,selected:null,sourceRootBindingSha256:null};
  }
  const selected=await readAcceptedSelection(workflow.selection.path);
  const sourceRootBindingSha256=await validateIndependentRouteEvidence(workflow,runDir,plan,await readFile(join(runDir,'workflow.json')));
  const selectionUnchanged=(await ref(workflow.selection.path)).sha256===workflow.selection.sha256&&selected.workerVersion===workflow.productionVersion;
  if(!selectionUnchanged&&(!allowSelectedVersion||selected.workerVersion!==allowSelectedVersion))fail('Accepted selection changed; prepare a new candidate');
  if(lifecyclePreparation)await validatePreparationInputs(lifecyclePreparation,REPO,{allowSelectionChange:!selectionUnchanged&&Boolean(allowSelectedVersion),allowToolingSuccessor:Boolean(sourceRootBindingSha256)});
  // Limited-impact evidence is assessed against the immutable predecessor
  // package bound into the release plan. Baseline acceptance advances the
  // central selection, but must not change the meaning of that assessment.
  const predecessorBaselineRef=await ref(plan.baselinePath);
  if(predecessorBaselineRef.sha256!==plan.baselineSha256)fail('Immutable predecessor baseline integrity validation failed');
  const predecessorBaseline=await load(plan.baselinePath);
  const localVerification=await load(join(runDir,'local-verification.json'));
  if(workflow.manusRetirement)await validateManusTestExecutionContext(localVerification,workflow,predecessorBaseline);
  const computedImpact=workflow.manusRetirement
    ? await validateManusRetirementEvidence({baseline:predecessorBaseline,baselineBytes:await readFile(plan.baselinePath),selectedBaselineSha256:plan.baselineSha256,baselineManifestFiles:(await scanCandidate(predecessorBaseline.package.root)).files,candidateManifestFiles:(await scanCandidate(workflow.packagePath)).files,candidateManifestSha256:workflow.candidateManifestSha256,baselinePackageRoot:predecessorBaseline.package.root,candidatePackageRoot:workflow.packagePath,localTestPaths:localVerification.tests.map(t=>t.path)})
    : await verifyLimitedBaselineImpact(predecessorBaseline,workflow,workflow.packagePath);
  if(workflow.manusRetirement){if(JSON.stringify(computedImpact)!==JSON.stringify(workflow.manusRetirement))fail('Manus retirement eligibility evidence changed or blocks this release');}
  else if(heroImageRelease){
    const [baselineManifest,candidateManifest]=await Promise.all([scanCandidate(predecessorBaseline.package.root),scanCandidate(workflow.packagePath)]);
    const computedHero=await assessHeroImageReferenceRepair({baselineSha256:plan.baselineSha256,changes:workflow.changes,owners:workflow.owners,baselinePackageRoot:predecessorBaseline.package.root,candidatePackageRoot:workflow.packagePath,baselineFiles:baselineManifest.files,candidateFiles:candidateManifest.files});
    if(computedImpact?.status!=='BLOCKED'||computedHero.status!=='PASS'||JSON.stringify(computedHero)!==JSON.stringify(workflow.heroImageReferenceRepair))fail('Dedicated hero image-reference eligibility evidence changed or blocks this release');
    if(JSON.stringify(plan.workflow?.limitedBaselineImpact)!==JSON.stringify(computedImpact))fail('Release plan does not bind the blocked general limited-baseline assessment');
    if(JSON.stringify(plan.workflow?.heroImageReferenceRepair)!==JSON.stringify(computedHero))fail('Release plan does not bind dedicated hero image-reference eligibility');
  }
  else if(JSON.stringify(computedImpact)!==JSON.stringify(workflow.limitedBaselineImpact??null)||computedImpact?.status==='BLOCKED')fail('limited baseline impact assessment changed or blocks this release');
  if(!workflow.manusRetirement&&!heroImageRelease&&computedImpact&&JSON.stringify(plan.workflow?.limitedBaselineImpact)!==JSON.stringify(computedImpact))fail('release plan does not bind the limited baseline impact assessment');
  await validatePreparedWorkflowEvidence({runDir,workflow,plan,allowSelectedVersion});
  const candidate=await scanCandidate(workflow.packagePath);
  if(sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidate.files}))!==workflow.candidateManifestSha256)fail('Candidate package changed after verification');
  return {workflow,plan,selected,sourceRootBindingSha256};
}
async function effectiveSmokePolicy(workflow,plan) {
  return deriveSmokePolicy(plan,workflow.owners);
}
async function validatePreparationExecution(preparationContext) {
  if(!preparationContext)return;
  const record=preparationContext.identity,source=record.inputs.sourceRevision;
  await validatePreparationInputs(record,REPO);
  if(source){
    const checked=await validateManagedSourceWorktree({repoRoot:REPO,deploymentRoot:dirname(dirname(dirname(preparationContext.preparationRoot))),
      preparationId:record.preparationId,sourceCommit:source.commit,sourceRef:source.ref});
    if(JSON.stringify(checked)!==JSON.stringify(preparationContext.sourceWorktree))fail('Source worktree changed before execution');
  }else if(preparationContext.sourceWorktree)fail('Unexpected source worktree');
}
export async function prepareWorkflow({selectionPath,changesPath,runDir},dependencies={},preparationContext=null) {
  await validatePreparationExecution(preparationContext);
  for(const p of [selectionPath,changesPath,runDir])if(!isAbsolute(p??''))fail('selection, changes and run-dir must be explicit absolute paths');
  await outsideGit(runDir);
  const selected=await readAcceptedSelection(selectionPath),baseline=await load(selected.baselinePath);
  const inspected=await inspectOwnerBaseline({baselinePath:selected.baselinePath,workerVersion:selected.workerVersion});
  if(inside(runDir,baseline.package.root)||inside(baseline.package.root,runDir)||inside(runDir,dirname(selected.baselinePath)))fail('Workflow must not overwrite baseline records or package');
  const requestBytes=await readFile(changesPath),request=JSON.parse(requestBytes);
  if(request.schema!=='pcm-website-change-request/v1'||!Array.isArray(request.changes)||!request.changes.length)fail('An exact nonempty website change list is required');
  const heroImageRelease=request.releaseType===HERO_IMAGE_REPAIR_RELEASE_TYPE;
  let manusRelease;try{manusRelease=heroImageRelease?false:isManusRetirementReleaseType(request.releaseType);}catch(error){fail(error.message);}
  if(heroImageRelease&&manusRelease)fail('Image-reference repair cannot be combined with Manus retirement');
  let manusOwnersByPath=null;
  if(manusRelease){
    const [ownership,stage2]=await Promise.all(MANUS_RETIREMENT_EVIDENCE_PATHS.map(load));
    const specialOwners=resolveManusRetirementOwners(ownership,stage2,request.changes.map(change=>change.path),(await ref(selected.baselinePath)).sha256);
    manusOwnersByPath=new Map(specialOwners.map(owner=>[owner.path,owner]));
  }
  const recorded=new Map(baseline.file_hashes.map(f=>[f.path,f])),changes=[],owners=[],features=new Set(request.features??[]),seen=new Set();
  for(const c of request.changes){
    if(typeof c.path!=='string'||seen.has(c.path.toLowerCase())||!c.reason?.trim())fail('Duplicate or incomplete authorized change');seen.add(c.path.toLowerCase());
    const owner=manusRelease?manusOwnersByPath.get(c.path):(dependencies.identifyOwner??identifyOwner)(c.path);
    if(!owner)fail('Manus ownership lookup did not resolve the exact authorized page: '+c.path);
    owners.push(owner);
    const old=recorded.get(c.path),before=old?`${old.bytes}:${old.sha256}`:null;
    if(c.before!==before)fail('Requested change is based on different production bytes: '+c.path);
    let bytes=null;if(c.replacement!==null){if(!isAbsolute(c.replacement??''))fail('Replacement must be an explicit file');await ordinary(c.replacement);bytes=await readFile(c.replacement);}
    const after=bytes?`${bytes.length}:${sha(bytes)}`:null;if(c.after!==after)fail('Replacement hash differs from authorized bytes');
    const oldBytes=old?await readFile(join(baseline.package.root,c.path)):Buffer.alloc(0);
    const exactHeroBundle=heroImageRelease&&isExactHeroImageBundleChange({path:c.path,beforeBytes:oldBytes,afterBytes:bytes??Buffer.alloc(0)});
    const inferred=before===after||exactHeroBundle?[]:inferredFeatures(oldBytes.toString(),bytes?.toString()??'',c.path);
    for(const feature of inferred)features.add(feature);
    const redirectChecks=c.path==='worker/index.mjs'&&before!==after?addedWorkerRedirects(oldBytes,bytes??Buffer.alloc(0))??undefined:undefined;
    changes.push({path:c.path,before,after,reason:c.reason,bytes,beforeBytes:oldBytes,...(redirectChecks?{redirectChecks}:{})});
  }
  const sourceRoot=preparationContext?.sourceWorktree?.path??REPO;
  const sourcePath=path=>join(sourceRoot,...path.split('/'));
  const sourceTestPath=testPath=>inside(resolve(testPath),REPO)?join(sourceRoot,relative(REPO,resolve(testPath))):resolve(testPath);
  const declaredTestPaths=new Set((request.localTests??[]).map(test=>resolve(sourceTestPath(test.path))));
  for(const owner of owners){
    const evidence=owner.independentStaticEvidence;
    if(!evidence)continue;
    for(const path of [...evidence.sourcePaths,...evidence.reproducibilityTests]){
      const absolute=sourcePath(path);
      await ordinary(absolute);
      if(evidence.reproducibilityTests.includes(path)&&!declaredTestPaths.has(absolute))fail('Independent static route preparation must execute its registered reproducibility test: '+path);
    }
  }
  if([...features].some(f=>!['estimate','chatbot','callback','email','submission','redirect'].includes(f)))fail('Unsupported required functionality');
  const prior=await lstat(runDir).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  if(prior){
    if(!prior.isDirectory()||prior.isSymbolicLink())fail('Workflow directory is not an ordinary directory');
    const {workflow}=await context(runDir);
    if(resolve(workflow.selection.path)!==resolve(selectionPath)||!workflow.verificationFiles.some(f=>resolve(f.path)===resolve(changesPath)&&f.sha256===sha(requestBytes)))fail('Existing preparation belongs to different inputs');
    const summary=await load(join(runDir,'summary.json'));
    return {...summary,resumedWithoutPreparation:true,historicalVerification:true,summaryText:summary.summaryText+'\nReused prior preparation; run verify for fresh production evidence.'};
  }
  await mkdir(runDir,{recursive:false});
  const packagePath=join(runDir,'package');await mkdir(packagePath);
  for(const f of baseline.file_hashes){const dest=join(packagePath,f.path);await mkdir(dirname(dest),{recursive:true});await copyFile(join(baseline.package.root,f.path),dest);}
  const allowlist=[];
  for(const c of changes){if(c.before===c.after)continue;const dest=join(packagePath,c.path);if(c.bytes===null)await unlink(dest);else{await mkdir(dirname(dest),{recursive:true});await writeFile(dest,c.bytes);}allowlist.push({path:c.path,before:c.before,after:c.after,reason:c.reason});}
  const allowlistPath=join(runDir,'approved-changes.json');await save(allowlistPath,{schema:'pcm-approved-changes/v1',changes:allowlist});
  let requestedTests=(request.localTests??[]).map(test=>({...test,path:sourceTestPath(test.path)}));
  if(heroImageRelease){
      const testPath=join(sourceRoot,'tools/deployment-preflight/image-reference-repair-eligibility.test.mjs'),testRef=await ref(testPath);
    const supplied=new Map(requestedTests.map(test=>[resolve(test.path),test]));
    const existing=supplied.get(resolve(testPath));
    if(existing&&existing.sha256!==testRef.sha256)fail('Hero image-reference eligibility test hash does not match the approved tooling source');
    supplied.set(resolve(testPath),{path:testPath,sha256:testRef.sha256});
    requestedTests=[...supplied.values()];
  }
  if(manusRelease){
    const ownership=await load(MANUS_RETIREMENT_EVIDENCE_PATHS[0]);
    const stage2=await load(MANUS_RETIREMENT_EVIDENCE_PATHS[1]);
    const required=[...new Set([...(ownership.pages??[]).flatMap(p=>p.testPaths??[]),...(stage2.regressionTests??[]).map(t=>t.path)])];
    const supplied=new Map(requestedTests.map(t=>[resolve(t.path),t]));
      for(const path of required){const absolute=resolve(REPO,path);if(!supplied.has(absolute))supplied.set(absolute,{path:absolute,sha256:(await ref(absolute)).sha256});}
    requestedTests=[...supplied.values()];
  }
  const localChanges=changes.filter(c=>c.before!==c.after);
  await validatePreparationExecution(preparationContext);
  const local=await localChecks(packagePath,localChanges,requestedTests,[...features],dependencies,manusRelease?{repositorySourceRoot:REPO,candidateBinding:{candidatePackageRoot:packagePath,baselinePackageRoot:baseline.package.root,candidateManifestSha256:candidateManifestHash((await scanCandidate(packagePath)).files),baselineManifestSha256:candidateManifestHash((await scanCandidate(baseline.package.root)).files),sourceEvidencePaths:MANUS_RETIREMENT_EVIDENCE_PATHS}}:preparationContext?.sourceWorktree?{repositorySourceRoot:sourceRoot}:{});await save(join(runDir,'local-verification.json'),local);
  const verificationFiles=[await ref(changesPath),await ref(join(runDir,'local-verification.json')),...local.tests,await ref((await readAccountBinding()).configPath),await ref(routeOwnershipSnapshotPath),await ref(routeOwnershipModulePath)];
  for(const owner of owners)for(const source of owner.independentStaticEvidence?.sourcePaths??[])verificationFiles.push(await ref(sourcePath(source)));
  for(const owner of owners){if(!owner.sourcePath||owner.kind==='asset'||owner.kind==='worker')continue;const p=sourcePath(owner.sourcePath.replaceAll('\\','/'));await ordinary(p);verificationFiles.push(await ref(p));}
  if(manusRelease)for(const p of MANUS_RETIREMENT_EVIDENCE_PATHS)verificationFiles.push(await ref(p));
  if(heroImageRelease)verificationFiles.push(await ref(HERO_IMAGE_REPAIR_POLICY_PATH));
  const candidate=await scanCandidate(packagePath),candidateManifestSha256=candidateManifestHash(candidate.files);
  let candidateLifecycle=null;
  if(preparationContext){
    validatePreparationIdentity(preparationContext.identity);
    const allowlistBytes=await readFile(allowlistPath),manifestBytes=json({schema:'pcm-release-candidate-manifest/v1',files:candidate.files});
    const candidateIdentity=createCandidateIdentity({preparationId:preparationContext.identity.preparationId,preparationIdentitySha256:preparationContext.identity.preparationId.slice(5),approvedChangesBytes:allowlistBytes,candidateManifestBytes:manifestBytes,operationalPaths:{preparationRoot:preparationContext.preparationRoot,runDir:resolve(runDir),sourceWorktree:preparationContext.sourceWorktree?.path??null}});
    await atomicWriteNew(join(runDir,'candidate-manifest.json'),manifestBytes);
    const candidateIdentityPath=join(runDir,'candidate-identity.json');await atomicWriteNew(candidateIdentityPath,json(candidateIdentity));
    const preparationIdentityPath=join(preparationContext.preparationRoot,'preparation-identity.json');
    candidateLifecycle={schema:'pcm-candidate-lifecycle-binding/v1',preparationId:preparationContext.identity.preparationId,candidateId:candidateIdentity.candidateId,preparationIdentitySha256:preparationContext.identity.preparationId.slice(5),preparationIdentityRecordSha256:sha(await readFile(preparationIdentityPath)),candidateIdentityRecordSha256:sha(await readFile(candidateIdentityPath)),preparationIdentityPath,sourceWorktree:preparationContext.sourceWorktree??null};
  }
  const redirectChecks=changes.flatMap(c=>c.redirectChecks??[]);
  const workflow={schema:'pcm-guarded-workflow/v1',selection:await ref(selectionPath),changes:changes.map(({bytes,beforeBytes,...c})=>c),owners,verificationFiles,packagePath,productionVersion:selected.workerVersion,candidateManifestSha256,noChanges:allowlist.length===0,...(redirectChecks.length?{redirectChecks}:{}),...(candidateLifecycle?{candidateLifecycle}:{})};
  let limitedImpact=null,heroImageReferenceRepair=null;
  if(manusRelease){
    const manifest=await scanCandidate(packagePath);
    const evidence=await validateManusRetirementEvidence({baseline,baselineBytes:await readFile(selected.baselinePath),selectedBaselineSha256:(await ref(selected.baselinePath)).sha256,baselineManifestFiles:(await scanCandidate(baseline.package.root)).files,candidateManifestFiles:manifest.files,candidateManifestSha256,baselinePackageRoot:baseline.package.root,candidatePackageRoot:packagePath,localTestPaths:local.tests.map(t=>t.path)});
    workflow.manusRetirement=evidence;
  }else{
    limitedImpact=assessLimitedBaselineChangeImpact(baseline,changes,owners);
    if(heroImageRelease){
      if(limitedImpact?.status!=='BLOCKED')fail('Hero image-reference eligibility only applies to the exact limited-baseline blocked case.');
      const baselineManifest=await scanCandidate(baseline.package.root),candidateManifest=await scanCandidate(packagePath);
      heroImageReferenceRepair=await assessHeroImageReferenceRepair({baselineSha256:(await ref(selected.baselinePath)).sha256,changes,owners,baselinePackageRoot:baseline.package.root,candidatePackageRoot:packagePath,baselineFiles:baselineManifest.files,candidateFiles:candidateManifest.files});
      if(heroImageReferenceRepair.status!=='PASS')fail('Dedicated hero image-reference eligibility blocks this change: '+heroImageReferenceRepair.reason);
      workflow.releaseType=HERO_IMAGE_REPAIR_RELEASE_TYPE;workflow.heroImageReferenceRepair=heroImageReferenceRepair;workflow.limitedBaselineImpact=limitedImpact;
    }else if(limitedImpact?.status==='BLOCKED')fail('limited baseline blocks this change: '+limitedImpact.reason);
    if(limitedImpact)workflow.limitedBaselineImpact=limitedImpact;
  }
  const routes=[...owners.filter(o=>o.route).map(o=>o.route),...(request.routes??[])];
  if(manusRelease)routes.push('/great-canadian-vanlines-agent/');
  if(heroImageRelease)routes.push('/great-canadian-vanlines-agent/');
  if(owners.some(o=>o.kind==='asset'))routes.push('/','/local/','/surrey/');
  if(routes.some(r=>typeof r!=='string'||!r.startsWith('/')||r.startsWith('//')||r.includes('..')||r.includes('?')||r.includes('#')))fail('Smoke routes must be explicit same-site paths');
  if(redirectChecks.some(item=>!routes.includes(item.destinationPath)))fail('Every Worker redirect destination must be included in the candidate smoke routes');
  await save(join(runDir,'workflow.json'),workflow);
  const riskAssessment=classifyChangeRisk({changes:changes.filter(c=>c.before!==c.after).map(c=>({path:c.path,beforeBytes:c.beforeBytes,afterBytes:c.bytes})),owners,features:[...features]});
  const policy=smokePolicy(allowlist,[...features],routes,riskAssessment);
  await validatePreparationExecution(preparationContext);
  if(!allowlist.length){
    const report=await runUnifiedPreflight({baselineMode:'owner-attested',selectionPath,packagePath,workerName:'newpurely',allowlistPath,reportPath:join(runDir,'zero-change-verification.json')},dependencies.preflightDependencies??{});
    validatePreflightReport(report,selected.workerVersion);
    const summary={status:'NO_CHANGES',requested:changes.map(c=>c.path),actual:[],unexpected:[],verification:'PASS_WITH_ACCEPTED_LIMITATIONS',knownLimitations:report.acceptedLimitations.filter(item=>item.accepted===true&&item.status==='INCOMPLETE').map(item=>item.id),rollback:report.rollbackVersion,approvalScope:'NONE: nothing to upload',releaseCreated:false,...(candidateLifecycle?{preparationId:candidateLifecycle.preparationId,candidateId:candidateLifecycle.candidateId}:{})};summary.summaryText=summaryText(summary);await save(join(runDir,'summary.json'),summary);await writeFile(join(runDir,'summary.txt'),summary.summaryText,{flag:'wx'});return summary;
  }
  const release=await createReleasePlan({packagePath,baselinePath:selected.baselinePath,acceptancePath:selected.acceptancePath,allowlistPath,workerVersion:selected.workerVersion,releaseDir:join(runDir,'release'),smokeRequirements:policy,workflow:{selection:workflow.selection,verificationFiles,owners,...(redirectChecks.length?{redirectChecks}:{}),...(limitedImpact?{limitedBaselineImpact:limitedImpact}:{}),...(workflow.manusRetirement?{releaseType:'manus-analytics-retirement',manusRetirement:workflow.manusRetirement}:{}),...(heroImageRelease?{releaseType:HERO_IMAGE_REPAIR_RELEASE_TYPE,heroImageReferenceRepair}:{}),...(candidateLifecycle?{candidateLifecycle}:{})}},dependencies);
  if(preparationContext?.sourceWorktree&&owners.some(owner=>owner.independentStaticEvidence))await bindIndependentSourceRoot({runDir,sourceRoot:preparationContext.sourceWorktree.path,approvedSourceCommit:preparationContext.sourceWorktree.commit,approvedSourceBranch:preparationContext.sourceWorktree.branch});
  const rollbackIdentities=await resolveRollbackIdentities(release.plan);
  const summary={status:'AWAITING_UPLOAD_APPROVAL',accountId:release.plan.account.id,requested:changes.map(c=>c.path),actual:release.plan.approvedChanges.map(c=>c.path),unexpected:[],verification:'PASS_WITH_ACCEPTED_LIMITATIONS',riskClassification:policy.classification,knownLimitations:release.plan.acceptedLimitations,rollback:rollbackIdentities.baselineRollbackVersion,immediateRollback:rollbackIdentities.immediateRollbackAfterPromotion,historicalFallback:rollbackIdentities.historicalFallbackVersion,productionVersion:release.plan.productionVersion,owners,approvalScope:'UPLOAD only: exact candidate manifest '+release.plan.candidateManifestSha256+'; no production traffic',candidateManifestSha256,releasePlanSha256:release.plan.releasePlanSha256,requiredSmokeTests:policy,...(candidateLifecycle?{preparationId:candidateLifecycle.preparationId,candidateId:candidateLifecycle.candidateId}:{})};
  summary.summaryText=summaryText(summary);await save(join(runDir,'summary.json'),summary);await writeFile(join(runDir,'summary.txt'),summary.summaryText,{flag:'wx'});return summary;
}
export async function importCandidateWorkflow({selectionPath,changesPath,approvedChangesPath,candidatePackagePath,candidateManifestSha256,runDir},dependencies={}){
  for(const p of [selectionPath,changesPath,approvedChangesPath,candidatePackagePath,runDir])if(!isAbsolute(p??''))fail('selection, change request, allowlist, candidate package, and run directory must be absolute paths');
  if(!/^[a-f0-9]{64}$/i.test(candidateManifestSha256??''))fail('An exact candidate manifest SHA-256 is required');
  await outsideGit(runDir);await outsideGit(candidatePackagePath);
  const selected=await readAcceptedSelection(selectionPath),baseline=await load(selected.baselinePath);
  const inspected=await inspectOwnerBaseline({baselinePath:selected.baselinePath,workerVersion:selected.workerVersion});
  if(inside(runDir,baseline.package.root)||inside(baseline.package.root,runDir)||inside(runDir,dirname(selected.baselinePath))||inside(runDir,candidatePackagePath)||inside(candidatePackagePath,runDir))fail('Imported workflow must remain separate from the accepted baseline and immutable candidate');
  const prior=await lstat(runDir).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});if(prior)fail('Imported workflow destination must be new; existing records are preserved');
  const requestBytes=await readFile(changesPath),request=JSON.parse(requestBytes);
  if(request.schema!=='pcm-website-change-request/v1'||!Array.isArray(request.changes)||!request.changes.length)fail('An exact nonempty verified-candidate change request is required');
  if(request.releaseType!==undefined)fail('Special release types cannot be imported from an existing candidate');
  const allowlistBytes=await readFile(approvedChangesPath),allowlist=JSON.parse(allowlistBytes.toString('utf8'));
  if(allowlist.schema!=='pcm-approved-changes/v1'||!Array.isArray(allowlist.changes)||!allowlist.changes.length)fail('An exact approved-change allowlist is required');
  const candidateRoot=resolve(candidatePackagePath),candidate=await scanCandidate(candidateRoot),computedManifestSha256=sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidate.files}));
  if(computedManifestSha256!==candidateManifestSha256.toLowerCase())fail('Existing candidate manifest does not match the requested SHA-256');
  const baselineFiles=new Map((baseline.file_hashes??[]).map(f=>[f.path,f])),candidateFiles=new Map(candidate.files.map(f=>[f.path,f]));
  const allowByPath=new Map(allowlist.changes.map(c=>[c.path,c]));
  if(allowByPath.size!==allowlist.changes.length||request.changes.length!==allowlist.changes.length)fail('Change request and allowlist must contain the same unique paths');
  const owners=[],changes=[],features=new Set(request.features??[]),seen=new Set();
  for(const c of request.changes){
    if(typeof c.path!=='string'||seen.has(c.path.toLowerCase())||!c.reason?.trim())fail('Duplicate or incomplete imported change');seen.add(c.path.toLowerCase());
    if(c.path!=='worker/index.mjs'&&(!c.path.startsWith('site-copy/')||c.path.includes('\\')||c.path.split('/').some(p=>!p||p==='.'||p==='..')||['site-copy/_redirects','site-copy/_headers','site-copy/.assetsignore'].includes(c.path)||c.path.includes('/.')))fail('Only explicitly approved worker/index.mjs and normalized site-copy assets are importable');
    const allowed=allowByPath.get(c.path);if(!allowed||allowed.reason!==c.reason||allowed.before!==c.before||allowed.after!==c.after)fail('Imported change request differs from its approved allowlist: '+c.path);
    const old=baselineFiles.get(c.path),before=old?`${old.bytes}:${old.sha256}`:null;
    if(c.before!==before)fail('Imported change is based on different accepted baseline bytes: '+c.path);
    const current=candidateFiles.get(c.path),after=current?`${current.bytes}:${current.sha256}`:null;
    if(c.after!==after||allowed.after!==after)fail('Imported candidate bytes differ from the authorized change: '+c.path);
    const oldBytes=old?await readFile(join(baseline.package.root,...c.path.split('/'))):Buffer.alloc(0);
    const afterBytes=current?await readFile(join(candidateRoot,...c.path.split('/'))):null;
    const inferred=inferredFeatures(oldBytes.toString(),afterBytes?.toString()??'',c.path);for(const feature of inferred)features.add(feature);
    const redirectChecks=c.path==='worker/index.mjs'&&before!==after?addedWorkerRedirects(oldBytes,afterBytes??Buffer.alloc(0))??undefined:undefined;
    if(c.path==='worker/index.mjs'&&before!==after&&!redirectChecks&&inferred.includes('redirect'))fail('Worker redirect changes could not be restricted to additions in the redirect table');
    const owner=(dependencies.identifyOwner??identifyOwner)(c.path);owners.push(owner);
    changes.push({path:c.path,before,after,reason:c.reason,beforeBytes:oldBytes,afterBytes:afterBytes??Buffer.alloc(0),...(redirectChecks?{redirectChecks}:{})});
  }
  const actualDiffs=[...new Set([...baselineFiles.keys(),...candidateFiles.keys()])].filter(path=>{
    const a=baselineFiles.get(path),b=candidateFiles.get(path);return !a||!b||a.bytes!==b.bytes||a.sha256!==b.sha256;
  }).sort();
  if(JSON.stringify(actualDiffs)!==JSON.stringify([...allowByPath.keys()].sort()))fail('Existing candidate contains differences outside its exact allowlist');
  const unsupported=[...features].filter(f=>!['estimate','chatbot','callback','email','submission','redirect'].includes(f));if(unsupported.length)fail('Unsupported required functionality: '+unsupported.join(', '));
  if(request.features?.includes('redirect')&&changes.some(c=>c.path==='worker/index.mjs'&&c.before!==c.after)&&!changes.some(c=>c.path==='worker/index.mjs'&&c.redirectChecks?.length))fail('A declared Worker redirect must be bound to verified literal redirect entries and handler behavior');
  if(features.has('redirect')){
    const redirectTest=resolve(HERE,'worker-redirect.test.mjs');
    if(!(request.localTests??[]).some(t=>t.path===redirectTest&&t.covers?.includes('redirect')))fail('A hash-bound candidate Worker redirect test is required');
  }
  const limitedImpact=assessLimitedBaselineChangeImpact(baseline,changes,owners);
  if(limitedImpact?.status==='BLOCKED')fail('limited baseline blocks this change: '+limitedImpact.reason);
  const packagePath=candidateRoot,changed=changes.filter(c=>c.before!==c.after),local=await localChecks(packagePath,changed,request.localTests,[...features],dependencies);
  const mkdirRun=async()=>{await mkdir(runDir,{recursive:false});};await mkdirRun();
  const allowlistPath=join(runDir,'approved-changes.json');await writeFile(allowlistPath,allowlistBytes,{flag:'wx'});
  const localPath=join(runDir,'local-verification.json');await save(localPath,local);
  const verificationFiles=[await ref(changesPath),await ref(approvedChangesPath),await ref(allowlistPath),await ref(localPath),...local.tests,await ref((await readAccountBinding()).configPath),await ref(routeOwnershipSnapshotPath),await ref(routeOwnershipModulePath)];
  for(const owner of owners)if(owner.sourcePath&&owner.kind!=='asset'&&owner.kind!=='worker'){const p=resolve(REPO,owner.sourcePath);await ordinary(p);verificationFiles.push(await ref(p));}
  const redirectChecks=changes.flatMap(c=>c.redirectChecks??[]),routes=[...owners.filter(o=>o.route).map(o=>o.route),...(request.routes??[])];
  if(owners.some(o=>o.kind==='asset'))routes.push('/','/local/','/surrey/');
  if(routes.some(r=>typeof r!=='string'||!r.startsWith('/')||r.startsWith('//')||r.includes('..')||r.includes('?')||r.includes('#')))fail('Smoke routes must be explicit same-site paths');
  if(redirectChecks.some(item=>!routes.includes(item.destinationPath)))fail('Every Worker redirect destination must be included in the candidate smoke routes');
  const workflow={schema:'pcm-guarded-workflow/v1',selection:await ref(selectionPath),changes:changes.map(({beforeBytes,afterBytes,...c})=>c),owners,verificationFiles,packagePath,productionVersion:selected.workerVersion,candidateManifestSha256:computedManifestSha256,noChanges:false,...(redirectChecks.length?{redirectChecks}:{}),...(limitedImpact?{limitedBaselineImpact:limitedImpact}:{})};
  await save(join(runDir,'workflow.json'),workflow);
  const riskAssessment=classifyChangeRisk({changes:changed.map(c=>({path:c.path,beforeBytes:c.beforeBytes,afterBytes:c.afterBytes})),owners,features:[...features]});
  const policy=smokePolicy(allowlist.changes,[...features],routes,riskAssessment);
  const release=await createReleasePlan({packagePath,baselinePath:selected.baselinePath,acceptancePath:selected.acceptancePath,allowlistPath,workerVersion:selected.workerVersion,releaseDir:join(runDir,'release'),smokeRequirements:policy,workflow:{selection:workflow.selection,verificationFiles,owners,...(redirectChecks.length?{redirectChecks}:{}),...(limitedImpact?{limitedBaselineImpact:limitedImpact}:{})}},dependencies);
  const rollbackIdentities=await resolveRollbackIdentities(release.plan);
  const summary={status:'AWAITING_UPLOAD_APPROVAL',importedCandidate:true,accountId:release.plan.account.id,requested:changes.map(c=>c.path),actual:release.plan.approvedChanges.map(c=>c.path),unexpectedDifferences:release.plan.unexpectedDifferences,verification:'PASS_WITH_ACCEPTED_LIMITATIONS',riskClassification:policy.classification,knownLimitations:release.plan.acceptedLimitations,rollback:rollbackIdentities.baselineRollbackVersion,immediateRollback:rollbackIdentities.immediateRollbackAfterPromotion,historicalFallback:rollbackIdentities.historicalFallbackVersion,productionVersion:release.plan.productionVersion,owners,approvalScope:'UPLOAD only: exact candidate manifest '+release.plan.candidateManifestSha256+'; no production traffic',candidateManifestSha256:computedManifestSha256,releasePlanSha256:release.plan.releasePlanSha256,requiredSmokeTests:policy};
  summary.summaryText=summaryText({...summary,requested:summary.requested,actual:summary.actual,unexpected:summary.unexpectedDifferences??[]});await save(join(runDir,'summary.json'),summary);await writeFile(join(runDir,'summary.txt'),summary.summaryText,{flag:'wx'});return summary;
}
export async function verifyWorkflow({runDir},dependencies={}) {
  const {workflow}=await context(runDir);
  const report=await runUnifiedPreflight({baselineMode:'owner-attested',selectionPath:workflow.selection.path,packagePath:workflow.packagePath,workerName:'newpurely',allowlistPath:join(runDir,'approved-changes.json'),reportPath:join(runDir,'verify-'+randomUUID()+'.json')},dependencies.preflightDependencies??{});
  validatePreflightReport(report,workflow.productionVersion);return report;
}
export async function uploadWorkflow({runDir,authorizationPath,expectedCandidateId},dependencies={}) {
  const early=await load(join(runDir,'workflow.json'));if(early.schema!=='pcm-guarded-workflow/v1')fail('Unknown workflow record');if(early.noChanges)fail('No-change workflow cannot upload');
  const {workflow}=await context(runDir);
  const releaseDir=join(runDir,'release');
  const existing=await readGuardedUploadedState(releaseDir).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(existing){if(existing.state.candidateManifestSha256!==workflow.candidateManifestSha256)fail('Existing upload belongs to another candidate');return {...existing.state,resumedWithoutUpload:true};}
  return uploadRelease({releaseDir,authorizationPath,expectedCandidateId},dependencies);
}
export async function recoverWorkflow({runDir,authorizationPath,expectedVersionId},dependencies={}) {
  const early=await load(join(runDir,'workflow.json'));if(early.schema!=='pcm-guarded-workflow/v1')fail('Unknown workflow record');if(early.noChanges)fail('No-change workflow has no upload to recover');
  const {workflow}=await context(runDir);
  return recoverUploadedRelease({releaseDir:join(runDir,'release'),authorizationPath,expectedVersionId},dependencies);
}
export async function revalidateWorkflow({runDir,expectedVersionId},dependencies={}) {
  const early=await load(join(runDir,'workflow.json'));if(early.schema!=='pcm-guarded-workflow/v1')fail('Unknown workflow record');if(early.noChanges)fail('No-change workflow has no uploaded version to revalidate');
  await context(runDir);
  return revalidateUploadedRelease({releaseDir:join(runDir,'release'),expectedVersionId},dependencies);
}
export async function reconcileApprovedTestWorkflow({runDir}) { return reconcileApprovedRedirectTest({runDir}); }
export async function previewWorkflow({runDir,evidencePath,expectedHomepageTitle,expectedCandidateId}) {
  const {workflow,sourceRootBindingSha256}=await context(runDir),releaseDir=join(runDir,'release'),plan=await load(join(releaseDir,'release-plan.json'));
  const current=await readGuardedUploadedState(releaseDir),policy=await effectiveSmokePolicy(workflow,plan),result=await recordPreviewSmoke({releaseDir,evidencePath,expectedCandidateId,baseStatePath:current.baseStatePath,baseStateSha256:current.baseStateSha256,policyOverride:policy,sourceOwners:workflow.owners,expectedHomepageTitle,sourceRootBindingSha256});
  const state=await load(result.releaseStatePath),releaseStateSha256=(await ref(result.releaseStatePath)).sha256;
  return {...result,releaseStateSha256,summaryText:[`Risk classification: ${result.classification}`,`Candidate version: ${state.versionId}`,`Candidate manifest SHA-256: ${result.candidateManifestSha256}`,`Protected preview: ${result.origin}`,`Preview checks: PASS (${result.checks.join(', ')})`,`Preview evidence SHA-256: ${result.sha256}`,`Release state SHA-256: ${releaseStateSha256}`,`Current production and immediate rollback: ${state.productionVersionBeforeUpload}`,`Exact-version compatibility flags: ${state.compatibilityFlagsStatus}`,'Approval scope: separate PROMOTE approval for this candidate at 100% traffic. No promotion has run.',...(state.compatibilityFlagsStatus==='INCOMPLETE'?['Approval must separately acknowledge uploaded-version-compatibility-flags-unavailable for this exact candidate version.']:[])].join('\n')};
}
async function writeAtomicNew(path, bytes) {
  const temporary=`${path}.${randomUUID()}.tmp`;let handle;
  try{handle=await open(temporary,'wx');await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;await rename(temporary,path);}
  catch(error){if(handle)await handle.close().catch(()=>{});await unlink(temporary).catch(()=>{});throw error;}
}

// Recover metadata verification only. This operation never deploys or uploads.
async function recoverPostPromotionWorkflowUnprotected({runDir},dependencies={}) {
  const {workflow}=await context(runDir),releaseDir=join(runDir,'release');
  const selected=await readPostPromotionState(releaseDir);
  if(selected.recovered)return {status:'POST_PROMOTION_VERIFIED',statePath:selected.path,stateSha256:sha(selected.stateBytes),recoveryRecordPath:selected.record.freshVerification.path,recoveryRecordSha256:selected.state.postPromotionRecoveryRecordSha256,recoveredWithoutCloudflareRead:true,uploadPerformed:false,promotionPerformed:false};
  const statePath=join(releaseDir,'release-state-post-promotion.json'),recoveredPath=join(releaseDir,'release-state-post-promotion-recovered.json');
  const lockPath=join(releaseDir,'post-promotion-recovery.lock');let locked=false;
  try{
    const lock=await open(lockPath,'wx');locked=true;await lock.writeFile(json({schema:'pcm-post-promotion-recovery-lock/v1',versionId:selected.state.versionId,pid:process.pid,startedAtUtc:new Date().toISOString()}));await lock.sync();await lock.close();
    const already=await readPostPromotionState(releaseDir);if(already.recovered)return {status:'POST_PROMOTION_VERIFIED',statePath:already.path,stateSha256:sha(already.stateBytes),recoveryRecordPath:already.record.freshVerification.path,recoveryRecordSha256:already.state.postPromotionRecoveryRecordSha256,recoveredWithoutCloudflareRead:true,uploadPerformed:false,promotionPerformed:false};
    const {state}=already,plan=await load(join(releaseDir,'release-plan.json'));
    const {releasePlanSha256,...unsignedPlan}=plan;
    if(state.stage!=='PROMOTED_VERIFICATION_INCOMPLETE'||state.postPromotionTrafficVerified!==false||state.worker!=='newpurely'
      ||state.versionId!==state.productionVersionAfterPromotion||state.productionVersionBeforeUpload!==plan.productionVersion
      ||state.productionDeploymentIdAfterPromotion==null||state.candidateManifestSha256!==plan.candidateManifestSha256
      ||state.releasePlanSha256!==releasePlanSha256||sha(json(unsignedPlan))!==releasePlanSha256
      ||plan.worker!=='newpurely'||plan.rollbackVersion===state.versionId)fail('retained failed promotion state does not match the exact guarded Toronto release plan');
    if(await lstat(recoveredPath).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))fail('recovered promotion state already exists but could not be selected; inspect records before retrying');
    const candidate=await scanCandidate(plan.candidatePackage),manifestBytes=await readFile(join(releaseDir,'candidate-manifest.json'));
    if(sha(manifestBytes)!==plan.candidateManifestSha256||sha(json({schema:'pcm-release-candidate-manifest/v1',files:candidate.files}))!==plan.candidateManifestSha256)fail('candidate package or manifest changed after promotion');
    const [allowlistBytes,baseline,uploaded,uploadAuthBytes,promotionAuthBytes,uploadOutputBytes,promotionOutputBytes,historicalBytes]=await Promise.all([
      readFile(join(runDir,'approved-changes.json')),load(plan.baselinePath),readGuardedUploadedState(releaseDir),
      readFile(join(releaseDir,'upload-authorization.json')),readFile(join(releaseDir,'promotion-authorization.json')),
      readFile(join(releaseDir,'wrangler-upload-output.json')),readFile(join(releaseDir,'wrangler-promotion-output.json')),
      readFile(join(releaseDir,'post-promotion-verification.json')),
    ]);
    if(sha(allowlistBytes)!==plan.allowlistSha256||uploaded.state.versionId!==state.versionId
      ||uploaded.state.candidateManifestSha256!==plan.candidateManifestSha256||uploaded.state.releasePlanSha256!==releasePlanSha256)fail('retained candidate allowlist or guarded uploaded state does not match the promoted release');
    const uploadAuth=JSON.parse(uploadAuthBytes.toString('utf8')),promotionAuth=JSON.parse(promotionAuthBytes.toString('utf8'));
    const approvalMs=Date.parse(promotionAuth.approved_at);
    if(sha(uploadAuthBytes)!==state.uploadAuthorizationSha256||sha(promotionAuthBytes)!==state.promotionAuthorizationSha256
      ||!Number.isFinite(approvalMs)||!Number.isFinite(Date.parse(promotionAuth.expires_at))||Date.parse(promotionAuth.expires_at)<=approvalMs)fail('original upload or promotion authorization is missing, changed, or malformed');
    const previewBytes=await readFile(join(releaseDir,'release-state-preview.json'));
    const expectedAuth={accountId:plan.account?.id,candidatePackage:plan.candidatePackage,candidateManifestSha256:plan.candidateManifestSha256,
      releasePlanSha256,baselineSha256:plan.baselineSha256,allowlistSha256:plan.allowlistSha256,productionVersion:plan.productionVersion,
      rollbackVersion:plan.productionVersion,expectedActiveVersion:plan.productionVersion,targetVersion:state.versionId,
      releaseStateSha256:sha(previewBytes),acceptedLimitations:[...new Set([...(plan.acceptedLimitations??[]),...(state.compatibilityFlagsStatus==='INCOMPLETE'?[`uploaded-version-compatibility-flags-unavailable:${state.versionId}`]:[])])],
      compatibilityFlagsAcknowledgedForVersion:state.compatibilityFlagsStatus==='INCOMPLETE'?state.versionId:null};
    validateApprovalRecord(promotionAuth,'PROMOTE',expectedAuth,approvalMs+1);
    if(uploadAuth.schema!=='pcm-worker-deployment-authorization/v2'||uploadAuth.phase!=='UPLOAD'||uploadAuth.status!=='APPROVED'
      ||uploadAuth.worker!=='newpurely'||uploadAuth.candidate_manifest_sha256!==plan.candidateManifestSha256
      ||uploadAuth.release_plan_sha256!==releasePlanSha256||uploadAuth.production_version!==plan.productionVersion
      ||uploadAuth.release_state_sha256!==null)fail('original owner upload approval no longer binds the retained candidate and release plan');
    const uploadOutput=JSON.parse(uploadOutputBytes.toString('utf8')),promotionOutput=JSON.parse(promotionOutputBytes.toString('utf8'));
    if(uploadOutput.exitCode!==0||!uploadOutput.stdout?.includes(`Worker Version ID: ${state.versionId}`)
      ||promotionOutput.exitCode!==0||!promotionOutput.stdout?.includes(`Deployed newpurely version ${state.versionId} at 100%`))fail('retained successful upload or promotion output does not identify this release');
    const historical=JSON.parse(historicalBytes.toString('utf8'));
    if(historical.schema!=='pcm-cloudflare-production-verification/v1'||historical.expected_version_id!==state.versionId
      ||historical.observed_version_id!==state.versionId||!historical.checks?.some(c=>c.name==='active version and traffic'))fail('original failed post-promotion verification evidence is missing or unrelated');
    const uploadedVerificationPath=resolve(state.uploadedVersionVerificationPath??join(releaseDir,'uploaded-version-verification.json'));
    if(!inside(uploadedVerificationPath,releaseDir))fail('retained uploaded-version verification path escapes the release directory');
    const uploadedVerificationBytes=await readFile(uploadedVerificationPath),uploadedVerification=JSON.parse(uploadedVerificationBytes.toString('utf8'));
    const uploadedResult=uploadedVerification.evidence??uploadedVerification;
    const historicalFlagsIncomplete=uploadedVerification.status==='INCOMPLETE'
      &&uploadedResult.status==='INCOMPLETE'&&uploadedResult.compatibilityFlagsStatus==='INCOMPLETE';
    const uploadedScriptEtag=uploadedResult.scriptEtag;
    if((uploadedVerification.status!=='PASS'&&!historicalFlagsIncomplete)||uploadedResult.versionId!==state.versionId
      ||uploadedVerification.candidateManifestSha256&&uploadedVerification.candidateManifestSha256!==plan.candidateManifestSha256
      ||uploadedVerification.releasePlanSha256&&uploadedVerification.releasePlanSha256!==releasePlanSha256
      ||state.uploadedVersionVerificationSha256&&sha(uploadedVerificationBytes)!==state.uploadedVersionVerificationSha256
      ||!uploadedScriptEtag)fail('retained uploaded-version verification cannot establish package-to-version linkage');
    const verifierPath=join(releaseDir,`post-promotion-recovery-verification-${randomUUID()}.json`);
    const verify=dependencies.verifyProduction??productionVerifyActive;
    const verified=await verify({versionId:state.versionId,worker:'newpurely',evidencePath:verifierPath,
      expectedSettings:baseline.expected_settings,rollbackVersion:state.productionVersionBeforeUpload,accountId:plan.account?.id});
    let evidence=verified?.evidence;
    if(!evidence)evidence=await load(verifierPath);
    else if(!await lstat(verifierPath).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))await save(verifierPath,evidence);
    const now=dependencies.now?.()??Date.now();
    const identity=validatePostPromotionRecoveryEvidence(evidence,{versionId:state.versionId,deploymentId:state.productionDeploymentIdAfterPromotion,
      accountId:plan.account?.id,rollbackVersion:state.productionVersionBeforeUpload,requireFresh:true,now});
    if(verified?.exitCode!==0||!compatibilityFlagsMatchEvidence(evidence,baseline.expected_settings.compatibility_flags))fail('fresh Cloudflare post-promotion verification did not PASS the exact expected configuration');
    const versionRow=evidence.api_evidence.find(row=>row.endpoint?.endsWith(`/versions/${state.versionId}`));
    if(versionRow.result?.script_etag?.value!==uploadedScriptEtag
      ||versionRow.result?.redirects_sha256?.value!==baseline.expected_settings.redirects_sha256
      ||Object.entries(baseline.expected_settings.assets_config??{}).some(([key,value])=>versionRow.result?.asset_settings?.[key]?.value!==value))fail('fresh production readback does not match the uploaded package version configuration');
    const evidenceBytes=await readFile(verifierPath),recordPath=join(releaseDir,`post-promotion-recovery-${randomUUID()}.json`);
    const record={schema:'pcm-post-promotion-recovery/v1',status:'PASS',evidenceClass:'FRESH_INDEPENDENT_CLOUDFLARE_VERIFICATION',worker:'newpurely',accountId:plan.account?.id,
      versionId:state.versionId,deploymentId:identity.deploymentId,trafficPercentage:100,rollbackVersion:state.productionVersionBeforeUpload,
      historicalFallbackVersion:(await resolveRollbackIdentities(plan)).historicalFallbackVersion,candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256,
      expectedSettingsSha256:sha(json(baseline.expected_settings)),freshVerification:{path:verifierPath,sha256:sha(evidenceBytes),verifiedAtUtc:identity.verifiedAtUtc},
      originalFailedState:{path:statePath,sha256:sha(already.stateBytes)},historicalFailedVerification:{path:join(releaseDir,'post-promotion-verification.json'),sha256:sha(historicalBytes)},
      originalPromotionAuthorizationSha256:state.promotionAuthorizationSha256,originalUploadAuthorizationSha256:state.uploadAuthorizationSha256,
      createdAtUtc:new Date(now).toISOString(),uploadPerformed:false,promotionPerformed:false,rollbackPerformed:false};
    const recordBytes=json(record);await writeFile(recordPath,recordBytes,{flag:'wx'});
    const recoveredState={...state,stage:'PROMOTED_VERIFIED',productionVersionAfterPromotion:record.versionId,
      productionDeploymentIdAfterPromotion:record.deploymentId,postPromotionTrafficVerified:true,postPromotionRecoveryRecordPath:recordPath,
      postPromotionRecoveryRecordSha256:sha(recordBytes),postPromotionRecoveryVerificationPath:verifierPath,
      postPromotionRecoveryVerificationSha256:sha(evidenceBytes),postPromotionRecoveryAtUtc:record.createdAtUtc};
    await markOperationEffect();
    await writeAtomicNew(recoveredPath,json(recoveredState));
    const committed=await readFile(recoveredPath);if(!committed.equals(json(recoveredState)))fail('atomic post-promotion recovery state read-back did not match committed bytes');
    const checked=await readPostPromotionState(releaseDir);if(!checked.recovered||checked.state.versionId!==state.versionId)fail('recovered promotion state failed its guarded read-back validation');
    return {status:'POST_PROMOTION_VERIFIED',statePath:recoveredPath,stateSha256:sha(committed),recoveryRecordPath:recordPath,
      recoveryRecordSha256:sha(recordBytes),verificationPath:verifierPath,verificationSha256:sha(evidenceBytes),checks:identity.checks,
      deploymentId:record.deploymentId,trafficPercentage:100,rollbackVersion:record.rollbackVersion,uploadPerformed:false,promotionPerformed:false,rollbackPerformed:false};
  }finally{if(locked)await unlink(lockPath).catch(()=>{});}
}
export async function promoteWorkflow({runDir,authorizationPath,expectedCandidateId},dependencies={}) {
  await context(runDir);const releaseDir=join(runDir,'release');
  const existing=await readPostPromotionState(releaseDir).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  if(existing)return {...existing.state,status:existing.state.postPromotionTrafficVerified?'PROMOTED_AWAITING_PRODUCTION_SMOKE':'PRODUCTION_VERIFICATION_FAILED',behavioralVerification:existing.state.postPromotionTrafficVerified?'AWAITING_PRODUCTION_SMOKE':'BLOCKED_METADATA_VERIFICATION_FAILED',resumedWithoutPromotion:true};
  const result=await promoteRelease({releaseDir,authorizationPath,expectedCandidateId},dependencies);
  return {...result,status:result.postPromotionTrafficVerified?'PROMOTED_AWAITING_PRODUCTION_SMOKE':'PRODUCTION_VERIFICATION_FAILED',behavioralVerification:result.postPromotionTrafficVerified?'AWAITING_PRODUCTION_SMOKE':'BLOCKED_METADATA_VERIFICATION_FAILED',next:'Stop on failed metadata; otherwise confirm with candidate-bound production smoke evidence. No automatic rollback.'};
}
async function archiveExpiredPromotionAuthorizationUnprotected({runDir,expectedSha256},dependencies={}){
  if(!isAbsolute(runDir??''))fail('run directory must be an explicit absolute path');
  if(!/^[a-f0-9]{64}$/.test(expectedSha256??''))fail('expected expired promotion authorization SHA-256 is required');
  const {workflow}=await context(runDir);if(workflow.noChanges)fail('No-change workflow has no promotion authorization');
  const releaseDir=join(runDir,'release'),lockPath=join(releaseDir,'promotion-authorization-archive.lock');let locked=false;
  try{
    const lock=await open(lockPath,'wx');locked=true;await lock.writeFile(json({schema:'pcm-expired-promotion-authorization-archive-lock/v1',startedAtUtc:new Date().toISOString()}));await lock.sync();await lock.close();
    const selected=await readGuardedUploadedState(releaseDir),state=selected.state,plan=await load(join(releaseDir,'release-plan.json'));
    if(state.schema!=='pcm-guarded-release-state/v1'||state.stage!=='UPLOADED_VERIFIED_NOT_PROMOTED'||state.candidateManifestSha256!==plan.candidateManifestSha256||state.productionVersionBeforeUpload!==plan.productionVersion||state.promotionApprovalRequired!==true||state.deploymentAuthorization!=='NOT GRANTED')fail('release is not an unchanged uploaded candidate awaiting promotion');
    const successArtifacts=[join(releaseDir,'wrangler-promotion-output.json'),join(releaseDir,'release-state-post-promotion.json'),join(releaseDir,'release-state-post-promotion-recovered.json'),join(runDir,'production-confirmed.json'),join(runDir,'release-closeout.json')];
    for(const path of successArtifacts)if(await lstat(path).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))fail('a promotion, production confirmation, or closeout artifact exists; expired authorization cannot be archived');
    for(const name of await readdir(releaseDir))if(/^release-state.*\.json$/i.test(name)){
      const retained=await load(join(releaseDir,name));if(retained.promotionAuthorizationSha256||String(retained.stage??'').startsWith('PROMOTED'))fail('a retained release state records promotion; expired authorization cannot be archived');
    }
    const baseline=await load(plan.baselinePath),fresh=await (dependencies.verifyArchivePreflight??(options=>verifyWorkflow(options,dependencies)))({runDir}),evidencePath=fresh.workerVerificationEvidencePath,evidence=await load(evidencePath);

    validateAccountEvidence(evidence,plan.account.id,plan.productionVersion);
    const expectedChecks=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
    if(fresh.production?.result!=='PASS'||fresh.production.observedVersion!==plan.productionVersion||fresh.production.allocations?.length!==1||fresh.production.allocations[0].versionId!==plan.productionVersion||fresh.production.allocations[0].percentage!==100||evidence.result!=='PASS'||evidence.worker!=='newpurely'||evidence.observed_version_id!==plan.productionVersion||evidence.observed_production_allocations?.length!==1||evidence.observed_production_allocations[0].version_id?.value!==plan.productionVersion||evidence.observed_production_allocations[0].percentage?.value!==100||evidence.checks?.length!==expectedChecks.length||expectedChecks.some(name=>evidence.checks.filter(item=>item.name===name&&item.status==='PASS').length!==1)||evidence.checks.some(item=>item.status!=='PASS')||!compatibilityFlagsMatchEvidence(evidence,baseline.expected_settings.compatibility_flags))fail('fresh production verification did not pass all eight metadata checks for the reviewed baseline at 100%');
    const deployment=evidence.api_evidence?.find(item=>/\/deployments(?:\?|$)/.test(item.endpoint??''))?.result?.deployments?.value?.[0],immediateRollback=state.productionVersionBeforeUpload,rollbackEvidence=evidence.api_evidence?.find(item=>item.endpoint?.endsWith(`/versions/${immediateRollback}`));
    if(typeof deployment?.id?.value!=='string'||(baseline.worker?.production_deployment_id&&deployment.id.value!==baseline.worker.production_deployment_id)||!rollbackEvidence||rollbackEvidence.http_status!==200||rollbackEvidence.success!==true||rollbackEvidence.result?.id?.value!==immediateRollback)fail('fresh production deployment identity or immediate rollback version does not match the accepted baseline');
    const authPath=join(releaseDir,'promotion-authorization.json'),archiveRoot=join(releaseDir,'historical-authorizations');
    await mkdir(archiveRoot,{recursive:true});const archiveStat=await lstat(archiveRoot);if(!archiveStat.isDirectory()||archiveStat.isSymbolicLink()||archiveStat.isReparsePoint?.())fail('historical authorization archive must be an ordinary directory');
    const matches=[];for(const entry of await readdir(archiveRoot,{withFileTypes:true}))if(entry.isFile()&&entry.name.endsWith('.record.json')){
      const recordPath=join(archiveRoot,entry.name);let record;try{record=await load(recordPath);}catch{continue;}
      if(record.schema==='pcm-expired-promotion-authorization-archive/v1'&&record.originalPath===authPath&&record.status==='ARCHIVED'){
        if(record.recordPath!==recordPath||!inside(record.historicalPath,archiveRoot)||!/^[a-f0-9]{64}$/.test(record.originalSha256??''))fail('historical promotion authorization record contains an invalid path or hash');
        matches.push({recordPath,record});
      }
    }
    const originalExists=await lstat(authPath).then(s=>{if(!s.isFile()||s.isSymbolicLink()||s.isReparsePoint?.())fail('promotion authorization must be an ordinary file');return true;},error=>{if(error.code==='ENOENT')return false;throw error;});
    let record,recordPath,archivePath;
    if(originalExists){
      const originalBytes=await readFile(authPath),originalHash=sha(originalBytes);if(originalHash!==expectedSha256)fail('canonical promotion authorization hash differs from the explicitly reviewed expired record');const existing=matches.find(item=>item.record.originalSha256===originalHash);
      if(existing){record=existing.record;recordPath=existing.recordPath;archivePath=record.historicalPath;const archived=await readFile(archivePath);if(sha(archived)!==originalHash)fail('previously archived authorization bytes do not match');}
      else{
        const auth=JSON.parse(originalBytes.toString('utf8')),expiresAt=Date.parse(auth.expires_at),now=dependencies.now?.()??Date.now();
        if(!Number.isFinite(expiresAt)||expiresAt>now)fail('promotion authorization is not expired');
        const incompleteFlags=state.compatibilityFlagsStatus==='INCOMPLETE';
        const expected={accountId:plan.account.id,candidatePackage:plan.candidatePackage,candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256:plan.releasePlanSha256,baselineSha256:plan.baselineSha256,allowlistSha256:plan.allowlistSha256,productionVersion:plan.productionVersion,rollbackVersion:immediateRollback,expectedActiveVersion:plan.productionVersion,targetVersion:state.versionId,releaseStateSha256:selected.stateSha256,acceptedLimitations:[...new Set([...(plan.acceptedLimitations??[]),...(incompleteFlags?[`uploaded-version-compatibility-flags-unavailable:${state.versionId}`]:[])])],compatibilityFlagsAcknowledgedForVersion:incompleteFlags?state.versionId:null};
        validateApprovalRecord(auth,'PROMOTE',expected,expiresAt-1);
        const suffix=`${new Date(now).toISOString().replace(/[:.]/g,'-')}-${randomUUID()}`;archivePath=join(archiveRoot,`promotion-authorization-${suffix}.json`);recordPath=join(archiveRoot,`promotion-authorization-${suffix}.record.json`);
        await markOperationEffect();
        await writeFile(archivePath,originalBytes,{flag:'wx'});const archived=await readFile(archivePath);if(!archived.equals(originalBytes)||sha(archived)!==originalHash)fail('historical authorization archive read-back verification failed');
        record={schema:'pcm-expired-promotion-authorization-archive/v1',status:'ARCHIVED',originalPath:authPath,historicalPath:archivePath,recordPath,originalSha256:originalHash,reason:'Expired promotion authorization blocked retry because the guarded canonical authorization slot is exclusive; preserved before enabling a new interactive approval.',expiredAtUtc:new Date(expiresAt).toISOString(),archivedAtUtc:new Date(now).toISOString(),promotionOccurred:false,production:{worker:'newpurely',versionId:evidence.observed_version_id,trafficPercentage:100,deploymentId:deployment.id.value,verifiedAtUtc:evidence.verified_at_utc,evidencePath,evidenceSha256:sha(await readFile(evidencePath))}};
        await writeFile(recordPath,json(record),{flag:'wx'});const recordBytes=await readFile(recordPath);if(!recordBytes.equals(json(record)))fail('authorization archive record read-back verification failed');
      }
      if(sha(await readFile(authPath))!==record.originalSha256)fail('canonical promotion authorization changed during archival');
      await markOperationEffect();
      await unlink(authPath);if(await lstat(authPath).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))fail('expired promotion authorization canonical slot remains occupied');
    }else{
      const existing=matches.find(item=>item.record.originalSha256===expectedSha256);if(!existing)fail('expired promotion authorization and matching historical archive are both missing');
      record=existing.record;recordPath=existing.recordPath;archivePath=record.historicalPath;if(sha(await readFile(archivePath))!==record.originalSha256)fail('historical authorization archive verification failed');
    }
    return {status:'EXPIRED_AUTHORIZATION_ARCHIVED',originalPath:authPath,historicalPath:archivePath,archiveRecordPath:recordPath,authorizationSha256:record.originalSha256,reason:record.reason,productionVersion:record.production.versionId,deploymentId:record.production.deploymentId,trafficPercentage:record.production.trafficPercentage};
  }finally{if(locked)await unlink(lockPath).catch(()=>{});}
}
async function ownerAuthorizedFile(runDir, phase, promptOwner = async ({scope, confirmation}) => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) fail('Owner authorization requires a visible foreground terminal with connected stdin/stdout. Launch upload-approved or promote-approved directly from the Codex-attached PowerShell terminal; detached exec sessions cannot receive approval typed into another terminal.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\nDecision requested: '+scope.action);
    console.log('Candidate: '+scope.candidateId);
    console.log('Changes: '+scope.changes.map(c=>c.path+' — '+c.reason).join('; '));
    console.log('Pages/routes: '+scope.routes.join(', '));
    console.log('Risk: '+scope.risk+'; verification: '+scope.verification);
    console.log('Expected impact: '+scope.customerImpact);
    console.log('Production: '+scope.productionVersion+'; proposed: '+(scope.candidateVersion??'inactive version only'));
    console.log('Rollback: '+scope.rollbackVersion+'; limitations: '+(scope.limitations.join(', ')||'none'));
    console.log('Manifest: '+scope.candidateManifestSha256+'; baseline: '+scope.baselineSha256+'; plan: '+scope.releasePlanSha256);
    console.log('Evidence: '+scope.evidenceSha256);
    if(scope.baselineRollbackVersion)console.log('Baseline rollback: '+scope.baselineRollbackVersion);
    if(scope.historicalFallbackVersion)console.log('Historical fallback: '+scope.historicalFallbackVersion);
    const phrase = await rl.question(`Type exactly: ${confirmation}\n> `);
    const approver = await rl.question('Business owner name for the audit record: ');
    return { confirmation: phrase, approver };
  } finally { rl.close(); }
}) {
  const {workflow}=await context(runDir), releaseDir=join(runDir,'release'), plan=await load(join(releaseDir,'release-plan.json'));
  const state=phase==='PROMOTE'?(await readGuardedUploadedState(releaseDir)).state:null;
  const assets=plan.approvedChanges.map(c=>c.path);
  if (!assets.length || assets.some(p=>p!=='worker/index.mjs'&&!p.startsWith('site-copy/'))) fail('Interactive authorization supports only explicitly allowlisted worker/index.mjs and site-copy paths');
  const limitations=phase==='UPLOAD'?plan.acceptedLimitations:[...new Set([...(plan.acceptedLimitations??[]),...(state?.compatibilityFlagsStatus==='INCOMPLETE'?[`uploaded-version-compatibility-flags-unavailable:${state.versionId}`]:[])])];
  const rollbackIdentities=await resolveRollbackIdentities(plan);
  const scope={assets,candidateManifestSha256:plan.candidateManifestSha256,productionVersion:plan.productionVersion,baselineRollbackVersion:rollbackIdentities.baselineRollbackVersion,rollbackVersion:phase==='PROMOTE'?state.productionVersionBeforeUpload:rollbackIdentities.immediateRollbackAfterPromotion,historicalFallbackVersion:rollbackIdentities.historicalFallbackVersion,candidateVersion:phase==='PROMOTE'?state.versionId:null,trafficPercentage:phase==='PROMOTE'?100:undefined,action:phase==='UPLOAD'?'Upload this reviewed candidate to an inactive Worker version. Production traffic will not change.':'Promote the reviewed candidate to 100% production traffic.',limitations};
  const previewRef=phase==='PROMOTE'?await ref(join(releaseDir,'release-state-preview.json')):null;
  Object.assign(scope,{candidateId:workflow.candidateLifecycle?.candidateId??('manifest:'+plan.candidateManifestSha256),
    changes:workflow.changes.filter(c=>assets.includes(c.path)).map(c=>({path:c.path,reason:c.reason??'Reviewed change'})),
    routes:[...new Set(assets.map(p=>p.startsWith('site-copy/')?('/'+p.slice(10)).replace(/index[.]html$/,''):p))],
    risk:plan.smokeRequirements?.classification??'UNCLASSIFIED',
    verification:phase==='PROMOTE'?'protected preview and promotion prerequisites validated':'preparation verification passed',
    customerImpact:phase==='UPLOAD'?'No production traffic changes. Reviewed changes may reach customers after separate promotion.':'Reviewed changes will reach 100% of production traffic.',
    baselineSha256:plan.baselineSha256,releasePlanSha256:plan.releasePlanSha256,
    evidenceSha256:previewRef?.sha256??plan.initialPreflightReportSha256,limitations});
  const limitationPhrase=limitations.length?` ACK LIMITATIONS ${limitations.join(',')}`:'';
  const confirmation=phase==='UPLOAD'?`APPROVE UPLOAD ${plan.candidateManifestSha256}${limitationPhrase}`:`APPROVE PROMOTE ${state?.versionId??'MISSING_VERSION'} 100% ${plan.candidateManifestSha256}${limitationPhrase}`;
  const response=await promptOwner({scope,confirmation});
  if(response?.confirmation!==confirmation)fail('Owner did not enter the exact scope-bound authorization phrase');
  const approver=response.approver;
  if(typeof approver!=='string'||approver.trim().length<3||approver!==approver.trim())fail('A valid business-owner name is required to retain authorization evidence');
  const record=await createInteractiveApprovalRecord({releaseDir,phase,approver});
  const authorizationPath=join(releaseDir,`owner-authorization-${phase.toLowerCase()}-${randomUUID()}.json`);
  await save(authorizationPath,record);
  return {authorizationPath,scope,record};
}
export async function uploadWithOwnerConfirmation({runDir,expectedCandidateId},dependencies={}) {
  await verifyWorkflow({runDir},dependencies);
  const {authorizationPath,scope,record}=await ownerAuthorizedFile(runDir,'UPLOAD',dependencies.promptOwner);
  return {...await uploadWorkflow({runDir,authorizationPath,expectedCandidateId},dependencies),ownerAuthorization:{phase:'UPLOAD',approver:record.approver,approvedAt:record.approved_at,scope}};
}
export async function promoteWithOwnerConfirmation({runDir,expectedCandidateId},dependencies={}) {
  const readiness=await validatePromotionReadiness({releaseDir:join(runDir,'release')},dependencies);
  const {authorizationPath,scope,record}=await ownerAuthorizedFile(runDir,'PROMOTE',dependencies.promptOwner);
  return {...await promoteWorkflow({runDir,authorizationPath,expectedCandidateId},dependencies),promotionReadiness:readiness,ownerAuthorization:{phase:'PROMOTE',approver:record.approver,approvedAt:record.approved_at,scope}};
}
async function inspectToolingSuccessorProposal(runDir) {
  if (!isAbsolute(runDir ?? '')) fail('Tooling successor binding requires an absolute run directory');
  const releaseDir = join(resolve(runDir), 'release');
  const workflowBytes = await readFile(join(resolve(runDir), 'workflow.json'));
  const workflow = JSON.parse(workflowBytes.toString('utf8'));
  const plan = await load(join(releaseDir, 'release-plan.json'));
  const { releasePlanSha256, ...unsigned } = plan;
  if (sha(json(unsigned)) !== releasePlanSha256) fail('Release plan integrity validation failed before tooling successor authorization');
  const boundWorkflow = { selection:workflow.selection, verificationFiles:workflow.verificationFiles, owners:workflow.owners,
    ...(workflow.redirectChecks?.length?{redirectChecks:workflow.redirectChecks}:{}),
    ...(workflow.limitedBaselineImpact?{limitedBaselineImpact:workflow.limitedBaselineImpact}:{}),
    ...(workflow.releaseType===HERO_IMAGE_REPAIR_RELEASE_TYPE?{releaseType:workflow.releaseType,heroImageReferenceRepair:workflow.heroImageReferenceRepair}:{}) };
  if(workflow.candidateLifecycle)boundWorkflow.candidateLifecycle=workflow.candidateLifecycle;
  if (JSON.stringify(plan.workflow) !== JSON.stringify(boundWorkflow)) fail('Workflow metadata does not match its immutable release plan');
  const original = await load(sourceRootBindingPath(releaseDir));
  const workflowSha256 = sha(workflowBytes);
  const originalCheck = await validateIndependentSourceRootBinding({ record:original, workflow, planSha256:releasePlanSha256, workflowSha256, runDir, toolingRoot:original.toolingRoot?.path });
  const originalBytes = await readFile(sourceRootBindingPath(releaseDir));
  if (originalCheck.recordSha256 !== sha(originalBytes)) fail('Original source-root binding record hash is invalid');
  const prepared = await prepareToolingRootSuccessor({ original, releaseDir, toolingRoot:REPO });
  if (!prepared.diff) fail('Current tooling root is already bound; no successor record is needed');
  const prior = prepared.successor?.successorToolingRoot ?? original.toolingRoot;
  const challengeData = toolingSuccessorChallenge({ planSha256:releasePlanSha256, workflowSha256,
    previousBindingSha256:prepared.previousBindingSha256, sequence:prepared.sequence, sourceRoot:original.sourceRoot,
    previousCommit:prior.commit, successor:prepared.current, diff:prepared.diff });
  return { releaseDir, releasePlanSha256, workflowSha256, prepared, ...challengeData };
}
export async function toolingRootSuccessorChallengeWorkflow({ runDir }) {
  const { releasePlanSha256, workflowSha256, prepared, proposalSha256, challenge } = await inspectToolingSuccessorProposal(runDir);
  return { status:'AWAITING_OWNER_AUTHORIZATION', releasePlanSha256, workflowSha256, sequence:prepared.sequence,
    previousToolingRoot:prepared.successor?.successorToolingRoot ?? prepared.original.toolingRoot,
    successorToolingRoot:prepared.current, sourceFileCount:prepared.original.sourceFiles.length,
    diff:prepared.diff, proposalSha256, challenge };
}
async function bindToolingRootSuccessorUnprotected({ runDir, approvalText, approver }) {
  if (typeof approvalText !== 'string' || typeof approver !== 'string' || approver.trim().length < 3 || approver !== approver.trim()) fail('Tooling successor binding requires the exact owner challenge and owner name');
  const { releaseDir, releasePlanSha256, workflowSha256, prepared, proposalSha256, challenge } = await inspectToolingSuccessorProposal(runDir);
  if (approvalText !== challenge) fail(`Tooling successor authorization requires the exact owner challenge: ${challenge}`);
  const approvedAtUtc = new Date().toISOString();
  const auth = { schema:'pcm-tooling-root-successor-authorization/v1', releasePlanSha256, workflowSha256, proposalSha256, challenge, approver, approvedAtUtc };
  const authBytes = json(auth), authSha256 = sha(authBytes);
  const ownerAuthorizationPath = join(releaseDir, `owner-authorization-tooling-successor-${String(prepared.sequence).padStart(4,'0')}-${authSha256.slice(0,12)}.json`);
  await markOperationEffect();
  await writeFile(ownerAuthorizationPath, authBytes, { flag:'wx' });
  if (sha(await readFile(ownerAuthorizationPath)) !== authSha256) fail('Tooling successor owner authorization read-back hash mismatch');
  return await createToolingRootSuccessor({ prepared, planSha256:releasePlanSha256, workflowSha256, releaseDir, ownerAuthorizationPath });
}
async function confirmWorkflowUnprotected({runDir,evidencePath},dependencies={}) {
  // Production has changed after promotion, so the selected predecessor is
  // checked for custody/hashes here, not asserted to still receive traffic.
  const {workflow}=await context(runDir);const releaseDir=join(runDir,'release'),plan=await load(join(releaseDir,'release-plan.json')),post=await readPostPromotionState(releaseDir),state=post.state;
  if(state.postPromotionTrafficVerified!==true||state.stage!=='PROMOTED_VERIFIED')fail('fresh post-promotion metadata recovery is required before production smoke confirmation');
  const completed=await load(join(runDir,'production-confirmed.json')).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  if(completed)return {...completed,resumedWithoutDeployment:true,historicalConfirmation:true};
  const reportPath=join(runDir,'production-confirmation-'+randomUUID()+'.json');
  try{
    const baseline=await load(plan.baselinePath),verificationPath=reportPath+'.worker.json';
    const verified=await (dependencies.verifyProduction??productionVerifyActive)({versionId:state.versionId,evidencePath:verificationPath,expectedSettings:baseline.expected_settings,rollbackVersion:state.productionVersionBeforeUpload,accountId:plan.account?.id});
    const evidence=verified.evidence??await load(verificationPath);
    validateAccountEvidence(evidence,plan.account?.id,state.versionId);
    const allocations=evidence.observed_production_allocations;
    const required=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
    if(verified.exitCode!==0||evidence.result!=='PASS'||evidence.worker!=='newpurely'||evidence.observed_version_id!==state.versionId||allocations?.length!==1||allocations[0].version_id?.value!==state.versionId||allocations[0].percentage?.value!==100||required.some(n=>evidence.checks?.filter(c=>c.name===n&&c.status==='PASS').length!==1)||evidence.checks?.length!==required.length||evidence.checks?.some(c=>c.status!=='PASS')||!compatibilityFlagsMatchEvidence(evidence,baseline.expected_settings.compatibility_flags))fail('Required production version/configuration verification failed');
    const version=evidence.api_evidence?.find(e=>e.endpoint?.endsWith('/versions/'+state.versionId)),rollback=evidence.api_evidence?.find(e=>e.endpoint?.endsWith('/versions/'+state.productionVersionBeforeUpload));
    const uploaded=await load(state.uploadedVersionVerificationPath??join(releaseDir,'uploaded-version-verification.json'));
    if(![version,rollback].every(e=>e?.http_status===200&&e.success===true)||rollback.result?.id?.value!==state.productionVersionBeforeUpload||version.result?.script_etag?.value!==uploaded.evidence?.scriptEtag||version.result?.redirects_sha256?.value!==baseline.expected_settings.redirects_sha256||Object.entries(baseline.expected_settings.assets_config).some(([k,v])=>version.result?.asset_settings?.[k]?.value!==v)||Math.abs(Date.now()-Date.parse(evidence.verified_at_utc))>300000)fail('Production configuration, fingerprint, redirects, or rollback evidence is incomplete');
    const smoke=await validateSmoke({evidencePath,plan,state,phase:'production',policyOverride:await effectiveSmokePolicy(workflow,plan),sourceOwners:workflow.owners,expectedHomepageTitle:state.previewSmokeExpectedHomepageTitle,releaseDir});
    const publicBytes=await probeProductionBytes(plan,dependencies.fetchProduction??fetch);
    await save(reportPath+'.http.json',publicBytes);
    // The existing draft recorder validates the retained release bindings and
    // never creates acceptance or current selection.
    if(verified.evidence)await save(verificationPath,evidence);
    await markOperationEffect();
    const draft=await (dependencies.recordBaseline??recordRetainedBaseline)({releaseDir,verificationPath,outputDir:join(runDir,'new-baseline-draft'),behavioralSmokeEvidencePath:evidencePath});
    const result={status:'PRODUCTION_CONFIRMED_BASELINE_PENDING',productionSmokeEvidence:await ref(evidencePath),workerVerificationEvidence:await ref(verificationPath),smoke,publicBytes,baselineDraft:draft,baselineAdopted:false,fullyVerifiedAndClosed:false,closeoutRequired:true,automaticRollback:false};await save(reportPath,result);await save(join(runDir,'production-confirmed.json'),result);return result;
  }catch(e){await save(reportPath,{status:'PRODUCTION_VERIFICATION_FAILED',detail:e.message,behavioralVerification:'INCOMPLETE_OR_FAILED',automaticRollback:false,next:'Stop; any rollback requires the existing separate explicit ROLLBACK authorization.'});throw e;}
}
async function closeoutWorkflowUnprotected({runDir, exceptionEvidencePath}, dependencies = {}) {
  const releaseDir = join(runDir, 'release');
  const plan = await load(join(releaseDir, 'release-plan.json'));
  const post = await readPostPromotionState(releaseDir),state=post.state;
  if(state.postPromotionTrafficVerified!==true||state.stage!=='PROMOTED_VERIFIED')fail('release lacks guarded verified post-promotion metadata');
  const { workflow } = await context(runDir,{allowSelectedVersion:state.versionId});
  const confirmed = await load(join(runDir, 'production-confirmed.json'));
  if (!['PRODUCTION_CONFIRMED_BASELINE_PENDING','PRODUCTION_CONFIRMED'].includes(confirmed.status)) fail('release lacks successful production confirmation');
  const outputPath = join(runDir, 'release-closeout.json');
  if (await load(outputPath).catch(e => { if (e.code === 'ENOENT') return null; throw e; })) fail('release closeout record already exists; it cannot be overwritten');
  const selectionPath = workflow.selection.path;
  const selected = await readAcceptedSelection(selectionPath);
  const baselineBytes = await readFile(selected.baselinePath);
  const selectionBytes = await readFile(selectionPath);
  const baseline = await load(selected.baselinePath);
  const verificationPath = join(runDir, `release-closeout-verification-${randomUUID()}.json`);
  let production = null;
  try {
    const verify = dependencies.verifyCloseout ?? productionVerifyActive;
    const verified = await verify({ versionId: state.versionId, evidencePath: verificationPath,
      expectedSettings: baseline.expected_settings, rollbackVersion: state.productionVersionBeforeUpload, accountId: plan.account?.id });
    const evidence = verified.evidence ?? await load(verificationPath);
    validateAccountEvidence(evidence, plan.account?.id, state.versionId);
    const deployment = evidence.api_evidence?.find(row => /\/workers\/scripts\/[^/]+\/deployments(?:\?|$)/.test(row.endpoint ?? ''))?.result?.deployments?.value?.[0];
    const allocation = evidence.observed_production_allocations;
    const required = ['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
    if (verified.exitCode !== 0 || evidence.result !== 'PASS' || evidence.worker !== 'newpurely'
      || evidence.observed_version_id !== state.versionId || allocation?.length !== 1
      || allocation[0]?.version_id?.value !== state.versionId || allocation[0]?.percentage?.value !== 100
      || required.length !== evidence.checks?.length || required.some(name => evidence.checks.filter(c => c.name === name && c.status === 'PASS').length !== 1)
      || !Number.isFinite(Date.parse(evidence.verified_at_utc)) || Date.now()-Date.parse(evidence.verified_at_utc)>300000 || Date.now()-Date.parse(evidence.verified_at_utc)<0
      || deployment?.versions?.value?.length !== 1 || deployment.versions.value[0]?.version_id?.value !== state.versionId || deployment.versions.value[0]?.percentage?.value !== 100
      || !compatibilityFlagsMatchEvidence(evidence, baseline.expected_settings.compatibility_flags)) fail('fresh production baseline closeout verification failed');
    production = { status:'PASS', versionId:state.versionId, deploymentId:deployment?.id?.value,
      trafficPercentage:allocation[0].percentage.value, evidencePath:verificationPath, evidenceSha256:sha(await readFile(verificationPath)) };
  } catch (error) {
    return { status:'BASELINE_RECONCILIATION_PENDING', fullyVerifiedAndClosed:false, closeoutRequired:true, detail:error.message };
  }
  const matches = production?.status === 'PASS' && production.versionId === state.versionId
    && production.deploymentId === state.productionDeploymentIdAfterPromotion && production.trafficPercentage === 100
    && selected.workerVersion === state.versionId && baseline.package?.linked_version_id === state.versionId
    && baseline.production_evidence?.retained_release?.manifest?.sha256 === plan.candidateManifestSha256
    && baseline.worker?.production_deployment_id === production.deploymentId && production.deploymentId === state.productionDeploymentIdAfterPromotion;
  if (matches) {
    if (sha(await readFile(selectionPath))!==sha(selectionBytes)) return { status:'BASELINE_RECONCILIATION_PENDING',fullyVerifiedAndClosed:false,closeoutRequired:true,detail:'accepted baseline selection changed during closeout verification' };
    const record = { schema:'pcm-release-closeout/v1', status:'FULLY_VERIFIED_AND_CLOSED', evidenceClass:'INDEPENDENTLY_VERIFIED',
      worker:'newpurely', versionId:state.versionId, deploymentId:production.deploymentId, trafficPercentage:100,
      baselineSelectionSha256:sha(selectionBytes), baselineSha256:sha(baselineBytes), candidateManifestSha256:plan.candidateManifestSha256,
      closeoutRequired:true, fullyVerifiedAndClosed:true, deploymentAuthorization:'NOT GRANTED', closedAtUtc:new Date().toISOString() };
    await markOperationEffect();
    await save(outputPath, record); return record;
  }
  if (!exceptionEvidencePath) return { status:'BASELINE_RECONCILIATION_PENDING', fullyVerifiedAndClosed:false,
    productionIdentityVerified:production?.status === 'PASS', selectedVersion:selected.workerVersion, productionVersion:state.versionId,
    closeoutRequired:true, selectionUnchanged:true };
  const exception = await load(exceptionEvidencePath);
  const exact = exception.schema === 'pcm-release-closeout-exception/v1'
    && exception.worker === 'newpurely' && exception.versionId === state.versionId && exception.deploymentId === state.productionDeploymentIdAfterPromotion
    && exception.manifestSha256 === plan.candidateManifestSha256 && Array.isArray(exception.unresolvedChecks) && exception.unresolvedChecks.length > 0
    && typeof exception.reason === 'string' && exception.reason.trim().length >= 10
    && production?.status === 'PASS' && production.versionId === state.versionId
    && production.deploymentId === state.productionDeploymentIdAfterPromotion && production.trafficPercentage === 100;
  if (!exact) fail('verification exception is not owner-approved, hash-bound, or independently tied to the current production release');
  const challenge = `ADMINISTRATIVE CLOSE WITH VERIFICATION EXCEPTION newpurely ${state.versionId} ${production.deploymentId} ${plan.candidateManifestSha256} SELECTION ${sha(selectionBytes)} EXCEPTION ${sha(json({worker:exception.worker,versionId:exception.versionId,deploymentId:exception.deploymentId,manifestSha256:exception.manifestSha256,unresolvedChecks:exception.unresolvedChecks,reason:exception.reason}))}`;
  const approval = dependencies.approveCloseoutException
    ? await dependencies.approveCloseoutException({challenge, exception, production, selectionSha256:sha(selectionBytes)})
    : await promptCloseoutException(challenge);
  if (approval?.confirmation !== challenge || typeof approval.approver !== 'string' || approval.approver.trim().length < 3 || approval.approver !== approval.approver.trim()) fail(`interactive owner approval is required for this exception: ${challenge}`);
  if (sha(await readFile(selectionPath))!==sha(selectionBytes)) fail('accepted baseline selection changed during exception approval; no closeout record was written');
  const record = { schema:'pcm-release-closeout/v1', status:'ADMINISTRATIVELY_CLOSED_WITH_VERIFICATION_EXCEPTION',
    evidenceClass:'OWNER_APPROVED_EXCEPTION', exception:await ref(exceptionEvidencePath), productionIdentity:{versionId:production.versionId,deploymentId:production.deploymentId,trafficPercentage:100},
    acceptedBaselineSelectionSha256:sha(selectionBytes), closeoutRequired:true, fullyVerifiedAndClosed:false,
    ownerApproval:{approver:approval.approver,approvedAtUtc:new Date().toISOString(),challenge}, deploymentAuthorization:'NOT GRANTED', closedAtUtc:new Date().toISOString() };
  await markOperationEffect();
  await save(outputPath, record); return record;
}
async function promptCloseoutException(challenge) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) fail('verification exception approval requires an interactive owner terminal');
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try { const confirmation=await rl.question(`Type exactly to approve administrative exception closure (does not grant deployment authorization):\n${challenge}\n> `); const approver=await rl.question('Business owner name: '); return {confirmation,approver}; }
  finally { rl.close(); }
}

const defaultDeploymentRoot=()=>process.env.PCM_DEPLOYMENT_ROOT||'C:\\Users\\HP\\PCM-deployment';
async function ordinaryDirectory(path) {
  const st=await lstat(path);
  const actual=resolve(await realpath(path)),expected=resolve(path);
  if(!st.isDirectory()||st.isSymbolicLink()||st.isReparsePoint?.()||(process.platform==='win32'?actual.toLowerCase()!==expected.toLowerCase():actual!==expected))fail('Candidate storage must use canonical ordinary directories');
}
async function phase6Root(deploymentRoot,{create=false}={}) {
  if(!isAbsolute(deploymentRoot))fail('Deployment root must be absolute');
  await ordinaryDirectory(deploymentRoot);await ordinaryDirectory(join(deploymentRoot,'runs'));
  const root=join(deploymentRoot,...PHASE6_ROOT.split('/'));
  if(create)await mkdir(root).catch(error=>{if(error.code!=='EEXIST')throw error;});
  const st=await lstat(root).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
  if(st)await ordinaryDirectory(root);
  return root;
}
function sourceBindingRequired(request) {
  if(request.releaseType==='manus-analytics-retirement')return false;
  return (request.changes??[]).some(change=>{
    const owner=identifyOwner(change.path);
    return ['full-page-generator','static-finalizer'].includes(owner.kind)||!!owner.independentStaticEvidence;
  });
}

function initializeManagedSourceDependencies(sourceRoot) {
  const cwd=join(sourceRoot,'tools','deployment-preflight');
  const args=['ci','--ignore-scripts','--no-audit','--no-fund','--offline'];
  const result=process.platform==='win32'
    ?spawnSync('cmd.exe',['/d','/s','/c','npm.cmd',...args],{cwd,encoding:'utf8',windowsHide:true,timeout:180000})
    :spawnSync('npm',args,{cwd,encoding:'utf8',timeout:180000});
  if(result.error||result.status!==0)fail('Managed source dependencies could not be initialized from the npm cache; preserve the interrupted preparation and restore the lockfile dependencies before a distinct request');
}

export async function prepareManagedCandidate({changesPath,sourceCommit=null,sourceBranch=null},dependencies={}) {
  const deploymentRoot=dependencies.deploymentRoot??defaultDeploymentRoot();
  const selectionPath=join(deploymentRoot,'current-selection.json');
  if(!isAbsolute(changesPath??'')||!inside(changesPath,join(deploymentRoot,'requests')))fail('Change request must be an absolute path under PCM-deployment/requests');
  if(gitValue(REPO,['status','--porcelain']))fail('Permanent tooling and source checkout must be clean before managed preparation');
  const request=await load(changesPath),needsSource=sourceBindingRequired(request);
  if(!needsSource&&(sourceCommit||sourceBranch))fail('Source revision is only accepted for changes requiring authoritative source binding');
  if(Boolean(sourceCommit)!==Boolean(sourceBranch))fail('Source commit and branch must be supplied together');
  const sourceRevision=needsSource?{commit:(sourceCommit??gitValue(REPO,['rev-parse','HEAD'])).toLowerCase(),ref:sourceBranch??gitValue(REPO,['branch','--show-current'])}:null;
  const identity=await createPreparationIdentity({selectionPath,changesPath,repoRoot:REPO,sourceRevision});
  const root=await phase6Root(deploymentRoot,{create:true}),preparationRoot=join(root,identity.preparationId),runDir=join(preparationRoot,'run');
  let reserved=false;
  try{await mkdir(preparationRoot);reserved=true;}catch(error){if(error.code!=='EEXIST')throw error;}
  if(!reserved){
    await ordinaryDirectory(preparationRoot);
    const existing=await load(join(preparationRoot,'preparation-identity.json')).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(!existing)fail('Preparation is active or interrupted before its identity was published; preserve it and use a distinct request preparationKey');
    validatePreparationIdentity(existing);
    if(existing.preparationId!==identity.preparationId)fail('Preparation directory is claimed by a different identity');
    try{
      const rows=await listPreparationRoots(root),row=rows.find(item=>item.preparationId===identity.preparationId);
      if(!row?.candidateId)fail('Candidate publication is incomplete');
      const checked=await inspectManagedRow(row);
      return {status:'EXISTING_CANDIDATE',preparationId:identity.preparationId,candidateId:checked.candidate.candidateId,runDir,lifecycleStatus:checked.status,nextAction:checked.nextAction};
    }catch(error){fail(`Preparation is incomplete or no longer valid; preserve it and use a distinct request preparationKey: ${error.message}`);}
  }
  const lockPath=join(preparationRoot,'preparation.lock.json');
  await atomicWriteNew(lockPath,json({schema:'pcm-preparation-lock/v1',preparationId:identity.preparationId,pid:process.pid,startedAtUtc:new Date().toISOString()}));
  identity.provenance.paths.preparationRoot=preparationRoot;
  // Only identity inputs are hashed for the ID; paths and timestamps are provenance.
  const record={schema:identity.schema,preparationId:identity.preparationId,inputs:identity.inputs,provenance:identity.provenance};
  await atomicWriteNew(join(preparationRoot,'preparation-identity.json'),json(record));
  // Any failure leaves the reservation, lock and partial evidence intact.
  const sourceWorktree=needsSource?await createManagedSourceWorktree({repoRoot:REPO,deploymentRoot,preparationId:identity.preparationId,sourceCommit:sourceRevision.commit,sourceRef:sourceRevision.ref}):null;
  if(sourceWorktree){
    initializeManagedSourceDependencies(sourceWorktree.path);
    await validateManagedSourceWorktree({repoRoot:REPO,deploymentRoot,preparationId:identity.preparationId,sourceCommit:sourceRevision.commit,sourceRef:sourceRevision.ref});
  }
  const summary=await prepareWorkflow({selectionPath,changesPath,runDir},dependencies,{identity:record,preparationRoot,sourceWorktree});
  const checked=await validateLifecycleArtifacts(preparationRoot);
  if(summary.status!=='NO_CHANGES')await context(runDir);else await validatePreparationInputs(checked.preparation,REPO);
  await unlink(lockPath);
  return {status:'PREPARED',preparationId:identity.preparationId,candidateId:checked.candidate.candidateId,runDir,summary};
}

export async function validateManagedPreviewEvidence({releaseDir,plan,workflow,uploaded}) {
  const state=uploaded.state;
  if(uploaded.path!==join(releaseDir,'release-state-preview.json')||state.stage!=='UPLOADED_VERIFIED_NOT_PROMOTED'
    ||uploaded.baseState?.schema!=='pcm-guarded-release-state/v1'||uploaded.baseState.stage!=='UPLOADED_VERIFIED_NOT_PROMOTED'
    ||uploaded.baseState.candidateManifestSha256!==plan.candidateManifestSha256||uploaded.baseState.releasePlanSha256!==plan.releasePlanSha256
    ||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uploaded.baseState.versionId??''))
    ||state.versionId!==uploaded.baseState.versionId||state.candidateManifestSha256!==plan.candidateManifestSha256
    ||state.releasePlanSha256!==plan.releasePlanSha256||state.previewBaseReleaseStateSha256!==uploaded.baseStateSha256
    ||!state.previewSmokeEvidencePath||!(/^[a-f0-9]{64}$/.test(state.previewSmokeSha256??'')))
    fail('Preview evidence is missing, mismatched or superseded');
  const smoke=await validateSmoke({evidencePath:state.previewSmokeEvidencePath,plan,state,phase:'preview',
    policyOverride:await effectiveSmokePolicy(workflow,plan),sourceOwners:workflow.owners,
    expectedHomepageTitle:state.previewSmokeExpectedHomepageTitle,releaseDir});
  if(smoke.sha256!==state.previewSmokeSha256)fail('Preview smoke evidence changed');
  return smoke;
}
async function reconcileManagedSummary(checked,summary,plan,workflow,local) {
  if(local.status!=='PASS'||local.exitCode!==0||summary.verification!=='PASS_WITH_ACCEPTED_LIMITATIONS')
    fail('Candidate summary claims unsupported verification');
  const localPath=join(checked.runDir,'local-verification.json');
  const localRef=workflow.verificationFiles?.find(item=>resolve(item.path)===resolve(localPath));
  if(!localRef||localRef.sha256!==sha(await readFile(localPath)))fail('Local verification evidence is not bound to the workflow');
  let limitations;
  if(workflow.noChanges){
    const report=await load(join(checked.runDir,'zero-change-verification.json'));
    validatePreflightReport(report,workflow.productionVersion);
    limitations=report.acceptedLimitations.filter(item=>item.accepted===true&&item.status==='INCOMPLETE').map(item=>item.id);
  }else{
    if(!plan||summary.releasePlanSha256!==plan.releasePlanSha256||summary.candidateManifestSha256!==plan.candidateManifestSha256)
      fail('Summary does not bind the validated release plan');
    limitations=plan.acceptedLimitations;
  }
  if(!Array.isArray(limitations)||JSON.stringify(summary.knownLimitations)!==JSON.stringify(limitations))
    fail('Summary limitations differ from authoritative verification evidence');
  return {verification:'PASS_WITH_ACCEPTED_LIMITATIONS',limitations};
}
async function inspectManagedRow(row) {
  if(!row.candidateId)return {...row,status:'PREPARATION_INCOMPLETE',nextAction:'Preserve this preparation; use a distinct request preparationKey after reviewing the interruption.'};
  if(row.lock||row.status.startsWith('BLOCKED_'))fail('Candidate has incomplete or inconsistent lifecycle evidence');
  const checked=await validateLifecycleArtifacts(row.root),summary=await load(join(row.runDir,'summary.json'));
  let plan=null,workflow=checked.workflow;
  if(summary.status!=='NO_CHANGES'){
    const releaseDir=join(row.runDir,'release');
    const promoted=await readPostPromotionState(releaseDir).catch(async error=>{
      if(error.code!=='ENOENT')throw error;
      for(const name of ['release-state-post-promotion.json','release-state-post-promotion-recovered.json']){
        if(await lstat(join(releaseDir,name)).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))throw error;
      }
      return null;
    });
    ({plan,workflow}=await context(row.runDir,{allowSelectedVersion:promoted?.state?.versionId??null}));
    if(row.status!=='PREPARED_FOR_REVIEW'){
      const uploaded=await readGuardedUploadedState(releaseDir);
      if(uploaded.state.candidateManifestSha256!==plan.candidateManifestSha256||uploaded.state.releasePlanSha256!==plan.releasePlanSha256)
        fail('Release state does not bind the selected candidate and plan');
      if(row.status==='PREVIEW_VERIFIED_NOT_PROMOTED')await validateManagedPreviewEvidence({releaseDir,plan,workflow,uploaded});
      if(promoted&&(promoted.state.versionId!==uploaded.state.versionId||promoted.state.candidateManifestSha256!==plan.candidateManifestSha256
        ||promoted.state.releasePlanSha256!==plan.releasePlanSha256||promoted.state.postPromotionTrafficVerified!==true))fail('Promotion state does not bind the selected candidate and plan');
      if(['PRODUCTION_CONFIRMED_BASELINE_PENDING','CLOSED','ADMINISTRATIVELY_CLOSED_WITH_VERIFICATION_EXCEPTION'].includes(row.status)){
        const confirmed=await load(join(row.runDir,'production-confirmed.json'));
        if(confirmed.status!=='PRODUCTION_CONFIRMED_BASELINE_PENDING'||confirmed.smoke?.status!=='PASS'
          ||confirmed.smoke.versionId!==uploaded.state.versionId||confirmed.smoke.candidateManifestSha256!==plan.candidateManifestSha256
          ||confirmed.publicBytes?.status!=='PASS')fail('Production confirmation does not bind the selected candidate');
      }
      if(row.status==='CLOSED'){
        const closeout=await load(join(row.runDir,'release-closeout.json'));
        if(closeout.versionId!==uploaded.state.versionId||closeout.deploymentId!==promoted?.state.productionDeploymentIdAfterPromotion
          ||closeout.candidateManifestSha256!==plan.candidateManifestSha256||closeout.trafficPercentage!==100)
          fail('Closeout does not bind the selected production deployment');
      }
      if(row.status.startsWith('ROLLED_BACK_')){
        const rollback=await load(join(releaseDir,'release-state-post-rollback.json'));
        if(rollback.releasePlanSha256!==plan.releasePlanSha256||rollback.candidateManifestSha256!==plan.candidateManifestSha256
          ||rollback.rollbackAuthorizationSha256!==sha(await readFile(join(releaseDir,'rollback-authorization.json'))))
          fail('Rollback state does not bind the selected candidate and authorization');
      }
    }
  }else await validatePreparationInputs(checked.preparation,REPO);
  const local=await load(join(row.runDir,'local-verification.json'));
  const reconciled=await reconcileManagedSummary(checked,summary,plan,workflow,local);
  return {...row,preparation:checked.preparation,candidate:checked.candidate,workflow,plan,summary,local,reconciled};
}
function publicRow(row) {
  return {preparationId:row.preparationId,candidateId:row.candidateId,createdAtUtc:row.createdAtUtc,status:row.status,
    requestedChangeCount:row.requestedChanges.length,changeSummary:row.changeSummary,nextAction:row.nextAction};
}
export async function listManagedCandidates({deploymentRoot=defaultDeploymentRoot()}={}) {
  const root=await phase6Root(deploymentRoot),rows=await listPreparationRoots(root),out=[];
  for(const row of rows){
    try{out.push(publicRow(await inspectManagedRow(row)));}
    catch(error){out.push({...publicRow(row),status:row.status.startsWith('BLOCKED_')?row.status:'BLOCKED_INVALID_OR_STALE',nextAction:'Inspect the retained evidence; no release action is eligible.'});}
  }
  return out;
}
export async function reportManagedCandidate({candidateId,deploymentRoot=defaultDeploymentRoot(),refreshVerification=false},dependencies={}) {
  const root=await phase6Root(deploymentRoot),row=resolveUniqueIdentity(candidateId,await listPreparationRoots(root));
  if(!row.candidateId){
    if(refreshVerification)fail('Incomplete preparation cannot refresh verification');
    return publicRow(await inspectManagedRow(row));
  }
  const checked=await inspectManagedRow(row);
  let refreshed=null;
  if(refreshVerification){
    if(checked.status!=='PREPARED_FOR_REVIEW')fail('Verification refresh is unavailable for this lifecycle state');
    refreshed=await verifyWorkflow({runDir:row.runDir},dependencies);
  }
  return {...publicRow(checked),baseline:{selectionSha256:checked.workflow.selection.sha256,baselineSha256:checked.plan?.baselineSha256??checked.preparation.provenance.observedHashes.baseline,workerVersion:checked.workflow.productionVersion},
    sourceRevision:checked.preparation.inputs.sourceRevision,sourceWorktree:checked.workflow.candidateLifecycle.sourceWorktree,
    candidateManifestSha256:checked.candidate.inputs.candidateManifestSha256,approvedChangesSha256:checked.candidate.inputs.approvedChangesSha256,
    changes:checked.workflow.changes,owners:checked.workflow.owners,verification:{local:checked.local.status,preparation:checked.reconciled.verification,refreshed:refreshed?.status??null},
    limitations:checked.reconciled.limitations,runDir:row.runDir,authorization:'NOT GRANTED'};
}
export async function runCandidateLifecycleCli(argv,dependencies={}) {
  const [action,...rest]=argv,args={};
  for(let i=0;i<rest.length;i+=2){const k=rest[i],v=rest[i+1];if(!k?.startsWith('--')||!v||v.startsWith('--')||Object.hasOwn(args,k))fail('Invalid candidate lifecycle argument');args[k]=v;}
  const allowed={prepare:['--changes','--source-commit','--source-branch'],list:[],report:['--candidate-id'],resume:['--candidate-id','--refresh-verification'],
    'upload-approved':['--candidate-id'],'preview-candidate':['--candidate-id','--evidence','--expected-homepage-title'],
    'promote-approved':['--candidate-id'],'confirm-candidate':['--candidate-id','--evidence'],
    'accept-candidate-baseline':['--candidate-id','--review-by'],'close-candidate':['--candidate-id']};
  if(!Object.hasOwn(allowed,action)||Object.keys(args).some(k=>!allowed[action].includes(k))
      || (action==='prepare'&&!args['--changes']) || (['report','resume'].includes(action)&&!args['--candidate-id']))fail('Unsupported or incomplete candidate lifecycle action');
  if(args['--refresh-verification']&&!['true','false'].includes(args['--refresh-verification']))fail('Refresh verification must be true or false');
  if(action==='prepare')return prepareManagedCandidate({changesPath:args['--changes'],sourceCommit:args['--source-commit'],sourceBranch:args['--source-branch']},dependencies);
  if(action==='list')return listManagedCandidates(dependencies);
  if(['upload-approved','preview-candidate','promote-approved','confirm-candidate','accept-candidate-baseline','close-candidate'].includes(action))
    return runManagedCandidateAction(action,args,dependencies);
  return reportManagedCandidate({candidateId:args['--candidate-id'],deploymentRoot:dependencies.deploymentRoot,refreshVerification:action==='resume'&&args['--refresh-verification']==='true'},dependencies);
}
export async function runWorkflowCli(argv) {
  const [action,...rest]=argv,args={};for(let i=0;i<rest.length;i+=2){const k=rest[i],v=rest[i+1];if(!k?.startsWith('--')||!v||v.startsWith('--')||Object.hasOwn(args,k))fail('Invalid workflow argument');args[k]=v;}
  const config={prepare:['--selection','--changes','--run-dir'],'import-candidate':['--selection','--changes','--approved-changes','--candidate-package','--candidate-manifest-sha256','--run-dir'],verify:['--run-dir'],report:['--run-dir'],upload:['--run-dir','--authorization'],'upload-approved':['--run-dir'],recover:['--run-dir','--authorization','--version-id'],'reconcile-approved-test':['--run-dir'],'bind-source-root':['--run-dir','--source-root','--approved-source-commit','--approved-source-branch'],'tooling-successor-challenge':['--run-dir'],'bind-tooling-successor':['--run-dir','--approval-text','--approver'],'revalidate-upload':['--run-dir','--version-id'],'recover-post-promotion':['--run-dir'],'archive-expired-promotion-authorization':['--run-dir','--expected-sha256'],preview:['--run-dir','--evidence'],promote:['--run-dir','--authorization'],'promote-approved':['--run-dir'],confirm:['--run-dir','--evidence'],closeout:['--run-dir']};
  if(!config[action]||Object.keys(args).some(k=>!config[action].includes(k)&&!(action==='preview'&&k==='--expected-homepage-title')&&!(action==='closeout'&&k==='--exception-evidence'))||config[action].some(k=>!args[k]))fail('Workflow action/arguments are incomplete or unsupported');
  const options={selectionPath:args['--selection'],changesPath:args['--changes'],approvedChangesPath:args['--approved-changes'],candidatePackagePath:args['--candidate-package'],candidateManifestSha256:args['--candidate-manifest-sha256'],runDir:args['--run-dir'],sourceRoot:args['--source-root'],approvedSourceCommit:args['--approved-source-commit'],approvedSourceBranch:args['--approved-source-branch'],authorizationPath:args['--authorization'],expectedVersionId:args['--version-id'],expectedSha256:args['--expected-sha256'],evidencePath:args['--evidence'],expectedHomepageTitle:args['--expected-homepage-title'],exceptionEvidencePath:args['--exception-evidence'],approvalText:args['--approval-text'],approver:args['--approver']};
  const operations={prepare:prepareWorkflow,'import-candidate':importCandidateWorkflow,verify:verifyWorkflow,upload:uploadWorkflow,'upload-approved':uploadWithOwnerConfirmation,recover:recoverWorkflow,'reconcile-approved-test':reconcileApprovedTestWorkflow,'bind-source-root':bindIndependentSourceRoot,'tooling-successor-challenge':toolingRootSuccessorChallengeWorkflow,'bind-tooling-successor':bindToolingRootSuccessor,'revalidate-upload':revalidateWorkflow,'recover-post-promotion':recoverPostPromotionWorkflow,'archive-expired-promotion-authorization':archiveExpiredPromotionAuthorization,preview:previewWorkflow,promote:promoteWorkflow,'promote-approved':promoteWithOwnerConfirmation,confirm:confirmWorkflow,closeout:closeoutWorkflow,report:async()=>{await context(options.runDir);return load(join(options.runDir,'summary.json'));}};
  return operations[action](options);
}

// Unified verification is deliberately separate from the consequential workflow
// dispatch. Only the explicitly requested live adapter can perform GETs.
async function collectCheckLive({stage,plan,workflow,runDir,releaseDir,uploaded,deploymentRoot},dependencies) {
  if(!plan)fail('A release plan is required for live verification');
  if(['NO_CHANGES','ROLLED_BACK'].includes(stage))return null;
  const parent=join(deploymentRoot,'evidence','phase7-checks');
  await ordinaryDirectoryForCheck(join(deploymentRoot,'evidence'));
  await mkdir(parent).catch(error=>{if(error.code!=='EEXIST')throw error;});
  await ordinaryDirectoryForCheck(parent);
  const output=join(parent,randomUUID());await mkdir(output);
  const result={output,preflight:null,uploaded:null,production:null,publicBytes:null};
  if(['PREPARED','BEFORE_UPLOAD','UPLOADED','UPLOADED_INCOMPLETE','PREVIEW_VERIFIED','BEFORE_PROMOTION'].includes(stage)) {
    const reportPath=join(output,'preflight.json');
    const report=await (dependencies.runUnifiedPreflight??runUnifiedPreflight)({
      baselineMode:'owner-attested',baselinePath:plan.baselinePath,acceptancePath:plan.acceptancePath,
      packagePath:plan.candidatePackage,workerName:'newpurely',workerVersion:plan.productionVersion,
      allowlistPath:join(runDir,'approved-changes.json'),reportPath
    },{print:false,runVerifier:async paths=>{
      const r=await productionVerifyForCheck({versionId:paths.workerVersion,evidencePath:paths.workerEvidencePath,
        expectedSettings:paths.expectedSettings,rollbackVersion:paths.rollbackVersion,accountId:plan.account.id},dependencies.executableTrust);
      return {...r,stdout:'',stderr:'',launchErrorType:r.errorType};
    }});
    result.preflight={reportPath,report,workerPath:report.workerVerificationEvidencePath??reportPath+'.worker-verification.json'};
    if(uploaded) {
      const version=await (dependencies.inspectUploadedVersion??inspectUploadedVersionForCheck)({
        plan,versionId:uploaded.baseState.versionId,releaseDir
      },{executableTrust:dependencies.executableTrust});
      const path=join(output,'uploaded-version.json');
      await save(path,{schema:'pcm-candidate-check-uploaded/v1',versionId:uploaded.baseState.versionId,
        candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256:plan.releasePlanSha256,
        verifiedAtUtc:new Date().toISOString(),evidence:version});
      result.uploaded={path,record:version};
    }
  }else if(['PRODUCTION_PENDING','PRODUCTION_CONFIRMED','CLOSED'].includes(stage)) {
    const post=await readPostPromotionState(releaseDir),baseline=await load(plan.baselinePath);
    const path=join(output,'production.json');
    const response=await (dependencies.verifyProduction??(options=>productionVerifyForCheck(options,dependencies.executableTrust)))({
      versionId:post.state.versionId,worker:'newpurely',evidencePath:path,
      expectedSettings:baseline.expected_settings,rollbackVersion:post.state.productionVersionBeforeUpload,
      accountId:plan.account.id
    });
    result.production={path,exitCode:response.exitCode};
    const version=await (dependencies.inspectUploadedVersion??inspectUploadedVersionForCheck)({
      plan,versionId:uploaded.baseState.versionId,releaseDir
    },{executableTrust:dependencies.executableTrust});
    const versionPath=join(output,'uploaded-version.json');
    await save(versionPath,{schema:'pcm-candidate-check-uploaded/v1',versionId:uploaded.baseState.versionId,
      candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256:plan.releasePlanSha256,
      verifiedAtUtc:new Date().toISOString(),evidence:version});
    result.uploaded={path:versionPath,record:version};
    if(['PRODUCTION_CONFIRMED','CLOSED'].includes(stage)) {
      const record=await (dependencies.probeProduction??probeProductionBytes)(plan);
      const path=join(output,'public-bytes.json');await save(path,record);result.publicBytes={path,record};
    }
  }
  return result;
}
async function ordinaryDirectoryForCheck(path) {
  const st=await lstat(path);
  if(!st.isDirectory()||st.isSymbolicLink()||st.isReparsePoint?.()||resolve(await realpath(path)).toLowerCase()!==resolve(path).toLowerCase())
    fail('Verification evidence directory must be an ordinary canonical directory');
}
function checkFreshTimestamp(value, maxAge=300000) {
  const age=Date.now()-Date.parse(value??'');
  if(!Number.isFinite(age)||age < -60000||age>maxAge)fail('Evidence is stale or has an invalid timestamp');
}
function validatePublicCheckRecord(record,plan,manifest) {
  const paths=[...new Set([...(plan.smokeRequirements.routes??[]),
    ...plan.approvedChanges.filter(c=>c.path.startsWith('site-copy/')).map(c=>'/'+c.path.slice(10))])].sort();
  if(record?.status!=='PASS'||!Array.isArray(record.probes)||
    JSON.stringify(record.probes.map(p=>p.path).sort())!==JSON.stringify(paths))fail('Production byte probe coverage differs');
  checkFreshTimestamp(record.verifiedAtUtc,Number.MAX_SAFE_INTEGER);
  for(const probe of record.probes) {
    const assetPath='site-copy'+probe.path+(probe.path.endsWith('/')?'index.html':'');
    const expected=manifest.files.find(f=>f.path===assetPath);
    if(probe.status!==200||!/^[a-f0-9]{64}$/.test(probe.sha256??'')||
      (expected && (probe.matchesRecordedBytes!==true||probe.comparisonSha256!==expected.sha256)))
      fail('Production public bytes do not match the candidate manifest');
  }
}
function validateLiveProduction(evidence,plan,state,baseline,uploadedVersion) {
  if(evidence.schema!=='pcm-cloudflare-production-verification/v1')fail('Unsupported live production evidence schema');
  validateAccountEvidence(evidence,plan.account.id,state.versionId);
  checkFreshTimestamp(evidence.verified_at_utc);
  const names=['active version and traffic','version identity','compatibility date','compatibility flags',
    'binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
  const version=evidence.api_evidence?.find(e=>e.endpoint?.endsWith('/versions/'+state.versionId))?.result;
  const deployment=evidence.api_evidence?.find(e=>/\/workers\/scripts\/[^/]+\/deployments(?:\?|$)/.test(e.endpoint??''))?.result?.deployments?.value?.[0];
  if(evidence.expected_version_id!==state.versionId||evidence.expected_traffic_percentage!==100||
    uploadedVersion?.status!=='PASS'||version?.script_etag?.value!==uploadedVersion.scriptEtag||
    version?.redirects_sha256?.value!==baseline.expected_settings.redirects_sha256||
    Object.entries(baseline.expected_settings.assets_config).some(([k,v])=>version?.asset_settings?.[k]?.value!==v)||
    deployment?.id?.value!==state.productionDeploymentIdAfterPromotion||
    deployment?.versions?.value?.length!==1||deployment.versions.value[0]?.version_id?.value!==state.versionId||
    deployment.versions.value[0]?.percentage?.value!==100||
    evidence.result!=='PASS'||evidence.checks?.length!==names.length||
    names.some(name=>evidence.checks.filter(c=>c.name===name&&c.status==='PASS').length!==1)||
    !compatibilityFlagsMatchEvidence(evidence,baseline.expected_settings.compatibility_flags)||
    !evidence.api_evidence?.some(e=>e.endpoint?.endsWith('/versions/'+state.productionVersionBeforeUpload)&&
      e.http_status===200&&e.success===true&&e.result?.id?.value===state.productionVersionBeforeUpload))
    fail('Fresh production identity or rollback evidence does not match');
}
function checkResult(outcome='PASS',source='retained',justification=null){return {outcome,source,justification};}
function once(fn){let pending;return (...args)=>pending??=Promise.resolve().then(()=>fn(...args));}
async function postVersionForSelection(releaseDir){
  return (await readPostPromotionState(releaseDir).catch(()=>null))?.state?.versionId??null;
}
async function historicalAcceptedSelection(deploymentRoot,closeout,session,selectionPath){
  try{
    const bytes=await session.read(selectionPath);
    if(sha(bytes)===closeout.baselineSelectionSha256){
      const selected=await readAcceptedSelection(selectionPath);
      if(sha(await session.read(selected.baselinePath))!==closeout.baselineSha256)fail('Historical closeout baseline differs');
      return {...selected,baselineSelectionSha256:sha(bytes)};
    }
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const accepted=join(deploymentRoot,'accepted');
  const names=await readdir(accepted).catch(error=>error.code==='ENOENT'?[]:Promise.reject(error));
  for(const name of names){
    const dir=join(accepted,name),st=await lstat(dir);
    if(!st.isDirectory()||st.isSymbolicLink()||st.isReparsePoint?.())continue;
    const baselinePath=join(dir,'baseline.json'),acceptancePath=join(dir,'acceptance.json');
    let b,a;
    try{b=await session.read(baselinePath);a=await session.read(acceptancePath);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(sha(b)!==closeout.baselineSha256)continue;
    const selection={schema:'pcm-baseline-selection/v1',baseline:{path:baselinePath,sha256:sha(b)},acceptance:{path:acceptancePath,sha256:sha(a)}};
    if(sha(json(selection))!==closeout.baselineSelectionSha256)continue;
    const identity=await readBaselineIdentity(baselinePath);
    const acceptance=validateBaselineAcceptance({bytes:a,baselineBytes:b,baselineHash:identity.hash,workerName:'newpurely',workerVersion:identity.version});
    if(acceptance.status!=='ACCEPTED')fail('Historical closeout baseline acceptance is invalid');
    return {workerVersion:identity.version,baselinePath,baselineSelectionSha256:sha(json(selection))};
  }
  fail('Historical accepted baseline or original selection cannot be reconstructed from retained records');
}
export async function runUnifiedCandidateCheck(argv,dependencies={}) {
  let candidateId=null,preparationId=null,stage='UNRESOLVED',format='text',live=false,session=null;
  const formatIndex=argv.indexOf('--format');
  if(formatIndex>=0&&argv.lastIndexOf('--format')===formatIndex&&argv[formatIndex+1]==='json')format='json';
  const blockedReport=async()=>({format,report:buildReport({candidateId,preparationId,stage,
    checks:[makeCheck('candidate-or-evidence-resolution','FAIL',{mandatory:false,
      justification:'Candidate selection, lifecycle state or evidence could not be safely resolved.'})],blocked:true,live})});
  try {
    const args={};
    for(let i=0;i<argv.length;i+=2){
      if(!['--candidate-id','--live','--format','--stage'].includes(argv[i])||!argv[i+1]||
        argv[i+1].startsWith('--')||Object.hasOwn(args,argv[i]))fail('Invalid check arguments');
      args[argv[i]]=argv[i+1];
    }
    format=args['--format']??'text';
    if(!['text','json'].includes(format)||!['true','false'].includes(args['--live']??'false')||
      !/^cand-[a-f0-9]{64}$/.test(args['--candidate-id']??''))fail('Full candidate identity and valid options required');
    candidateId=args['--candidate-id'];live=args['--live']==='true';
    const deploymentRoot=dependencies.deploymentRoot??defaultDeploymentRoot();
    const root=await phase6Root(deploymentRoot);
    const initial=resolveUniqueIdentity(candidateId,await listPreparationRoots(root));
    session=new EvidenceSession([deploymentRoot,REPO,...(dependencies.fixtureRoots??[])]);
    await session.tree(initial.root);
    await dependencies.afterSnapshot?.('captured'); // isolated test injection
    const row=resolveUniqueIdentity(candidateId,await listPreparationRoots(root));
    if(row.root!==initial.root||row.candidateId!==candidateId||row.lock||row.status.startsWith('BLOCKED_'))fail('Candidate has an unresolved operation');
    preparationId=row.preparationId;
    stage=selectStage(row.status,args['--stage']??(live&&row.status==='PREPARED_FOR_REVIEW'?'BEFORE_UPLOAD':
      live&&row.status==='PREVIEW_VERIFIED_NOT_PROMOTED'?'BEFORE_PROMOTION':null));
    const record=async(path,label,timeKey=null)=>{
      const bytes=await session.read(path);
      const doc=JSON.parse(bytes.toString('utf8'));
      await session.read(path,label,timeKey?doc[timeKey]:null);return doc;
    };
    const artifacts=await validateLifecycleArtifacts(row.root);
    const prep=artifacts.preparation,workflow=artifacts.workflow,runDir=row.runDir,releaseDir=join(runDir,'release');
    if(prep.preparationId!==preparationId||artifacts.candidate.candidateId!==candidateId)fail('Candidate identity mismatch');
    await record(join(row.root,'preparation-identity.json'),'preparation-identity','createdAtUtc');
    await record(join(runDir,'candidate-identity.json'),'candidate-identity','createdAtUtc');
    await record(join(runDir,'candidate-manifest.json'),'candidate-manifest');
    const paths=prep.provenance.paths;
    await session.read(paths.selection,'current-baseline-selection').catch(error=>{if(error.code!=='ENOENT')throw error;});
    const selected=await readAcceptedSelection(paths.selection).catch(()=>null);
    const historical=['CLOSED','ROLLED_BACK'].includes(stage) ||
      Boolean(selected&&selected.workerVersion!==prep.inputs.selection.workerVersion &&
        !(['PRODUCTION_PENDING','PRODUCTION_CONFIRMED'].includes(stage)&&selected.workerVersion===(await postVersionForSelection(releaseDir))));
    if(historical&&['BEFORE_UPLOAD','BEFORE_PROMOTION'].includes(stage))fail('Historical candidates cannot be advanced');
    if(historical)live=false; // Historical inspection never collects current operational evidence.
    const controlReady=async()=>{
      if(historical)return true;
      try {
        const state=await (dependencies.inspectOperationControl??inspectOperationControl)();
        return state.lockPresent!==true&&!state.lock&&!state.recoveryLocked&&Array.isArray(state.unresolved)&&state.unresolved.length===0;
      } catch {return false;}
    };
    const controlBlocked=()=>({format,report:buildReport({candidateId,preparationId,stage,blocked:true,live,
      checks:[makeCheck('environment-operation-control','FAIL',{mandatory:false,justification:'An operation or recovery is active, unresolved or inconsistent. Inspect operation-control status.'})]})});
    if(!await controlReady())return controlBlocked();

    for(const [key,label] of [['selection','baseline-selection'],['baseline','accepted-baseline'],['acceptance','baseline-acceptance'],['request','change-request']]){
      if(key==='selection'&&historical)continue;
      await record(paths[key],label);
    }
    const request=JSON.parse((await session.read(paths.request)).toString('utf8'));
    for(const change of request.changes??[])if(change.replacement)await session.read(change.replacement);
    const baseline=JSON.parse((await session.read(paths.baseline)).toString('utf8'));
    await session.tree(baseline.package.root);
    const currentTooling=await verifyTrackedCheckout(REPO,{requireDependencies:true}).catch(error=>{if(!historical)throw error;return null;});
    if(currentTooling)for(const f of currentTooling.files)await session.read(join(REPO,...f.path.split('/')));
    const toolingCurrent=Boolean(currentTooling&&identityHash(currentTooling)===identityHash(prep.inputs.tooling));
    if(!toolingCurrent&&!historical) {
      const checks=await evaluateChecks(stage,{'candidate-identity':async()=>checkResult(),
        'tooling-integrity':async()=>checkResult('STALE','retained')});
      await session.stable();
      return {format,report:buildReport({candidateId,preparationId,stage,checks,evidence:session.references(),live})};
    }
    const source=workflow.candidateLifecycle?.sourceWorktree;
    let sourceTree=null;
    if(source?.path&&!historical){
      sourceTree=await verifyTrackedCheckout(source.path,{requireDependencies:true});
      for(const f of sourceTree.files)await session.read(join(source.path,...f.path.split('/')));
    }
    const verifierPaths=[PRODUCTION_VERIFIER,join(dirname(PRODUCTION_VERIFIER),'CloudflareProductionVerifier.psm1')];
    const executableTrust={verifierFiles:await Promise.all(verifierPaths.map(async path=>({path,sha256:sha(await session.read(path))})))};
    const postStages=['PRODUCTION_PENDING','PRODUCTION_CONFIRMED','CLOSED'];
    let contextPromise,uploadedPromise,livePromise,postPromise,smokePromise;
    const post=()=>postPromise??=(async()=>{
      const p=await readPostPromotionState(releaseDir);
      if(p.state.stage!=='PROMOTED_VERIFIED'||p.state.postPromotionTrafficVerified!==true||
        p.state.candidateManifestSha256!==artifacts.candidate.inputs.candidateManifestSha256)
        fail('Post-promotion state is inconsistent');
      return p.state;
    })();
    const ctx=()=>contextPromise??=(async()=>{
      if(stage==='NO_CHANGES'){
        await validatePreparationInputs(prep,REPO,{historical});
        return {workflow,plan:null};
      }
      const selected=postStages.includes(stage)?(await post()).versionId:null;
      return context(runDir,{allowSelectedVersion:selected,historical});
    })();
    const uploaded=()=>uploadedPromise??=(async()=>{
      const {plan}=await ctx();
      const checked=await readVerifiedReleaseForCheck(releaseDir);
      const value=checked.selected;
      if(checked.plan.releasePlanSha256!==plan.releasePlanSha256||
        value.baseState.candidateManifestSha256!==plan.candidateManifestSha256||
        value.baseState.releasePlanSha256!==plan.releasePlanSha256||
        value.baseState.versionId===plan.productionVersion)fail('Uploaded state does not bind the candidate');
      await record(join(releaseDir,'release-plan.json'),'release-plan','createdAtUtc');
      await record(value.baseStatePath,'uploaded-state','uploadedAtUtc');
      for(const [name,label] of [['upload-authorization.json','retained-upload-authorization'],
        ['wrangler-upload-output.json','retained-upload-output'],['asset-upload-verification.json','retained-asset-verification']])
        await record(join(releaseDir,name),label);
      await session.tree(join(releaseDir,'upload-source'));
      await verifyUploadedProvenanceForCheck({plan,baseState:value.baseState,releaseDir});
      await resolveRollbackIdentities(plan);
      return value;
    })();
    const liveBundle=()=>livePromise??=(async()=>{
      if(!live)return null;
      const c=await ctx();
      const u=['UPLOADED','UPLOADED_INCOMPLETE','PREVIEW_VERIFIED','BEFORE_PROMOTION',...postStages].includes(stage)?await uploaded():null;
      return (dependencies.collectLive??collectCheckLive)({stage,plan:c.plan,workflow:c.workflow,runDir,releaseDir,uploaded:u,deploymentRoot},{...dependencies,executableTrust});
    })();
    const livePreflight=once(async()=>{
      const bundle=await liveBundle();if(!bundle?.preflight)return null;
      const {report,reportPath,workerPath}=bundle.preflight,{plan}=await ctx();
      const stored=await record(reportPath,'live-preflight','generatedAtUtc');
      if(stored.schema!=='pcm-unified-deployment-preflight-owner-attested/v1')fail('Unsupported live preflight schema');
      checkFreshTimestamp(stored.generatedAtUtc);
      validatePreflightReport(stored,plan.productionVersion,plan.baselineClassification??null);
      await resolveRollbackIdentities(plan);
      if(JSON.stringify(stored.approvedChanges)!==JSON.stringify(plan.approvedChanges))fail('Live preflight change scope differs');
      const worker=await record(workerPath,'live-production-evidence','verified_at_utc');
      if(worker.schema!=='pcm-cloudflare-production-verification/v1')fail('Unsupported live production evidence schema');
      validateAccountEvidence(worker,plan.account.id,plan.productionVersion);
      if(worker.result!=='PASS'||report.status!==stored.status||
        !worker.checks?.some(c=>c.name==='rollback version identity'&&c.status==='PASS')||
        !worker.api_evidence?.some(e=>e.endpoint?.endsWith('/versions/'+plan.rollbackVersion)&&e.http_status===200&&e.success===true))
        fail('Fresh production or rollback evidence is incomplete');
      return {stored,worker};
    });
    const uploadedEvidence=once(async()=>{
      const u=await uploaded(),{plan}=await ctx(),bundle=await liveBundle();
      if(bundle?.uploaded){
        const doc=await record(bundle.uploaded.path,'live-uploaded-version','verifiedAtUtc');
        if(doc.schema!=='pcm-candidate-check-uploaded/v1'||doc.versionId!==u.baseState.versionId||
          doc.candidateManifestSha256!==plan.candidateManifestSha256||doc.releasePlanSha256!==plan.releasePlanSha256)
          fail('Live uploaded-version evidence does not bind the candidate');
        const retained=await inspectRetainedUploadedForCheck({plan,baseState:u.baseState,releaseDir});
        if(retained && (retained.scriptEtag!==doc.evidence?.scriptEtag||
          retained.compatibilityDate!==doc.evidence?.compatibilityDate||
          JSON.stringify(retained.bindings)!==JSON.stringify(doc.evidence?.bindings)))
          fail('Live uploaded version differs from the bound retained version');
        return doc.evidence;
      }
      if(live)return null; // A retained record cannot satisfy an explicitly live check.
      const evidence=await inspectRetainedUploadedForCheck({plan,baseState:u.baseState,releaseDir,historical});
      if(evidence)await record(u.baseState.uploadedVersionVerificationPath,'retained-uploaded-version');
      return evidence;
    });
    const productionEvidence=once(async()=>{
      if(historical){
        const {plan}=await ctx(),state=await post();
        const evidence=await record(join(releaseDir,'post-promotion-verification.json'),'historical-production','verified_at_utc');
        const uploadedVersion=await uploadedEvidence();
        if(!uploadedVersion?.scriptEtag)fail('Historical uploaded fingerprint is unavailable');
        validateRetainedProductionForCheck({evidence,plan,versionId:state.versionId,
          rollbackVersion:state.productionVersionBeforeUpload,settings:baseline.expected_settings,
          scriptEtag:uploadedVersion.scriptEtag,deploymentId:state.productionDeploymentIdAfterPromotion});
        return evidence;
      }
      const bundle=await liveBundle();if(!bundle?.production)return null;
      const {plan}=await ctx(),state=await post();
      const evidence=await record(bundle.production.path,'live-production','verified_at_utc');
      if(bundle.production.exitCode!==0)fail('Production verifier did not pass');
      validateLiveProduction(evidence,plan,state,baseline,await uploadedEvidence());return evidence;
    });
    const confirmation=once(async()=>{
      const state=await post(),{plan}=await ctx(),c=await record(join(runDir,'production-confirmed.json'),'production-confirmation');
      if(c.status!=='PRODUCTION_CONFIRMED_BASELINE_PENDING'||c.smoke?.versionId!==state.versionId||
        c.smoke?.candidateManifestSha256!==plan.candidateManifestSha256||c.publicBytes?.status!=='PASS')
        fail('Production confirmation does not bind the candidate');
      return c;
    });
    const smoke=()=>smokePromise??=(async()=>{
      const state=await post(),{plan,workflow}=await ctx(),c=await confirmation();
      const result=await validateSmoke({evidencePath:c.smoke.evidencePath,plan,state,phase:'production',
        policyOverride:await effectiveSmokePolicy(workflow,plan),sourceOwners:workflow.owners,
        expectedHomepageTitle:state.previewSmokeExpectedHomepageTitle,releaseDir});
      if(result.sha256!==c.smoke.sha256)fail('Production smoke hash changed');
      await record(c.smoke.evidencePath,'production-smoke','verifiedAtUtc');return result;
    })();

    let localPromise,previewPromise,manifestPromise;
    const manifest=()=>manifestPromise??=record(join(runDir,'candidate-manifest.json'),'candidate-manifest');
    const local=()=>localPromise??=(async()=>{
      const c=await ctx(),summary=await record(join(runDir,'summary.json'),'candidate-summary');
      const verification=await record(join(runDir,'local-verification.json'),'local-verification');
      await reconcileManagedSummary(artifacts,summary,c.plan,workflow,verification);
      if(workflow.noChanges){
        const zero=await record(join(runDir,'zero-change-verification.json'),'zero-change-verification');
        validatePreflightReport(zero,workflow.productionVersion);
      }
      return verification;
    })();
    const preview=()=>previewPromise??=(async()=>{
      const c=await ctx(),u=await uploaded();
      const result=await validateManagedPreviewEvidence({releaseDir,plan:c.plan,workflow,uploaded:u});
      await record(u.state.previewSmokeEvidencePath,'preview-smoke','verifiedAtUtc');
      return result;
    })();
    const validators={
      'candidate-identity':async()=>checkResult(),
      'package-integrity':async()=>{await manifest();return checkResult();},
      'baseline-integrity':async()=>{await ctx();return checkResult();},
      'ownership-authority':async()=>{
        if(historical){
          const authorityPaths=['tools/route-page-ownership.mjs',...['route-ownership-authority.json','route-ownership-authority.sig',
            'route-ownership-provenance.json','route-ownership-snapshot.json','route-ownership-owner-public-key.pem'].map(n=>'tools/deployment-preflight/'+n)];
          for(const path of authorityPaths){
            const bound=prep.inputs.tooling.files.find(f=>f.path===path);
            if(!bound||sha(await session.read(join(REPO,...path.split('/'))))!==bound.sha256)
              return checkResult('UNAVAILABLE');
          }
        }
        const authority=await verifyProductionRouteOwnership(REPO);
        if(!authority)fail('Ownership authority could not be verified');
        return checkResult();
      },
      'tooling-integrity':async()=>{
        if(historical&&(!Array.isArray(prep.inputs.tooling?.files)||identityHash(prep.inputs.tooling.files)!==prep.inputs.tooling.filesSha256))
          fail('Historical tooling identity is incomplete');
        return checkResult();
      },
      'source-integrity':async()=>{await ctx();return checkResult();},
      'local-tests':async()=>{await local();return checkResult();},
      'production-preflight':async()=>await livePreflight()?checkResult('PASS','live-get'):checkResult('UNAVAILABLE'),
      'account-binding':async()=>await livePreflight()?checkResult('PASS','live-get'):checkResult('UNAVAILABLE'),
      'uploaded-version':async()=>{
        const e=await uploadedEvidence(),u=await uploaded();
        if(!e)return checkResult('UNAVAILABLE');
        if(e.versionId!==u.baseState.versionId||!e.scriptEtag||!e.compatibilityDate||!Array.isArray(e.bindings))
          fail('Uploaded version evidence is inconsistent');
        return checkResult(e.status==='MISMATCH'?'FAIL':'PASS',live?'live-get':'retained');
      },
      'uploaded-configuration':async()=>{
        const e=await uploadedEvidence();
        if(!e||e.status==='INCOMPLETE')return checkResult('UNAVAILABLE');
        return checkResult(e.status==='PASS'?'PASS':'FAIL',live?'live-get':'retained');
      },
      'release-state-reconciliation':async()=>checkResult('UNAVAILABLE'),
      'live-uploaded-version':async()=>{
        const e=await uploadedEvidence();
        if(!live||!e||e.status==='INCOMPLETE')return checkResult('UNAVAILABLE');
        return checkResult(e.status==='PASS'?'PASS':'FAIL','live-get');
      },
      'release-plan-binding':async()=>{
        const {plan}=await ctx(),u=await uploaded();
        if(u.baseState.releasePlanSha256!==plan.releasePlanSha256)fail('Release plan differs');
        return checkResult();
      },
      'protected-preview':async()=>{await preview();return checkResult();},
      'smoke-evidence':async()=>{await preview();return checkResult();},
      'post-promotion-state':async()=>{
        const p=await post(),u=await uploaded(),{plan}=await ctx();
        for(const name of ['promotion-authorization.json','wrangler-promotion-output.json'])
          await record(join(releaseDir,name),'retained-'+name);
        await verifyPromotionProvenanceForCheck({plan,postState:p,uploaded:u,releaseDir});
        if(p.versionId!==u.baseState.versionId||p.releasePlanSha256!==plan.releasePlanSha256||
          p.productionVersionBeforeUpload!==plan.productionVersion||!p.productionDeploymentIdAfterPromotion)
          fail('Promotion does not bind the uploaded candidate');
        return checkResult();
      },
      'production-live':async()=>await productionEvidence()?checkResult('PASS',historical?'retained':'live-get'):checkResult('UNAVAILABLE'),
      'rollback-evidence':async()=>{
        const evidence=await productionEvidence(),{plan}=await ctx(),state=await post();
        if(!evidence)return checkResult('UNAVAILABLE');
        const rollback=evidence.api_evidence?.find(e=>e.endpoint?.endsWith('/versions/'+state.productionVersionBeforeUpload));
        if(state.productionVersionBeforeUpload!==plan.productionVersion||rollback?.http_status!==200||
          rollback.success!==true||rollback.result?.id?.value!==plan.productionVersion)fail('Rollback identity evidence is incomplete');
        return checkResult('PASS',historical?'retained':'live-get');
      },
      'production-confirmation':async()=>{await confirmation();return checkResult();},
      'production-smoke':async()=>{await smoke();return checkResult();},
      'public-byte-checks':async()=>{
        const {plan}=await ctx(),m=await manifest();
        const b=await liveBundle();
        if(b?.publicBytes){
          const value=await record(b.publicBytes.path,'live-public-bytes','verifiedAtUtc');
          checkFreshTimestamp(value.verifiedAtUtc);validatePublicCheckRecord(value,plan,m);
          return checkResult('PASS','live-get');
        }
        const c=await confirmation();validatePublicCheckRecord(c.publicBytes,plan,m);return checkResult();
      },
      'rollback-availability':async()=>{
        const e=postStages.includes(stage)?await productionEvidence():await livePreflight();
        return e?checkResult('PASS','live-get'):checkResult('UNAVAILABLE');
      },
      'baseline-acceptance':async()=>{
        const {plan,workflow}=await ctx(),p=await post(),close=await record(join(runDir,'release-closeout.json'),'release-closeout');
        const selected=historical?await historicalAcceptedSelection(deploymentRoot,close,session,workflow.selection.path):await readAcceptedSelection(workflow.selection.path);
        const baseline=await record(selected.baselinePath,'selected-production-baseline');
        if(selected.workerVersion!==p.versionId||baseline.package?.linked_version_id!==p.versionId||
          baseline.production_evidence?.retained_release?.manifest?.sha256!==plan.candidateManifestSha256)
          fail('Selected baseline does not bind this release');
        return checkResult();
      },
      'closeout-record':async()=>{
        const c=await record(join(runDir,'release-closeout.json'),'release-closeout','closedAtUtc');
        const p=await post(),{plan,workflow}=await ctx(),selected=historical?await historicalAcceptedSelection(deploymentRoot,c,session,workflow.selection.path):await readAcceptedSelection(workflow.selection.path);
        if(c.schema!=='pcm-release-closeout/v1'||c.status!=='FULLY_VERIFIED_AND_CLOSED'||c.fullyVerifiedAndClosed!==true||
          c.versionId!==p.versionId||c.deploymentId!==p.productionDeploymentIdAfterPromotion||c.trafficPercentage!==100||
          c.candidateManifestSha256!==plan.candidateManifestSha256||c.baselineSelectionSha256!==(historical?selected.baselineSelectionSha256:sha(await session.read(workflow.selection.path)))||
          c.baselineSha256!==sha(await readFile(selected.baselinePath)))fail('Closeout record does not bind the accepted baseline');
        return checkResult();
      },
      'rollback-record':async()=>{
        const c=await record(join(releaseDir,'release-state-post-rollback.json'),'rollback-state'),{plan}=await ctx();
        const u=await uploaded();
        if(c.schema!=='pcm-guarded-release-state/v1'||c.stage!=='ROLLED_BACK_VERIFIED'||c.postRollbackTrafficVerified!==true||
          c.candidateManifestSha256!==plan.candidateManifestSha256||c.releasePlanSha256!==plan.releasePlanSha256||
          c.versionId!==u.baseState.versionId||c.rollbackVersion!==plan.productionVersion||
          c.rollbackAuthorizationSha256!==sha(await session.read(join(releaseDir,'rollback-authorization.json'))))
          fail('Rollback record does not bind the verified release');
        const auth=await record(join(releaseDir,'rollback-authorization.json'),'retained-rollback-authorization');
        const before=await record(join(releaseDir,'pre-rollback-verification.json'),'retained-pre-rollback','verified_at_utc');
        const evidence=await record(join(releaseDir,'post-rollback-verification.json'),'retained-rollback-verification','verified_at_utc');
        const output=await record(join(releaseDir,'wrangler-rollback-output.json'),'retained-rollback-output');
        const uploadedVersion=await uploadedEvidence();
        await verifyRollbackProvenanceForCheck({plan,uploaded:u,releaseDir,settings:baseline.expected_settings,uploadedVersion});
        return checkResult();
      }
    };
    const checks=await evaluateChecks(stage,validators,{live});
    const limitations=[];
    if(checks.find(c=>c.id==='local-tests')?.outcome==='PASS'){
      const {plan}=await ctx();
      const accepted=plan?.acceptedLimitations??baselineAcceptedLimitations(JSON.parse((await session.read(paths.baseline)).toString('utf8')));
      for(const item of accepted??[])if(typeof item==='string')limitations.push(item);
      if(limitations.includes('historical-asset-inventory-owner-attested'))
        checks.push(makeCheck('historical-asset-inventory','INAPPLICABLE',{mandatory:false,
          justification:'historical-asset-inventory-owner-attested'}));
    }
    await dependencies.beforeFinalValidation?.(); // isolated mutation-test injection
    if(!historical){
      const finalTooling=await verifyTrackedCheckout(REPO,{requireDependencies:true});
      if(identityHash(finalTooling)!==identityHash(currentTooling))fail('Tooling or Git identity changed during verification');
      if(sourceTree&&identityHash(await verifyTrackedCheckout(source.path,{requireDependencies:true}))!==identityHash(sourceTree))
        fail('Source or dependency identity changed during verification');
    }
    await session.stable();
    if(!await controlReady())return controlBlocked();
    const report=buildReport({candidateId,preparationId,stage,checks,limitations,evidence:session.references(),live,
      currentEligibilityAllowed:!historical,identityContext:{boundBaselineVersion:prep.inputs.selection.workerVersion,
        currentBaselineVersion:selected?.workerVersion??null,currentToolingMatches:toolingCurrent}});
    if(historical)report.historicalValidity=report.result.startsWith('PASS')?'VALID':report.result==='FAIL'||report.result==='BLOCKED'?'FAILED':'INCOMPLETE';
    return {format,report};
  }catch(error){
    return blockedReport();
  }
}

// Authoritative entry points share the environment-wide operation boundary.
export async function recoverPostPromotionWorkflow(options, dependencies = {}) {
  return protectOperation({ kind: 'PROMOTION_RECOVER', releaseDir: join(options.runDir, 'release'), identity: {} , expectedCandidateId: options.expectedCandidateId ?? null }, () => recoverPostPromotionWorkflowUnprotected(options, dependencies));
}
export async function archiveExpiredPromotionAuthorization(options, dependencies = {}) {
  return protectOperation({ kind: 'AUTH_ARCHIVE', releaseDir: join(options.runDir, 'release'), identity: {expectedSha256: options.expectedSha256 ?? null} , expectedCandidateId: options.expectedCandidateId ?? null }, () => archiveExpiredPromotionAuthorizationUnprotected(options, dependencies));
}
export async function bindIndependentSourceRoot(options, dependencies = {}) {
  return protectOperation({ kind: 'SOURCE_BIND', releaseDir: join(options.runDir, 'release'), identity: {sourceRoot:options.sourceRoot??null,sourceCommit:options.approvedSourceCommit??null,sourceBranch:options.approvedSourceBranch??null} , expectedCandidateId: options.expectedCandidateId ?? null }, () => bindIndependentSourceRootUnprotected(options, dependencies));
}
export async function bindToolingRootSuccessor(options, dependencies = {}) {
  return protectOperation({ kind: 'TOOLING_SUCCESSOR', releaseDir: join(options.runDir, 'release'), identity: {approver:options.approver??null,approvalSha256:typeof options.approvalText==='string'?sha(Buffer.from(options.approvalText)):null} , expectedCandidateId: options.expectedCandidateId ?? null }, () => bindToolingRootSuccessorUnprotected(options, dependencies));
}
export async function confirmWorkflow(options, dependencies = {}) {
  return protectOperation({ kind: 'CONFIRM', releaseDir: join(options.runDir, 'release'), identityEvidencePath:options.evidencePath, identity: {} , expectedCandidateId: options.expectedCandidateId ?? null }, () => confirmWorkflowUnprotected(options, dependencies));
}
export async function closeoutWorkflow(options, dependencies = {}) {
  return protectOperation({ kind: 'CLOSEOUT', releaseDir: join(options.runDir, 'release'), identityEvidencePath:options.exceptionEvidencePath, identity: {} , expectedCandidateId: options.expectedCandidateId ?? null }, () => closeoutWorkflowUnprotected(options, dependencies));
}

async function runManagedCandidateAction(action,args,dependencies={}) {
  const candidateId=args['--candidate-id'],deploymentRoot=dependencies.deploymentRoot??defaultDeploymentRoot();
  if(!/^cand-[a-f0-9]{64}$/.test(candidateId??''))fail('Consequential actions require a full candidate identity');
  if(['preview-candidate','confirm-candidate'].includes(action)&&!isAbsolute(args['--evidence']??''))fail('An explicit absolute evidence path is required');
  if(action==='accept-candidate-baseline'&&!/^\d{4}-\d{2}-\d{2}$/.test(args['--review-by']??''))fail('An explicit review-by date is required');
  const root=await phase6Root(deploymentRoot),row=resolveUniqueIdentity(candidateId,await listPreparationRoots(root));
  const checked=await inspectManagedRow(row);
  const eligible={
    'upload-approved':['PREPARED_FOR_REVIEW'],
    'preview-candidate':['UPLOADED_VERIFIED_NOT_PROMOTED','UPLOADED_INCOMPLETE_NOT_PROMOTED','PREVIEW_VERIFIED_NOT_PROMOTED'],
    'promote-approved':['PREVIEW_VERIFIED_NOT_PROMOTED'],
    'confirm-candidate':['PROMOTED_VERIFIED'],
    'accept-candidate-baseline':['PRODUCTION_CONFIRMED_BASELINE_PENDING'],
    'close-candidate':['PRODUCTION_CONFIRMED_BASELINE_PENDING']
  };
  if(!eligible[action]?.includes(checked.status))fail('Candidate is not eligible for '+action+': '+checked.status);
  const runDir=row.runDir,releaseDir=join(runDir,'release'),expectedCandidateId=candidateId;
  if(action==='upload-approved')return uploadWithOwnerConfirmation({runDir,expectedCandidateId},dependencies);
  if(action==='preview-candidate')return previewWorkflow({runDir,expectedCandidateId,evidencePath:args['--evidence'],expectedHomepageTitle:args['--expected-homepage-title']});
  if(action==='promote-approved')return promoteWithOwnerConfirmation({runDir,expectedCandidateId},dependencies);
  if(action==='confirm-candidate')return confirmWorkflow({runDir,expectedCandidateId,evidencePath:args['--evidence']},dependencies);
  if(action==='close-candidate')return closeoutWorkflow({runDir,expectedCandidateId},dependencies);
  const confirmed=await load(join(runDir,'production-confirmed.json')),plan=checked.plan;
  if(!confirmed.productionSmokeEvidence?.path||!confirmed.workerVerificationEvidence?.path||!confirmed.baselineDraft?.baseline?.path)
    fail('Retained confirmation references are required; use the reviewed legacy procedure for older records');
  const draftDir=join(runDir,'new-baseline-draft'),baselinePath=join(draftDir,'baseline.DRAFT.json');
  const baselineBytes=await readFile(baselinePath),baseline=JSON.parse(baselineBytes),baselineSha256=sha(baselineBytes);
  if(baselineSha256!==confirmed.baselineDraft.baseline.sha256)fail('Baseline draft changed');
  const selectionPath=join(deploymentRoot,'current-selection.json'),selected=await readAcceptedSelection(selectionPath);
  if(selected.workerVersion!==plan.productionVersion)fail('Predecessor selection changed; use close-candidate if this exact baseline was already accepted');
  const post=await readPostPromotionState(releaseDir),smokeRef=await ref(confirmed.productionSmokeEvidence.path);
  if(smokeRef.sha256!==confirmed.productionSmokeEvidence.sha256)fail('Production smoke evidence changed');
  if(!process.stdin.isTTY||!process.stdout.isTTY)fail('Baseline acceptance requires an interactive owner terminal');
  const phrase=baselineApprovalPhraseForDraft({version:baseline.worker.active_version,baselineSha256,baseline});
  console.log('Decision requested: accept verified production baseline for '+candidateId);
  console.log('Version: '+baseline.worker.active_version+'; deployment: '+post.state.productionDeploymentIdAfterPromotion);
  console.log('Baseline SHA-256: '+baselineSha256+'; predecessor: '+plan.productionVersion);
  console.log('Risk: '+checked.summary.riskClassification+'; changed paths: '+plan.approvedChanges.map(c=>c.path).join(', '));
  console.log('Limitations: '+(baselineAcceptedLimitations(baseline).join(', ')||'none'));
  console.log('Review by: '+args['--review-by']+'; this also permits administrative closeout after readback.');
  const rl=createInterface({input:process.stdin,output:process.stdout});let approvalPhrase,approver;
  try{console.log('Type exactly: '+phrase);approvalPhrase=await rl.question('Approval: ');approver=await rl.question('Business owner name: ');}finally{rl.close();}
  if(approvalPhrase!==phrase||approver!=='Edward Kita')fail('Exact business-owner approval was not supplied');
  const options={draftDir,selectionPath,expectedCurrentVersion:plan.productionVersion,
    outputDir:join(deploymentRoot,'accepted','phase8-'+candidateId),baselineSha256,manifestSha256:plan.candidateManifestSha256,
    releasePlanPath:join(releaseDir,'release-plan.json'),releasePlanSha256:plan.releasePlanSha256,releaseStatePath:post.path,
    confirmationEvidencePath:smokeRef.path,confirmationSha256:smokeRef.sha256,
    verificationEvidenceSha256:baseline.production_evidence.verification.sha256,
    approver,approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),
    reviewBy:args['--review-by'],approvalPhrase,expectedCandidateId};
  return protectOperation({kind:'BASELINE_FINALIZE',releaseDir,selectionPath,expectedCandidateId,
    identity:{baselineSha256,outputDir:options.outputDir,manifestSha256:plan.candidateManifestSha256,confirmationSha256:smokeRef.sha256,approver,reviewBy:args['--review-by'],approvalSha256:sha(Buffer.from(approvalPhrase))}},async()=>{
      const acceptance=await acceptProductionBaseline(options);
      const closeout=await closeoutWorkflow({runDir,expectedCandidateId});
      return {status:closeout.status,acceptance,closeout};
    });
}
