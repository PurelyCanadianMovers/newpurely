// Synthetic evidence builder for mocked tests only. Never used by the CLI.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {pageIdentity, browserCheckAssignments, deriveSmokePolicy, evidenceAssertionPolicySha256, expectedPreviewCheckpointIds} from './smoke-evidence.mjs';
import {deriveManusRetirementRoutePolicy} from './manus-retirement-route-policy.mjs';
import {EVIDENCE_FRESHNESS_POLICY} from './evidence-freshness-policy.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function writeMockSmoke(releaseDir,phase='preview',patch={}) {
  const plan=JSON.parse(await readFile(join(releaseDir,'release-plan.json'),'utf8'));
  const statePath=phase==='preview'
    ? await readFile(join(releaseDir,'release-state-revalidated.json')).then(()=>join(releaseDir,'release-state-revalidated.json'),()=>join(releaseDir,'release-state.json'))
    : join(releaseDir,'release-state-post-promotion.json');
  const stateBytes=await readFile(statePath),state=JSON.parse(stateBytes.toString('utf8'));
  const origin=phase==='preview'?new URL(state.previewUrl).origin:'https://purelycanadianmovers.com';
  const dir=join(releaseDir,'synthetic-smoke-'+randomUUID());await mkdir(dir);
  const probes=[];
  for(const path of new Set([...plan.smokeRequirements.routes,...plan.approvedChanges.filter(c=>c.path.startsWith('site-copy/')).map(c=>'/'+c.path.slice(10))])){
    const file=path==='/'?'index.html':path.endsWith('/')?path.slice(1)+'index.html':path.slice(1);
    const body=await readFile(join(plan.candidatePackage,'site-copy',file)).catch(()=>Buffer.from('<html><head><title>Synthetic route</title></head><body><h1>Synthetic route</h1></body></html>'));
    const probe={path,url:origin+path,status:200,redirected:false,cloudflareAccessLogin:false,bodyBase64:body.toString('base64')};
    if(phase==='production'){const bodyHash=sha(body);Object.assign(probe,{bodySha256:bodyHash,rawResponseSha256:bodyHash,comparisonBodySha256:bodyHash,cloudflareInsightsBeaconApplied:false});}
    probes.push(probe);
  }
  const checks=[];
  const observedAt=new Date().toISOString(),browserEnvironment={browser:'SYNTHETIC TEST',version:'fixture-v2',platform:'mock'},proofPath=join(dir,'SYNTHETIC-no-browser-or-delivery.txt');
  const proof=Buffer.from('SYNTHETIC ONLY: no browser session, submission, callback, or email was executed.');await writeFile(proofPath,proof);
  const refs=[{path:proofPath,sha256:sha(proof)}];
  for(const name of plan.smokeRequirements.checks){const c={name,status:'PASS'};if(name!=='http'){
    const a={kind:name,versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,origin,status:'PASS',tests:[{name:'Synthetic fixture',status:'PASS'}],routes:plan.smokeRequirements.routes,browserInteractionPerformed:true,endToEndDeliveryConfirmed:true,deliveryReference:'SYNTHETIC_NO_DELIVERY_SENT',deliveryConfirmedAtUtc:new Date().toISOString()};
    Object.assign(a,{verifiedAtUtc:observedAt,browserEnvironment,evidenceFiles:refs,deliveryReceipts:refs,requestSubmitted:true,expectedResponseObserved:true});
    a.tests=a.tests.map(t=>({...t,versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,url:origin+'/',verifiedAtUtc:observedAt,browserEnvironment,evidenceFiles:refs}));
    if(name==='browser')a.tests=plan.smokeRequirements.routes.flatMap(route=>{
      const expected=pageIdentity(Buffer.from(probes.find(p=>p.path===route).bodyBase64,'base64').toString());
      return plan.smokeRequirements.browserChecks.map(check=>{const slug=/\/([a-z-]+)-to-([a-z-]+)-movers\/$/i.exec(route),from=slug?`${slug[1].replaceAll('-',' ')}, AB`:'Test origin',to=slug?`${slug[2].replaceAll('-',' ')}, QC`:'Test destination',homeSize='2 bedroom',url=`${origin}/contact/?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&homeSize=${encodeURIComponent(homeSize)}`,required=!['/','/local/','/surrey/'].includes(route),validity=[{name:'from',valid:true,required,valueMissing:false,willValidate:true}];return {name:check,route,url:origin+route,status:'PASS',versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,verifiedAtUtc:observedAt,browserEnvironment,evidenceFiles:refs,actual:check==='page-title'?expected.title:check==='page-h1'?expected.h1:undefined,changedContentObserved:true,observedHref:plan.smokeRequirements.riskAssessment?.content?.href,observedLabel:plan.smokeRequirements.riskAssessment?.content?.label,observedText:plan.smokeRequirements.riskAssessment?.content?.after,navigationSucceeded:true,destinationUrl:origin+'/',interactionPerformed:true,validationObserved:true,validationMethod:'HTMLFormElement.checkValidity',validationResult:true,requiredControlCount:required?1:0,nativeValidityObserved:validity,validationControlEvidence:validity,getHandoffObserved:true,formValues:{from,to,homeSize},handoff:{method:'GET',actionUrl:origin+'/contact/',requestUrl:url,responseUrl:url,responseStatus:200},opened:true,textInputAccepted:true,viewport:{width:check==='mobile-layout'?390:1280,height:900},blockingDefects:[],materialErrors:[]};});
    });
    if(name==='worker-redirect'){
      const redirectRefs=[];
      const redirectRows=plan.workflow?.redirectChecks??[];
      a.tests=await Promise.all(redirectRows.map(async item=>{
        const sourcePath=item.sourcePath,expectedSearch='?pcm_probe=1&repeat=a&repeat=b&encoded=%2F';
        const proof={sourcePath,destinationPath:item.destinationPath,status:301,location:`https://purelycanadianmovers.com${item.destinationPath}${expectedSearch}`,expectedSearch,passed:true};
        const path=join(dir,'redirect-proof-'+Buffer.from(sourcePath).toString('hex')+'.json'),bytes=Buffer.from(JSON.stringify(proof));
        await writeFile(path,bytes);const proofRef={path,sha256:sha(bytes)};redirectRefs.push(proofRef);return {name:'worker-redirect',sourcePath,destinationPath:item.destinationPath,status:'PASS',versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,url:origin+sourcePath,verifiedAtUtc:observedAt,browserEnvironment,evidenceFiles:[proofRef],observedAtUtc:observedAt};
      }));
      a.evidenceFiles=redirectRefs;
    }
    if(name==='submission')a.tests=plan.smokeRequirements.routes.map(route=>{const slug=/\/([a-z-]+)-to-([a-z-]+)-movers\/$/i.exec(route),from=slug?`${slug[1].replaceAll('-',' ')}, AB`:'Test origin',to=slug?`${slug[2].replaceAll('-',' ')}, QC`:'Test destination',homeSize='2 bedroom',url=`${origin}/contact/?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&homeSize=${encodeURIComponent(homeSize)}`;return {name:'estimate-get-handoff',route,url:origin+route,status:'PASS',method:'GET',expectedResponseObserved:true,versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,verifiedAtUtc:observedAt,browserEnvironment,evidenceFiles:refs,formValues:{from,to,homeSize},handoff:{method:'GET',actionUrl:origin+'/contact/',requestUrl:url,responseUrl:url,responseStatus:200}};});
    const bytes=Buffer.from(JSON.stringify(a));const path=join(dir,name+'.json');await writeFile(path,bytes);c.artifact={path,sha256:sha(bytes)};
  }checks.push(c);}
  const manifest=JSON.parse(await readFile(plan.candidateManifestPath,'utf8'));
  const routePolicy=await deriveManusRetirementRoutePolicy(plan,{manifest,origin});
  const policy=await deriveSmokePolicy(plan,plan.workflow?.owners);
  const browserPolicy=routePolicy.enabled?{...policy,routes:routePolicy.browserRoutes}:policy;
  const assignments=browserCheckAssignments(plan,browserPolicy,plan.workflow?.owners);
  const expectedHttpPaths=[...new Set([...(routePolicy.enabled?routePolicy.httpRoutes:assignments.routes),...plan.approvedChanges.filter(change=>change.path.startsWith('site-copy/')&&change.path!=='site-copy/_redirects').map(change=>'/'+change.path.slice(10))])];
  const checkpointContext={phase,worker:'newpurely',versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,releaseStatePath:statePath,releaseStateSha256:sha(stateBytes),releasePlanSha256:plan.releasePlanSha256,origin};
  const checkpointRecords={};
  for(const id of expectedPreviewCheckpointIds({expectedHttpPaths,assignments,plan})){
    const http=id.startsWith('http:'),redirect=id.startsWith('worker-redirect:');
    const lastColon=id.lastIndexOf(':'),route=http?id.slice('http:'.length):redirect?id.slice('worker-redirect:'.length):id.slice('browser:'.length,lastColon),suffix=http||redirect?'network':id.slice(lastColon+1);
    const record={schema:'pcm-guarded-preview-checkpoints/v1',id,scope:{route,viewport:suffix==='network'?'network':suffix==='mobile-layout'?'390x844':'1440x900'},status:'PASS',completedAtUtc:observedAt,result:{fixture:true},evidenceFiles:[]};
    record.recordSha256=sha(Buffer.from(JSON.stringify(record,null,2)+'\n'));
    checkpointRecords[id]=record;
  }
  const checkpointDocument={schema:'pcm-guarded-preview-checkpoints/v1',context:checkpointContext,records:checkpointRecords};
  const checkpointBytes=Buffer.from(JSON.stringify(checkpointDocument,null,2)+'\n');
  await writeFile(join(dir,'preview-checkpoints.json'),checkpointBytes);
  const freshnessPolicy={id:EVIDENCE_FRESHNESS_POLICY.id,checkpointStoreSha256:sha(checkpointBytes),collectionStartedAtUtc:observedAt,collectionCompletedAtUtc:observedAt,assertionPolicySha256:evidenceAssertionPolicySha256({policy:browserPolicy,assignments,expectedHttpPaths,routePolicy,plan})};
  const doc={schema:'pcm-release-smoke/v1',phase,worker:'newpurely',versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,riskClassification:plan.smokeRequirements.classification??'HIGH-RISK FUNCTIONAL',origin,verifiedAtUtc:observedAt,probes,checks,freshnessPolicy,...patch};
  const path=join(dir,'evidence.json');await writeFile(path,JSON.stringify(doc));return path;
}
