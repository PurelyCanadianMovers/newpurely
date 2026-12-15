import { protectOperation, markOperationEffect } from './operation-coordinator.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, rename,lstat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, relative, sep, join } from 'node:path';
import {parse} from 'parse5';
import {routeOwnershipByUrl} from './route-ownership.mjs';
import {deriveManusRetirementRoutePolicy, validateRedirectProbeRecord, validateExactHttpProbeCoverage} from './manus-retirement-route-policy.mjs';
import {HERO_IMAGE_REPAIR_RELEASE_TYPE, HERO_IMAGE_REPAIR_POLICY, assessHeroImageReferenceRepair} from './image-reference-repair-eligibility.mjs';
import { openPreviewCheckpointStore } from './preview-checkpoints.mjs';
import { EVIDENCE_FRESHNESS_POLICY, evaluateEvidenceFreshness, assertArtifactWithinEvidenceWindow } from './evidence-freshness-policy.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
const fail = s => { throw Error(s); };
export const APPROVED_HOMEPAGE_BROWSER_TITLE = 'Professional Movers Vancouver BC | Purely Canadian Movers';
const OUTDATED_HOMEPAGE_BROWSER_TITLE = 'Vancouver Movers | Local & Long-Distance Moving';
const TORONTO_PRIMARY_ROUTE = '/toronto-long-distance-movers/';
const TORONTO_STATIC_TITLE = 'Toronto Long-Distance Movers';
const HALIFAX_PRIMARY_ROUTE = '/halifax-long-distance-movers/';
const HALIFAX_STATIC_TITLE = 'Halifax Long-Distance Movers | Cross-Canada Moving';
const HALIFAX_RUNTIME_BASE_TITLE = 'Long-Distance Movers Halifax NS | Coast-to-Coast Moving Services';
const OTTAWA_PRIMARY_ROUTE = '/ottawa-long-distance-movers/';
const OTTAWA_STATIC_TITLE = 'Ottawa Long-Distance Movers | Cross-Canada Moving';
const OTTAWA_RUNTIME_TITLE = 'Long Distance Movers To & From Ottawa | Purely Canadian Movers';
const MONTREAL_PRIMARY_ROUTE = '/montreal-long-distance-movers/';
const MONTREAL_STATIC_TITLE = 'Long Distance Movers To & From Montreal | Purely Canadian Movers | Purely Canadian Movers';
const MONTREAL_RUNTIME_TITLE = 'Long Distance Movers To & From Montreal | Purely Canadian Movers';
const EDMONTON_PRIMARY_ROUTE = '/edmonton-long-distance-movers/';
const EDMONTON_STATIC_TITLE = 'Long-Distance Movers Edmonton AB | Cross-Canada Moving Services | Purely Canadian Movers';
const EDMONTON_RUNTIME_TITLE = 'Edmonton Long-Distance Movers | Cross-Canada Moving';
const PCM_RUNTIME_TITLE_SUFFIX = ' | Purely Canadian Movers';
export function expectedPageTitle(route, candidateTitle, explicitHomepageTitle) {
  // The retained Toronto HTML has the exact static title below. Its accepted,
  // byte-identical application bundle renders that title with the site-name
  // suffix through pcmCanonicalTitle, so compare against that exact runtime title.
  if (route === TORONTO_PRIMARY_ROUTE && candidateTitle === TORONTO_STATIC_TITLE) {
    return `${candidateTitle}${PCM_RUNTIME_TITLE_SUFFIX}`;
  }
  // The accepted Halifax HTML is intentionally static, while its verified
  // application bundle sets this exact route title and pcmCanonicalTitle adds
  // the site-name suffix at runtime. Keep the mapping route- and source-title
  // specific so all other route titles continue to match their HTML exactly.
  if (route === HALIFAX_PRIMARY_ROUTE && candidateTitle === HALIFAX_STATIC_TITLE) {
    return `${HALIFAX_RUNTIME_BASE_TITLE}${PCM_RUNTIME_TITLE_SUFFIX}`;
  }
  // The accepted Ottawa HTML is a static shell whose byte-matched application
  // bundle renders the title from OttawaLongDistance.tsx at runtime. Keep this
  // mapping exact to both route and static title; other routes stay strict.
  if (route === OTTAWA_PRIMARY_ROUTE && candidateTitle === OTTAWA_STATIC_TITLE) {
    return OTTAWA_RUNTIME_TITLE;
  }
  // The accepted Montreal hub HTML contains a duplicated static site-name
  // suffix; the verified runtime title is set by the byte-matched bundle.
  // Keep this exact to the route and accepted static title.
  if (route === MONTREAL_PRIMARY_ROUTE && candidateTitle === MONTREAL_STATIC_TITLE) {
    return MONTREAL_RUNTIME_TITLE;
  }
  // The accepted Edmonton candidate has a static HTML title while the
  // byte-matched conversion-boost runtime applies this exact route override.
  // Keep the mapping exact to both route and static source title.
  if (route === EDMONTON_PRIMARY_ROUTE && candidateTitle === EDMONTON_STATIC_TITLE) {
    return EDMONTON_RUNTIME_TITLE;
  }
  if (route !== '/') return candidateTitle;
  if (typeof explicitHomepageTitle === 'string' && explicitHomepageTitle.trim()) return explicitHomepageTitle.trim();
  return candidateTitle === OUTDATED_HOMEPAGE_BROWSER_TITLE ? APPROVED_HOMEPAGE_BROWSER_TITLE : candidateTitle;
}
export function isValidNavigationDestination(destinationUrl, origin) {
  let expectedOrigin;
  try { expectedOrigin = new URL(origin).origin; } catch { return false; }
  if (typeof destinationUrl === 'string') {
    if (!destinationUrl.startsWith(`${expectedOrigin}/`)) return false;
    try { return new URL(destinationUrl).origin === expectedOrigin; } catch { return false; }
  }
  if (!destinationUrl || typeof destinationUrl !== 'object' || Array.isArray(destinationUrl)) return false;
  if (destinationUrl.origin !== expectedOrigin || typeof destinationUrl.path !== 'string'
      || !destinationUrl.path.startsWith('/') || destinationUrl.path.startsWith('//')
      || typeof destinationUrl.hasQuery !== 'boolean' || destinationUrl.hasFragment !== false) return false;
  try {
    const parsed = new URL(`${destinationUrl.origin}${destinationUrl.path}`);
    return parsed.origin === expectedOrigin && parsed.pathname === destinationUrl.path
      && !parsed.search && !parsed.hash && !parsed.username && !parsed.password;
  } catch { return false; }
}
export const CLOUDFLARE_INSIGHTS_BEACON = Buffer.from('<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d87301792088814092" integrity="sha512-UKNk8GbxkABxKcXYuLkO16EleLGUkcvJWtpSNmExE0Too3ZaFAxTscNWEc1OdAv5/BikHawapSCaiD2XCmp+Bw==" data-cf-beacon=\'{"version":"2024.11.0","token":"f97618e89b40439eb3ae1eead9a6e89d","r":1,"spa":2}\' crossorigin="anonymous"></script>\n');
const HTML_CLOSE_BODY = Buffer.from('</body>');
export function verifyProductionHtml(body, expectedSha256, isHtml = true) {
  if (!Buffer.isBuffer(body) || !body.length) fail('Production response body is missing');
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256 ?? '')) fail('Approved production HTML hash is invalid');
  const rawResponseSha256 = hash(body);
  let normalized = body, cloudflareInsightsBeaconApplied = false;
  if (isHtml) {
    const first = body.indexOf(CLOUDFLARE_INSIGHTS_BEACON);
    if (first >= 0) {
      if (body.indexOf(CLOUDFLARE_INSIGHTS_BEACON, first + 1) >= 0) fail('Production HTML contains multiple Cloudflare Insights beacon insertions');
      const closingBody = body.indexOf(HTML_CLOSE_BODY);
      if (closingBody < 0 || closingBody !== body.lastIndexOf(HTML_CLOSE_BODY)
          || first + CLOUDFLARE_INSIGHTS_BEACON.length !== closingBody) fail('Cloudflare Insights beacon is not in the approved position immediately before </body>');
      normalized = Buffer.concat([body.subarray(0, first), body.subarray(first + CLOUDFLARE_INSIGHTS_BEACON.length)]);
      cloudflareInsightsBeaconApplied = true;
    }
  }
  const comparisonSha256 = hash(normalized);
  if (comparisonSha256 !== expectedSha256.toLowerCase()) fail('Production asset bytes differ from approved candidate: response bytes do not match the approved asset after Cloudflare Insights normalization');
  return { rawResponseSha256, comparisonSha256, cloudflareInsightsBeaconApplied, beaconInsertionCount: cloudflareInsightsBeaconApplied ? 1 : 0, normalizedBytes: normalized };
}
export const BROWSER_CHECKS=['page-title','page-h1','navigation','estimate-form','estimate-cta-navigation','chatbot-input','desktop-layout','mobile-layout','console-errors'];
export const LOW_RISK_BROWSER_CHECKS=['page-title','page-h1','changed-content','navigation','desktop-layout','mobile-layout','console-errors'];
const OPTIONAL_ESTIMATE_VALIDATION_ROUTES=new Set(['/','/local/','/surrey/']);
const ROUTE_PREFILLED_GET_ESTIMATE_FORMS=new Map([
  ['/toronto-to-winnipeg-movers/',{from:'Toronto, ON',to:'Winnipeg, MB'}],
  ['/winnipeg-to-toronto-movers/',{from:'Winnipeg, MB',to:'Toronto, ON'}],
  ['/calgary-to-winnipeg-movers/',{from:'Calgary, AB',to:'Winnipeg, MB'}],
  ['/winnipeg-to-calgary-movers/',{from:'Winnipeg, MB',to:'Calgary, AB'}],
  ['/montreal-to-winnipeg-movers/',{from:'Montreal, QC',to:'Winnipeg, MB'}],
  ['/winnipeg-to-montreal-movers/',{from:'Winnipeg, MB',to:'Montreal, QC'}],
]);
function staticEstimateFormProfile(html) {
  const document=parse(html),nodes=[];
  const visit=node=>{if(node.tagName)nodes.push(node);for(const child of node.childNodes??[])visit(child);};visit(document);
  const forms=nodes.filter(node=>node.tagName==='form'&&(node.attrs??[]).some(attr=>attr.name==='class'&&attr.value.split(/\s+/).some(name=>['pcm-estimate','pcm-estimate-form'].includes(name))));
  if(forms.length!==1)return null;
  const form=forms[0],controls=[];
  const visitControls=node=>{
    if(['input','select','textarea'].includes(node.tagName)){
      const attrs=new Map((node.attrs??[]).map(attr=>[attr.name,attr.value]));
      const type=node.tagName==='select'?'select-one':(attrs.get('type')??(node.tagName==='input'?'text':node.tagName)).toLowerCase();
      if(!['hidden','submit','button'].includes(type)){
        let value=attrs.get('value')??'';
        if(node.tagName==='select'){
          const options=[];const collectOptions=child=>{if(child.tagName==='option')options.push(child);for(const nested of child.childNodes??[])collectOptions(nested);};collectOptions(node);
          const first=options[0];if(first)value=(first.attrs??[]).find(attr=>attr.name==='value')?.value??(first.childNodes??[]).map(part=>part.value??'').join('').trim();
        }
        controls.push({name:attrs.get('name')??'',type,required:attrs.has('required'),ariaRequired:attrs.get('aria-required')??null,value});
      }
    }
    for(const child of node.childNodes??[])visitControls(child);
  };
  visitControls(form);
  const attrs=new Map((form.attrs??[]).map(attr=>[attr.name,attr.value]));
  return {action:attrs.get('action')??'',method:(attrs.get('method')??'get').toUpperCase(),controls};
}
async function acceptedBaselineEstimateFormProfile(route, baseline) {
  const assetPath=`site-copy${route}index.html`,record=baseline?.file_hashes?.find(file=>file.path===assetPath);
  if(!record||!baseline?.package?.root){if(ROUTE_PREFILLED_GET_ESTIMATE_FORMS.has(route))fail('Accepted baseline estimate form record is missing');return undefined;}
  const bytes=await readFile(resolve(baseline.package.root,assetPath));
  if(bytes.length!==record.bytes||hash(bytes)!==record.sha256)fail('Accepted baseline estimate form bytes do not match the controlled inventory');
  const html=bytes.toString('utf8'),profile=staticEstimateFormProfile(html);
  if(profile)return profile;
  if(/<form\b[^>]*\bclass\s*=\s*["'][^"']*\bpcm-estimate(?:-form)?\b/i.test(html))fail('Accepted baseline route estimate form is ambiguous');
  const scriptPath='site-copy/assets/conversion-boost.js',scriptRecord=baseline.file_hashes.find(file=>file.path===scriptPath);
  if(!scriptRecord) return undefined;
  const scriptBytes=await readFile(resolve(baseline.package.root,scriptPath));
  if(scriptBytes.length!==scriptRecord.bytes||hash(scriptBytes)!==scriptRecord.sha256)fail('Accepted baseline estimate runtime bytes do not match the controlled inventory');
  const source=scriptBytes.toString('utf8');
  const runtimeContract=source.includes('var CONTACT_URL = "/contact/";')
    &&source.includes("'<form class=\"pcm-estimate-form\" action=\"' +")
    &&source.includes("'\" method=\"get\">' +")
    &&source.includes('form.appendChild(createField("Moving from", createRouteDefaultInput("from"')
    &&source.includes('form.appendChild(createField("Moving to", createRouteDefaultInput("to"')
    &&source.includes('form.appendChild(createField("Home size", createSizeSelect()))')
    &&source.includes('form.appendChild(createField("Move date", createInput("moveDate", "", "date")))')
    &&source.includes('input.type = type || "text";');
  if(!runtimeContract)return undefined;
  return {action:'/contact/',method:'GET',runtimeGenerated:true,controls:[
    {name:'from',type:'text',required:false,ariaRequired:null,value:null},
    {name:'to',type:'text',required:false,ariaRequired:null,value:null},
    {name:'homeSize',type:'select-one',required:false,ariaRequired:null,value:null},
    {name:'moveDate',type:'date',required:false,ariaRequired:null,value:null},
  ]};
}
export function validateEstimateValidationEvidence(route, evidence, { baselineFormProfile, origin } = {}) {
  const validity=evidence?.nativeValidityObserved;
  const controls=evidence?.validationControlEvidence;
  const failEvidence=()=>fail('Estimate native validation evidence is missing or inconsistent');
  if(evidence?.validationObserved!==true||evidence?.validationMethod!=='HTMLFormElement.checkValidity'
      ||typeof evidence.validationResult!=='boolean'||!Array.isArray(validity)||!validity.length
      ||!Array.isArray(controls)||JSON.stringify(validity)!==JSON.stringify(controls)
      ||validity.some(item=>typeof item.name!=='string'||typeof item.valid!=='boolean'||typeof item.required!=='boolean'||typeof item.valueMissing!=='boolean'||typeof item.willValidate!=='boolean')
      ||evidence.requiredControlCount!==validity.filter(item=>item.required).length
      ||evidence.validationResult!==validity.filter(item=>item.willValidate).every(item=>item.valid)) failEvidence();
  const routePrefilled=ROUTE_PREFILLED_GET_ESTIMATE_FORMS.get(route);
  if(routePrefilled){
    const expectedNames=['from','to','homeSize','moveDate'];
    const baselineControls=baselineFormProfile?.controls;
    const actualControls=evidence?.formControls;
    const actionUrl=origin?new URL(baselineFormProfile?.action??'',origin).href:'';
    if(!baselineFormProfile||baselineFormProfile.action!=='/contact/'||baselineFormProfile.method!=='GET'
        ||!Array.isArray(baselineControls)||baselineControls.length!==4
        ||JSON.stringify(baselineControls.map(control=>control.name))!==JSON.stringify(expectedNames)
        ||baselineControls[0].value!==routePrefilled.from||baselineControls[1].value!==routePrefilled.to
        ||!Array.isArray(actualControls)||actualControls.length!==baselineControls.length
        ||evidence.formActionUrl!==actionUrl||evidence.formMethod!=='GET'
        ||evidence.formActionUrl!==origin+'/contact/'
        ||actualControls.some((control,index)=>control.name!==baselineControls[index].name
          ||control.type!==baselineControls[index].type||control.value!==baselineControls[index].value
          ||control.required!==baselineControls[index].required||control.ariaRequired!==baselineControls[index].ariaRequired
          ||control.visible!==true||typeof control.accessibleName!=='string'||!control.accessibleName.trim())
        ||evidence.validationResult!==true||evidence.validationControlEvidence.some((control,index)=>
          control.name!==baselineControls[index].name||control.required!==baselineControls[index].required
          ||control.willValidate!==true||control.valid!==true||control.valueMissing!==false||control.customError!==false)
        ||evidence.valuesPreserved!==true||evidence.submitActivated!==false||evidence.submitAttempts!==0) failEvidence();
    return true;
  }
  if(baselineFormProfile&&evidence.requiredControlCount===0&&Array.isArray(evidence.formControls)){
    const expected=baselineFormProfile.controls,actual=evidence?.formControls;
    const expectedAction=origin?new URL(baselineFormProfile.action??'',origin).href:'';
    if(baselineFormProfile.action!=='/contact/'||baselineFormProfile.method!=='GET'
        ||!Array.isArray(expected)||!expected.length||!Array.isArray(actual)||actual.length!==expected.length||validity.length!==expected.length
        ||evidence.formActionUrl!==expectedAction||evidence.formMethod!=='GET'
        ||expected.some((item,index)=>actual[index]?.name!==item.name||actual[index]?.type!==item.type
          ||actual[index]?.required!==item.required||actual[index]?.ariaRequired!==item.ariaRequired
          ||actual[index]?.visible!==true||typeof actual[index]?.accessibleName!=='string'||!actual[index].accessibleName.trim())
        ||evidence.requiredControlCount!==expected.filter(item=>item.required).length
        ||expected.some((control,index)=>evidence.validationControlEvidence[index].name!==control.name
          ||evidence.validationControlEvidence[index].required!==control.required||evidence.validationControlEvidence[index].willValidate!==true)
        ||evidence.valuesPreserved!==true||evidence.submitActivated!==false||evidence.submitAttempts!==0) failEvidence();
    return true;
  }
  const requiredCount=validity.filter(item=>item.required).length;
  if(OPTIONAL_ESTIMATE_VALIDATION_ROUTES.has(route)?requiredCount!==0:requiredCount===0) failEvidence();
  return true;
}
export function validateEstimateCtaNavigationEvidence(route,evidence,{origin}={}) {
  const reject=()=>fail('Estimate CTA navigation evidence is missing or invalid');
  let href,request,destination;
  try { href=new URL(evidence.href,origin); request=new URL(evidence.requestUrl); destination=new URL(evidence.destinationUrl); } catch { return reject(); }
  if(route!=='/great-canadian-vanlines-agent/'||!origin||typeof evidence.accessibleName!=='string'||!evidence.accessibleName.trim()||!/estimate/i.test(evidence.accessibleName)
    ||evidence.visible!==true||evidence.actionable!==true||evidence.interactionPerformed!==true||evidence.navigationSucceeded!==true
    ||href.origin!==origin||href.pathname!=='/contact/'||href.search||href.hash
    ||request.origin!==origin||request.pathname!=='/contact/'||request.search||request.hash
    ||destination.origin!==origin||destination.pathname!=='/contact/'||destination.search||destination.hash
    ||evidence.requestMethod!=='GET'||evidence.responseStatus!==200||evidence.restoredToRoute!==true
    ||evidence.estimateSubmitted!==false||evidence.customerDataTransmitted!==false) return reject();
  return true;
}
const NEW_STATIC_PAGE_CHECKS=['candidate-content','illustration-rendered','charity-link'];
const FEATURE_NAMES=['estimate','chatbot','callback','email','submission'];
const FEATURE_ORDER=[...FEATURE_NAMES,'redirect'];
export const CANONICAL_SITE_ORIGIN='https://purelycanadianmovers.com';
export function validWorkerRedirectLocation({previewOrigin,location,destinationPath,expectedSearch}){
  if(typeof location!=='string')return false;
  try{const target=new URL(location,previewOrigin);return [previewOrigin,CANONICAL_SITE_ORIGIN].includes(target.origin)&&target.pathname===destinationPath&&target.search===expectedSearch&&!target.hash&&target.username===''&&target.password==='';}catch{return false;}
}
const DELIVERY_SIGNAL=/(?:callback|call\s*back|resend|send(?:ing)?\s*(?:an?\s*)?email|email\s*(?:delivery|notification)|webhook|notify_to|notify_from|\/api\/estimate|\/api\/trpc\/chat\.message)/i;
function changedLines(before,after){
  const oldLines=before.replace(/\r\n/g,'\n').split('\n'),newLines=after.replace(/\r\n/g,'\n').split('\n');
  if(oldLines.length*newLines.length>4000000)return null;
  const rows=Array.from({length:oldLines.length+1},()=>new Uint32Array(newLines.length+1));
  for(let i=oldLines.length-1;i>=0;i--)for(let j=newLines.length-1;j>=0;j--)rows[i][j]=oldLines[i]===newLines[j]?rows[i+1][j+1]+1:Math.max(rows[i+1][j],rows[i][j+1]);
  const added=[],removed=[];let i=0,j=0;
  while(i<oldLines.length||j<newLines.length){
    if(i<oldLines.length&&j<newLines.length&&oldLines[i]===newLines[j]){i++;j++;continue;}
    if(i<oldLines.length&&(j>=newLines.length||rows[i+1][j]>=rows[i][j+1]))removed.push({line:oldLines[i],index:i++});
    else added.push({line:newLines[j],index:j++});
  }
  return {added,removed};
}
function featureNamesIn(text){
  const features=new Set();
  if(/callback|call\s*back|\/api\/callback/i.test(text))features.add('callback');
  if(/resend|email|webhook|notify_to|notify_from/i.test(text))features.add('email');
  if(/estimate|quote|\/api\/estimate/i.test(text)){features.add('estimate');features.add('submission');}
  if(/submission|submit(?:Lead|Form|Request)?/i.test(text))features.add('submission');
  if(/chatbot|chat-assistant|chat\.message/i.test(text))features.add('chatbot');
  if(/redirect|REDIRECTS|\b301\b/i.test(text))features.add('redirect');
  return features;
}
function matchingBrace(source,open){
  let depth=0,state='code',quote='',escaped=false;
  for(let i=open;i<source.length;i++){
    const ch=source[i],next=source[i+1];
    if(state==='line'){if(ch==='\n')state='code';continue;}
    if(state==='block'){if(ch==='*'&&next==='/'){state='code';i++;}continue;}
    if(state==='string'){if(escaped){escaped=false;continue;}if(ch==='\\'){escaped=true;continue;}if(ch===quote)state='code';continue;}
    if(ch==='/'&&next==='/'){state='line';i++;continue;}
    if(ch==='/'&&next==='*'){state='block';i++;continue;}
    if(ch==='"'||ch==="'"||ch.charCodeAt(0)===96){state='string';quote=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'&&--depth===0)return i;
  }
  return -1;
}
function namedFunctionBlocks(source){
  const pattern=/\bfunction\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/g;
  const blocks=[];
  for(const match of source.matchAll(pattern)){
    const name=match[1]??match[2],open=match.index+match[0].lastIndexOf('{'),close=matchingBrace(source,open);
    if(close<0)return null;
    const startLine=source.slice(0,match.index).split('\n').length-1,endLine=source.slice(0,close).split('\n').length-1;
    blocks.push({name,startLine,endLine,text:source.slice(match.index,close+1)});
  }
  return blocks;
}
function featuresThroughCallers(name,blocks,seen=new Set()){
  if(seen.has(name))return new Set();seen.add(name);
  const features=new Set(),escaped=name.replace(/\$/g,'\\$'),call=new RegExp('\\b'+escaped+'\\s*\\(');
  for(const caller of blocks){
    if(caller.name===name||!call.test(caller.text))continue;
    const direct=featureNamesIn(caller.text);
    if(direct.size)for(const feature of direct)features.add(feature);
    else for(const feature of featuresThroughCallers(caller.name,blocks,new Set(seen)))features.add(feature);
  }
  return features;
}
function redirectTable(source){
  const matches=[...source.matchAll(/var REDIRECTS = (?:\/\*[\s\S]*?\*\/\s*)?new Map\(\[([\s\S]*?)\]\);/g)];
  if(matches.length!==1)return null;
  const m=matches[0];return {start:m.index,end:m.index+m[0].length,text:m[0],body:m[1]};
}
function redirectRows(table){
  return [...table.replace(/\r\n/g,'\n').matchAll(/^([ \t]*)\["([^"\r\n]+)",[ \t]*"([^"\r\n]+)"\],?[ \t]*$/gm)];
}
export function addedWorkerRedirects(beforeBytes,afterBytes){
  const before=Buffer.isBuffer(beforeBytes)?beforeBytes.toString('utf8'):String(beforeBytes??'');
  const after=Buffer.isBuffer(afterBytes)?afterBytes.toString('utf8'):String(afterBytes??'');
  const oldTable=redirectTable(before),newTable=redirectTable(after);
  if(!oldTable||!newTable)return null;
  const oldRows=redirectRows(oldTable.text),newRows=redirectRows(newTable.text);
  if(!oldRows.length||new Set(oldRows.map(r=>r[2])).size!==oldRows.length)return null;
  const oldKeys=new Set(oldRows.map(r=>r[2]+'\0'+r[3])),oldSources=new Set(oldRows.map(r=>r[2]));
  const newKeys=new Set(newRows.map(r=>r[2]+'\0'+r[3]));
  if(new Set(newRows.map(r=>r[2])).size!==newRows.length||oldRows.some(r=>!newKeys.has(r[2]+'\0'+r[3])))return null;
  const additions=[];
  for(const row of newRows){
    if(oldKeys.has(row[2]+'\0'+row[3]))continue;
    if(oldSources.has(row[2])||!row[2].startsWith('/')||row[2].startsWith('//')||!row[3].startsWith('/')||row[3].startsWith('//')||/[?#]/.test(row[2]+row[3]))return null;
    additions.push({sourcePath:row[2],destinationPath:row[3]});
  }
  if(!additions.length)return null;
  const changes=changedLines(before,after);
  if(!changes||changes.removed.length)return null;
  const addedRowLines=new Set(newRows.filter(r=>!oldKeys.has(r[2]+'\0'+r[3])).map(r=>r[0].trim()));
  const codeLines=changes.added.map(r=>r.line).filter(line=>!addedRowLines.has(line.trim()));
  if(!codeLines.length)return additions.sort((a,b)=>a.sourcePath.localeCompare(b.sourcePath));
  let code=codeLines.join('\n');
  const helper=code.match(/function\s+([A-Za-z_$][\w$]*RedirectLocation)\s*\(\s*requestUrl\s*\)\s*\{([\s\S]*?)^\s*\}/m);
  const branches=[...code.matchAll(/if\s*\(([\s\S]*?)\)\s*\{\s*return\s+redirectWithSecurityHeaders\(\s*([A-Za-z_$][\w$]*)\(\s*request\.url\s*\)\s*,\s*301\s*\)\s*;\s*\}/g)];
  if(!helper||branches.length!==1||branches[0][2]!==helper[1])return null;
  const statements=helper[2].split(';').map(x=>x.trim()).filter(Boolean);
  if(statements.length!==4)return null;
  const sourceDecl=statements[0].match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*new URL\(\s*requestUrl\s*\)$/);
  const targetDecl=statements[1].match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*new URL\(\s*(["'])(https:\/\/[^"']+)\2\s*\)$/);
  if(!sourceDecl||!targetDecl||statements[2]!==targetDecl[1]+'.search = '+sourceDecl[1]+'.search'||statements[3]!=='return '+targetDecl[1]+'.toString()')return null;
  let targetUrl;try{targetUrl=new URL(targetDecl[3]);}catch{return null;}
  const condition=branches[0][1].replace(/\s+/g,' ').trim();
  const expectedCondition='destination && ('+additions.map(x=>'pathname === '+JSON.stringify(x.sourcePath)).join(' || ')+')';
  if(condition!==expectedCondition||additions.some(x=>x.destinationPath!==targetUrl.pathname))return null;
  const residual=code.replace(helper[0],'').replace(branches[0][0],'').replace(/\s+/g,'');
  if(residual)return null;
  return additions.sort((a,b)=>a.sourcePath.localeCompare(b.sourcePath));
}
function redirectTableOnlyChanged(before,after){
  const oldTable=redirectTable(before),newTable=redirectTable(after);
  return !!oldTable&&!!newTable&&oldTable.text!==newTable.text&&before.slice(0,oldTable.start)===after.slice(0,newTable.start)&&before.slice(oldTable.end)===after.slice(newTable.end);
}
export function inferChangeFeatures({path,beforeBytes,afterBytes}){
  const before=Buffer.isBuffer(beforeBytes)?beforeBytes.toString('utf8'):'';
  const after=Buffer.isBuffer(afterBytes)?afterBytes.toString('utf8'):'';
  const html=/\.html?$/i.test(path);
  const features=new Set();
  if(html){
    const forms=source=>[...source.matchAll(/<form\b[\s\S]*?<\/form\s*>/gi)].map(match=>match[0]);
    const beforeForms=forms(before),afterForms=forms(after);
    if(JSON.stringify(beforeForms)!==JSON.stringify(afterForms)){features.add('estimate');features.add('submission');}
    const changedForms=[...beforeForms.filter(form=>!afterForms.includes(form)),...afterForms.filter(form=>!beforeForms.includes(form))].join('\n');
    if(/(?:action=["'][^"']*\/api\/(?:estimate|callback|lead)|data-(?:callback|email|delivery)-endpoint)/i.test(changedForms)){
      if(/callback/i.test(changedForms))features.add('callback');
      if(/email|delivery/i.test(changedForms))features.add('email');
    }
    return [...features];
  }
  const worker=/^worker\/index\.mjs$/i.test(path);
  if(worker&&addedWorkerRedirects(beforeBytes,afterBytes))return ['redirect'];
  if(worker&&redirectTableOnlyChanged(before,after))return ['redirect'];
  const changes=changedLines(before,after);
  if(!changes)return worker?[...FEATURE_NAMES]:[];
  const delta=[...changes.removed,...changes.added].map(x=>x.line).join('\n');
  const deliveryCode=/\.(?:m?js|cjs|ts|tsx)$/i.test(path)||/^(?:worker|src|functions|server|api)\//i.test(path);
  const deliveryConfig=/(?:wrangler\.(?:toml|jsonc?)|(?:^|\/)(?:.*bindings|.*secrets|.*environment|.*config)\.(?:json|toml|ya?ml))$/i.test(path);
  const deliverySurface=deliveryCode||deliveryConfig||/^(?:worker|src|functions|server|api)\//i.test(path);
  if(deliverySurface&&DELIVERY_SIGNAL.test(delta)){
    if(/callback|call\s*back|\/api\/callback/i.test(delta))features.add('callback');
    if(/resend|email|webhook|notify_to|notify_from/i.test(delta))features.add('email');
  }
  if(deliveryCode)for(const feature of featureNamesIn(delta))features.add(feature);
  if(worker){
    for(const feature of featureNamesIn(delta))features.add(feature);
    const blocksBefore=namedFunctionBlocks(before),blocksAfter=namedFunctionBlocks(after);
    if(!blocksBefore||!blocksAfter)return [...FEATURE_NAMES];
    const touchedNames=new Set();
    for(const edit of changes.removed)for(const block of blocksBefore)if(edit.index>=block.startLine&&edit.index<=block.endLine)touchedNames.add(block.name);
    for(const edit of changes.added)for(const block of blocksAfter)if(edit.index>=block.startLine&&edit.index<=block.endLine)touchedNames.add(block.name);
    const allBlocks=[...blocksBefore,...blocksAfter];
    for(const name of touchedNames){
      const own=allBlocks.filter(block=>block.name===name).flatMap(block=>[...featureNamesIn(block.text)]);
      for(const feature of own)features.add(feature);
      if(!own.length)for(const feature of featuresThroughCallers(name,allBlocks))features.add(feature);
    }
    const editsInFunction=[...changes.removed,...changes.added].some(edit=>allBlocks.some(block=>edit.index>=block.startLine&&edit.index<=block.endLine));
    const unmapped=[...changes.removed,...changes.added].some(edit=>!allBlocks.some(block=>edit.index>=block.startLine&&edit.index<=block.endLine)&&featureNamesIn(edit.line).size===0);
    if(unmapped||!features.size)return [...FEATURE_NAMES];
  }
  return FEATURE_ORDER.filter(feature=>features.has(feature));
}
export function pageIdentity(html){
  const document=parse(html),nodes=[];
  function visit(n){if(n.tagName)nodes.push(n);for(const c of n.childNodes??[])visit(c);}visit(document);
  const text=n=>n?.nodeName==='#text'?n.value:(n?.childNodes??[]).map(text).join('');
  const titles=nodes.filter(n=>n.tagName==='title'&&n.namespaceURI==='http://www.w3.org/1999/xhtml'&&n.parentNode?.tagName==='head'),h1=nodes.filter(n=>n.tagName==='h1');
  return {title:titles.length===1?text(titles[0]).trim():'',h1:h1.length===1?text(h1[0]).replace(/\s+/g,' ').trim():''};
}
const forbiddenRiskTags=new Set(['form','input','select','textarea','button','script','style','iframe','object','embed','nav']);
function htmlTree(source){
  const doc=parse(source);
  const make=(n,ancestors=[])=>{
    if(n.nodeName==='#comment')return null;
    if(n.nodeName==='#text')return n.value.trim()?{text:n.value,parent:ancestors.at(-1)??''}:null;
    const tag=n.tagName??n.nodeName;
    const attrs=(n.attrs??[]).map(a=>[a.name,a.value]).sort((a,b)=>a[0].localeCompare(b[0]));
    const next=[...ancestors,tag];
    return {tag,attrs,children:(n.childNodes??[]).map(c=>make(c,next)).filter(Boolean)};
  };
  return make(doc);
}
function shape(node, omitFooterHref=null, state={}){
  if(!node)return null;
  if(node.tag==='a'&&omitFooterHref&&node.attrs.some(([k,v])=>k==='href'&&v===omitFooterHref)&&state.inFooter)return null;
  const inFooter=state.inFooter||node.tag==='footer';
  const children=node.children.map(c=>c.text!==undefined?{text:'#text',parent:c.parent}:shape(c,omitFooterHref,{...state,inFooter})).filter(Boolean);
  return {tag:node.tag,attrs:node.attrs,children};
}
function textLeaves(node,path=[],out=[]){if(!node)return out;if(node.text!==undefined){out.push({path:path.join('/'),parent:node.parent,text:node.text});return out;}for(let i=0;i<node.children.length;i++)textLeaves(node.children[i],[...path,node.tag+':'+i],out);return out;}
function ownerIsRegistered(change,owner){
  if(!owner||owner.path!==change.path||!change.path.startsWith('site-copy/')||!change.path.endsWith('/index.html'))return false;
  const route='/'+change.path.slice(10,-10),registered=routeOwnershipByUrl.get(route);if(!registered||registered.owner==='generate-spa-routes.mjs')return false;
  const expectedSource=registered.owner==='checked-in-static-route-source'?change.path:'tools/'+registered.owner;
  return owner.route===route&&owner.owner===registered.owner&&owner.sourcePath===expectedSource&&owner.kind===registered.ownerType;
}
export function classifyChangeRisk({changes,owners,features=[]}){
  const full={classification:'HIGH-RISK FUNCTIONAL',basis:'The verified change is ambiguous, functional, structural, or lacks registered source ownership.'};
  if(!Array.isArray(changes)||changes.length!==1||features.length||!Array.isArray(owners)||owners.length!==1)return full;
  const c=changes[0],owner=owners[0];if(!ownerIsRegistered(c,owner)||!Buffer.isBuffer(c.beforeBytes)||!Buffer.isBuffer(c.afterBytes))return full;
  const before=htmlTree(c.beforeBytes.toString('utf8')),after=htmlTree(c.afterBytes.toString('utf8'));
  let content;
  const beforeLeaves=textLeaves(before),afterLeaves=textLeaves(after);
  const beforeShape=shape(before),afterShape=shape(after);
  // Compare link inventories and require exactly one new accessible, safe footer link.
  const links=root=>{const out=[];const walk=(n,footer=false)=>{if(!n)return;footer=footer||n.tag==='footer';if(n.tag==='a')out.push({footer,attrs:n.attrs,text:textLeaves(n).map(x=>x.text).join('').trim()});for(const x of n.children)if(x.tag)walk(x,footer);};walk(root);return out;};
  const oldLinks=links(before),newLinks=links(after),isOld=x=>oldLinks.some(y=>JSON.stringify(y)===JSON.stringify(x));
  const additions=newLinks.filter(x=>!isOld(x));
  if(additions.length){
    const addedHref=additions.length===1?additions[0].attrs.find(([k])=>k==='href')?.[1]:null;
    if(JSON.stringify(beforeShape)!==JSON.stringify(shape(after,addedHref)))return full;
    if(additions.length!==1||!additions[0].footer||!additions[0].text||additions[0].attrs.some(([k])=>!['href','target','rel','aria-label','class'].includes(k))||!additions[0].attrs.some(([k,v])=>k==='target'&&v==='_blank')||!additions[0].attrs.some(([k,v])=>k==='rel'&&v.split(/\s+/).includes('noopener')&&v.split(/\s+/).includes('noreferrer')))return full;
    const href=additions[0].attrs.find(([k])=>k==='href')?.[1];if(!/^https:\/\//i.test(href??''))return full;
    content={kind:'footer-link-added',href,label:additions[0].text};
  }else{
    const sameStructure=JSON.stringify(beforeShape)===JSON.stringify(afterShape);
    if(!sameStructure||beforeLeaves.length!==afterLeaves.length)return full;
    const diffs=beforeLeaves.map((x,i)=>({before:x,after:afterLeaves[i]})).filter(x=>x.before.text!==x.after.text);
    if(diffs.length!==1||diffs[0].before.path!==diffs[0].after.path)return full;
    const parent=diffs[0].before.parent;if(!['p','span','li','strong','em','small','h2','h3','h4','figcaption'].includes(parent))return full;
    const location=diffs[0].before.path.toLowerCase();if([...forbiddenRiskTags].some(tag=>location.includes(tag+':')))return full;
    content={kind:'static-text-updated',before:diffs[0].before.text,after:diffs[0].after.text};
  }
  return {classification:'LOW-RISK CONTENT',verified:true,basis:'One verified static content change in an authoritative registered route source; interactive structure and dependencies are unchanged.',owner:{route:owner.route,sourcePath:owner.sourcePath,kind:owner.kind},content};
}
export function smokePolicy(changes, features = [], routes = [], riskAssessment) {
  const sensitive = changes.some(c => /\.(?:m?js|cjs|ts|tsx)$/i.test(c.path) || c.path.startsWith('worker/') || c.path.startsWith('src/'));
  // Estimate and chatbot are exercised in the candidate browser suite on every
  // changed route. Delivery integrations remain separate evidence requirements.
  const required = new Set(['http','browser',...features.filter(f=>!['estimate','chatbot'].includes(f))]);
  required.delete('redirect');
  if(features.includes('redirect'))required.add('worker-redirect');
  if(features.includes('estimate')||features.includes('submission'))required.add('submission');
  if(features.includes('callback')||features.includes('email'))required.add('submission');
  const low=riskAssessment?.classification==='LOW-RISK CONTENT'&&riskAssessment?.verified===true&&!!riskAssessment.owner?.sourcePath&&!!riskAssessment.content?.kind&&!sensitive&&!features.length;
  return {classification:low?'LOW-RISK CONTENT':'HIGH-RISK FUNCTIONAL',riskAssessment:low?riskAssessment:undefined,checks:[...required].sort(),browserChecks:[...(low?LOW_RISK_BROWSER_CHECKS:BROWSER_CHECKS)], routes:[...new Set(routes.length?routes:['/'])].sort(), maxAgeMinutes:1440 };
}
function approvedNewStaticRoute(plan, owners) {
  const additions=(plan.approvedChanges??[]).filter(change=>change.before===null&&change.path.startsWith('site-copy/')&&change.path.endsWith('/index.html'));
  if(additions.length!==1)return null;
  const change=additions[0];
  const route='/'+change.path.slice('site-copy/'.length,-'index.html'.length);
  const owner=(owners??[]).find(o=>o.path===change.path);
  return ownerIsRegistered(change,owner)?route:null;
}
function pageHasEstimateOrChatbotInteraction(source) {
  const document = parse(source);
  const interactiveTags = new Set(['form','input','select','textarea','button','iframe','object','embed']);
  let interactive = false;
  const visit = node => {
    if (interactive) return;
    if (node.tagName && interactiveTags.has(node.tagName)) { interactive = true; return; }
    if (node.tagName === 'script') {
      const type = node.attrs?.find(attr => attr.name === 'type')?.value?.toLowerCase();
      if (type !== 'application/ld+json') { interactive = true; return; }
    }
    for (const attr of node.attrs ?? []) {
      if (/^(?:data-(?:chat|chatbot|estimate|quote)|contenteditable)$/i.test(attr.name)
          || /(?:chatbot|chat-assistant|estimate-form|quote-form)/i.test(attr.value)) { interactive = true; return; }
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(document);
  return interactive;
}
async function verifiedIndependentStaticAddition(plan, owners, differences) {
  const route = approvedNewStaticRoute(plan, owners);
  if (!route || route === '/' || !Array.isArray(differences) || differences.length !== 1) return null;
  const change = plan.approvedChanges[0], difference = differences[0];
  if (difference.path !== change.path || difference.before !== null || difference.after !== change.after) return null;
  const source = await readFile(resolve(plan.candidatePackage, change.path), 'utf8');
  if (pageHasEstimateOrChatbotInteraction(source)) return null;
  return route;
}
export function browserCheckAssignments(plan, policy=plan.smokeRequirements, owners=plan.workflow?.owners, independentStaticAdditionRoute=policy?.independentStaticAdditionRoute) {
  const checks=policy?.browserChecks??BROWSER_CHECKS;
  const routes=[...new Set(policy?.routes?.length?policy.routes:['/'])];
  const newStaticRoute=approvedNewStaticRoute(plan,owners);
  const gcvlPath='site-copy/great-canadian-vanlines-agent/index.html';
  const gcvlChange=(plan.approvedChanges??[]).find(change=>change.path===gcvlPath);
  const gcvlOwner=(owners??[]).find(owner=>owner.path===gcvlPath);
  const unresolvedGcvlLimitation=plan.baselineLimitations?.items?.some(item=>item.id==='gcvl-agent-estimate-cta-production-verification-incomplete'&&item.status==='INCOMPLETE')===true;
  const gcvlRoute=unresolvedGcvlLimitation||gcvlChange&&ownerIsRegistered(gcvlChange,gcvlOwner)?'/great-canadian-vanlines-agent/':null;
  const checksForRoute=route=>{
    const applicable=checks.filter(check=>check!=='estimate-cta-navigation');
    if(route===gcvlRoute&&applicable.includes('estimate-form'))
      applicable[applicable.indexOf('estimate-form')]='estimate-cta-navigation';
    return applicable;
  };
  if (independentStaticAdditionRoute && independentStaticAdditionRoute === newStaticRoute
      && routes.length === 1 && routes[0] === newStaticRoute) {
    return {
      routes,
      byRoute: { [newStaticRoute]: checksForRoute(newStaticRoute).filter(check => !['estimate-form','chatbot-input'].includes(check)) },
      newStaticRoutes: [newStaticRoute],
      pageChecks: [...NEW_STATIC_PAGE_CHECKS],
    };
  }
  if (newStaticRoute && routes.includes(newStaticRoute) && newStaticRoute !== '/') {
    const pageChecks=checks.filter(check=>!['navigation','estimate-form','estimate-cta-navigation','chatbot-input'].includes(check));
    const homeChecks=['navigation','estimate-form','chatbot-input'].filter(check=>checks.includes(check));
    if(checks.includes('console-errors'))homeChecks.push('console-errors');
    return {
      routes:[...new Set([...routes,'/'])],
      byRoute:{...Object.fromEntries(routes.map(route=>[route,[...pageChecks,...(route===gcvlRoute&&checks.includes('estimate-form')?['estimate-cta-navigation']:[])]])),...(newStaticRoute!=='/'?{'/':homeChecks}:{})},
      newStaticRoutes:[newStaticRoute],
      pageChecks:[...NEW_STATIC_PAGE_CHECKS],
    };
  }
  if(!newStaticRoute||!routes.includes(newStaticRoute)) {
    return {routes,byRoute:Object.fromEntries(routes.map(route=>[route,checksForRoute(route)])),newStaticRoutes:[],pageChecks:[]};
  }
  const pageChecks=checks.filter(check=>!['navigation','estimate-form','estimate-cta-navigation','chatbot-input'].includes(check));
  const homeChecks=['navigation','estimate-form','chatbot-input'].filter(check=>checks.includes(check));
  if(checks.includes('console-errors'))homeChecks.push('console-errors');
  return {
    routes:[...new Set([...routes,'/'])],
    byRoute:{...Object.fromEntries(routes.map(route=>[route,[...pageChecks,...(route===gcvlRoute&&checks.includes('estimate-form')?['estimate-cta-navigation']:[])]])),...(newStaticRoute!=='/'?{'/':homeChecks}:{})},
    newStaticRoutes:[newStaticRoute],
    pageChecks:[...NEW_STATIC_PAGE_CHECKS],
  };
}
export async function validateApprovedChangeSet(plan, baseline, manifest) {
  if(!Array.isArray(baseline?.file_hashes)||!Array.isArray(manifest?.files)||!Array.isArray(plan?.approvedChanges))fail('Candidate/baseline file inventories are incomplete');
  const oldFiles=new Map(),newFiles=new Map();
  for(const file of baseline.file_hashes){if(oldFiles.has(file.path))fail('Baseline inventory contains a duplicate file: '+file.path);oldFiles.set(file.path,file);}
  for(const file of manifest.files){if(newFiles.has(file.path))fail('Candidate manifest contains a duplicate file: '+file.path);newFiles.set(file.path,file);}
  const approved=new Map();
  for(const change of plan.approvedChanges){if(approved.has(change.path))fail('Approved change list contains a duplicate file: '+change.path);approved.set(change.path,change);}
  const paths=new Set([...oldFiles.keys(),...newFiles.keys()]),differences=[];
  const identity=file=>file?`${file.bytes}:${file.sha256}`:null;
  for(const path of paths){const before=oldFiles.get(path),after=newFiles.get(path);if(identity(before)!==identity(after))differences.push({path,before:identity(before),after:identity(after)});}
  if(differences.length!==approved.size)fail('Candidate contains unapproved added, modified, or deleted assets');
  for(const difference of differences){const change=approved.get(difference.path);if(!change||change.before!==difference.before||change.after!==difference.after)fail('Candidate difference is not explicitly approved: '+difference.path);}
  for(const change of approved.values())if(!differences.some(item=>item.path===change.path))fail('Approved change does not match a candidate difference: '+change.path);
  return differences;
}
export function isBoundHeroBundleInferenceExemption({releaseType, change, eligibility, computedEligibility}) {
  return releaseType === HERO_IMAGE_REPAIR_RELEASE_TYPE
    && change?.path === HERO_IMAGE_REPAIR_POLICY.bundlePath
    && eligibility?.status === 'PASS'
    && computedEligibility?.status === 'PASS'
    && JSON.stringify(eligibility) === JSON.stringify(computedEligibility)
    && computedEligibility.releaseType === HERO_IMAGE_REPAIR_RELEASE_TYPE
    && computedEligibility.acceptedBaselineSha256 === HERO_IMAGE_REPAIR_POLICY.acceptedBaselineSha256
    && computedEligibility.changedBundlePath === HERO_IMAGE_REPAIR_POLICY.bundlePath
    && computedEligibility.changedBundleBeforeSha256 === HERO_IMAGE_REPAIR_POLICY.acceptedBundleSha256
    && computedEligibility.changedBundleAfterSha256 === HERO_IMAGE_REPAIR_POLICY.approvedBundleSha256;
}
export async function deriveSmokePolicy(plan, owners) {
  const recorded=plan.smokeRequirements??{};
  const baseline=JSON.parse(await readFile(plan.baselinePath,'utf8')),manifest=JSON.parse(await readFile(plan.candidateManifestPath,'utf8')),changes=[];
  for(const c of plan.approvedChanges){
    const previous=baseline.file_hashes.find(f=>f.path===c.path);
    if(!previous&&c.before!==null)fail('Risk review lacks a baseline asset record for an existing change: '+c.path);
    if(previous&&c.before===null)fail('Approved new asset already exists in the accepted baseline: '+c.path);
  }
  const verifiedAssetDifferences=await validateApprovedChangeSet(plan,baseline,manifest);
  for(const c of plan.approvedChanges){
    const previous=baseline.file_hashes.find(f=>f.path===c.path);
    const beforeBytes=previous?await readFile(join(baseline.package.root,c.path)):null;
    const afterBytes=await readFile(resolve(plan.candidatePackage,c.path)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    changes.push({path:c.path,beforeBytes,afterBytes});
  }
  const heroReleaseType=plan.workflow?.releaseType;
  const heroEvidence=plan.workflow?.heroImageReferenceRepair;
  let heroBundleInferenceExemption=null;
  if(heroReleaseType===HERO_IMAGE_REPAIR_RELEASE_TYPE){
    if(!heroEvidence)fail('Prepared hero image-repair feature evidence is missing');
    const computedHero=await assessHeroImageReferenceRepair({
      baselineSha256:plan.baselineSha256,
      changes:verifiedAssetDifferences,
      owners,
      baselinePackageRoot:baseline.package?.root,
      candidatePackageRoot:plan.candidatePackage,
      baselineFiles:baseline.file_hashes,
      candidateFiles:manifest.files,
    });
    if(!isBoundHeroBundleInferenceExemption({releaseType:heroReleaseType,change:changes.find(change=>change.path===HERO_IMAGE_REPAIR_POLICY.bundlePath),eligibility:heroEvidence,computedEligibility:computedHero}))
      fail('Prepared hero image-repair feature evidence changed or does not authorize the exact bundle-only inference exemption');
    heroBundleInferenceExemption=HERO_IMAGE_REPAIR_POLICY.bundlePath;
  }
  let requestedFeatures;
  const requestRefs=plan.workflow?.verificationFiles??[];
  let request=null;
  for(const ref of requestRefs){
    if(!isAbsolute(ref?.path??''))continue;
    const bytes=await readFile(ref.path).catch(()=>null);
    if(!bytes||hash(bytes)!==ref.sha256)fail('Prepared feature request evidence is missing or mismatched');
    let parsed;try{parsed=JSON.parse(bytes.toString('utf8'));}catch{continue;}
    if(parsed.schema==='pcm-website-change-request/v1'){request=parsed;break;}
  }
  if(request){const declared=request.features??[];if(!Array.isArray(declared)||declared.some(f=>!FEATURE_ORDER.includes(f)))fail('Declared functionality requirements are invalid');requestedFeatures=[...declared];}
  else requestedFeatures=(recorded.checks??[]).filter(c=>FEATURE_ORDER.includes(c));
  const features=new Set(requestedFeatures);
  for(const change of changes){
    if(change.path===heroBundleInferenceExemption)continue;
    for(const feature of inferChangeFeatures({path:change.path,beforeBytes:change.beforeBytes,afterBytes:change.afterBytes}))features.add(feature);
  }
  const featureList=[...features].sort();
  const risk=classifyChangeRisk({changes,owners,features:featureList});
  if(recorded.classification&& !['LOW-RISK CONTENT','HIGH-RISK FUNCTIONAL'].includes(recorded.classification))fail('Unknown recorded risk classification');
  if(recorded.classification==='LOW-RISK CONTENT'&&risk.classification!=='LOW-RISK CONTENT')fail('Recorded low-risk classification conflicts with verified changes or ownership');
  const independentStaticAdditionRoute=await verifiedIndependentStaticAddition(plan,owners,verifiedAssetDifferences);
  if(recorded.classification==='HIGH-RISK FUNCTIONAL'||risk.classification!=='LOW-RISK CONTENT')return {...smokePolicy(plan.approvedChanges,featureList,recorded.routes??[],undefined),verifiedAssetDifferences,independentStaticAdditionRoute};
  const policy=smokePolicy(plan.approvedChanges,featureList,recorded.routes??[],risk);
  if(policy.classification!=='LOW-RISK CONTENT')fail('Verified low-risk policy could not be established');
  return {...policy,verifiedAssetDifferences,independentStaticAdditionRoute};
}
const ASSERTION_POLICY_REVISION = 'pcm-protected-preview-assertions/v1';
export function evidenceAssertionPolicySha256({ policy, assignments, expectedHttpPaths, routePolicy, plan }) {
  const normalizedAssignments = Object.fromEntries(Object.entries(assignments.byRoute ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([route, checks]) => [route, [...checks].sort()]));
  const contract = {
    revision: ASSERTION_POLICY_REVISION,
    classification: policy.classification,
    checks: [...policy.checks].sort(),
    browserChecks: [...policy.browserChecks].sort(),
    routes: [...new Set(assignments.routes)].sort(),
    byRoute: normalizedAssignments,
    newStaticRoutes: [...(assignments.newStaticRoutes ?? [])].sort(),
    pageChecks: [...(assignments.pageChecks ?? [])].sort(),
    httpPaths: [...expectedHttpPaths].sort(),
    redirects: (routePolicy.redirects ?? plan.workflow?.redirectChecks ?? []).map(item => ({ sourcePath: item.sourcePath, destinationPath: item.destinationPath })).sort((a, b) => a.sourcePath.localeCompare(b.sourcePath)),
  };
  return hash(Buffer.from(JSON.stringify(contract)));
}
export function expectedPreviewCheckpointIds({ expectedHttpPaths, assignments, plan }) {
  const ids = expectedHttpPaths.map(path => `http:${path}`);
  for (const route of assignments.routes) {
    ids.push(`browser:${route}:route-load`);
    const checks = assignments.byRoute[route] ?? [];
    if (checks.includes('page-title') || checks.includes('page-h1')) ids.push(`browser:${route}:page-title-h1`);
    for (const check of checks) if (!['page-title', 'page-h1'].includes(check)) ids.push(`browser:${route}:${check}`);
    if (assignments.newStaticRoutes?.includes(route)) for (const check of assignments.pageChecks ?? []) ids.push(`browser:${route}:${check}`);
  }
  for (const redirect of plan.workflow?.redirectChecks ?? []) ids.push(`worker-redirect:${redirect.sourcePath}`);
  return [...new Set(ids)].sort();
}
export function validateCheckpointReleaseStateBinding(context, plan, expectedReleaseDir = null) {
  const manifestReleaseDir = resolve(plan.candidateManifestPath, '..');
  const allowedStateNames = ['release-state.json', 'release-state-revalidated.json', 'release-state-post-promotion.json', 'release-state-post-promotion-recovered.json'];
  if (expectedReleaseDir !== null && !isAbsolute(expectedReleaseDir)) fail('Expected guarded release directory must be an absolute path');
  if (typeof context?.releaseStatePath !== 'string' || !isAbsolute(context.releaseStatePath)
      || !allowedStateNames.includes(context.releaseStatePath.split(/[\\/]/).at(-1))) {
    fail('Preview checkpoint release-state binding is outside the guarded release directory');
  }
  const stateDir = resolve(context.releaseStatePath, '..');
  const allowedReleaseDirs = new Set([manifestReleaseDir]);
  if (expectedReleaseDir !== null) allowedReleaseDirs.add(resolve(expectedReleaseDir));
  if (!allowedReleaseDirs.has(stateDir)) fail('Preview checkpoint release-state binding is outside the guarded release directory');
  const releaseDir = stateDir;
  return { releaseDir, releaseStatePath: resolve(context.releaseStatePath) };
}

async function validateEvidenceFreshness({ evidencePath, doc, plan, state, phase, policy, assignments, expectedHttpPaths, routePolicy, releaseDir: expectedReleaseDir }) {
  const checkpointPath = join(resolve(evidencePath, '..'), 'preview-checkpoints.json');
  const checkpointBytes = await readFile(checkpointPath).catch(error => { if (error.code === 'ENOENT') fail('Hash-bound preview checkpoint store is required for bundle freshness validation'); throw error; });
  const checkpoint = JSON.parse(checkpointBytes.toString('utf8'));
  const context = checkpoint.context;
  const origin = phase === 'preview' ? versionOrigin(state.previewUrl, state.versionId) : 'https://purelycanadianmovers.com';
  if (!context || context.phase !== phase || context.worker !== 'newpurely' || context.versionId !== state.versionId
      || context.candidateManifestSha256 !== plan.candidateManifestSha256 || context.releasePlanSha256 !== plan.releasePlanSha256 || context.origin !== origin) {
    fail('Preview checkpoint identity does not match the candidate, manifest, release plan, phase, or origin');
  }
  const { releaseDir, releaseStatePath } = validateCheckpointReleaseStateBinding(context, plan, expectedReleaseDir ?? null);
  if (!/^[a-f0-9]{64}$/i.test(context.releaseStateSha256 ?? '') || hash(await readFile(releaseStatePath)) !== context.releaseStateSha256) fail('Preview checkpoint release-state hash binding is invalid');
  if (phase === 'preview' && state.previewBaseReleaseStateSha256 && state.previewBaseReleaseStateSha256 !== context.releaseStateSha256) fail('Preview evidence is bound to a different uploaded release state');
  const checkpointStore = await openPreviewCheckpointStore({ outputDir: resolve(evidencePath, '..'), context });
  const records = checkpointStore.snapshot().records;
  const expectedIds = expectedPreviewCheckpointIds({ expectedHttpPaths, assignments, plan });
  const actualIds = Object.keys(records).sort();
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) fail('Checkpoint store does not exactly cover the required HTTP, browser, and redirect checks');
  for (const id of expectedIds) if (records[id].status !== 'PASS') fail(`Verification checkpoint is not PASS: ${id}`);
  const timeline = evaluateEvidenceFreshness({
    checkpointTimes: Object.values(records).map(record => record.completedAtUtc),
    bundleVerifiedAtUtc: doc.verifiedAtUtc,
    nowMs: Date.now(),
  });
  const browserCheck = doc.checks.find(check => check.name === 'browser');
  if (!browserCheck?.artifact?.path) fail('Browser artifact is required to validate bundle freshness');
  const browserBytes = await readFile(browserCheck.artifact.path);
  if (hash(browserBytes) !== browserCheck.artifact.sha256) fail('Browser artifact changed during freshness validation');
  const browserArtifact = JSON.parse(browserBytes.toString('utf8'));
  const observedTimes = [browserArtifact.verifiedAtUtc, ...(browserArtifact.tests ?? []).map(item => item.verifiedAtUtc)];
  for (const check of doc.checks) if (check.name !== 'http' && check.artifact?.path) {
    const bytes = await readFile(check.artifact.path);
    if (hash(bytes) !== check.artifact.sha256) fail(`Verification artifact changed during freshness validation: ${check.name}`);
    const artifact = JSON.parse(bytes.toString('utf8'));
    observedTimes.push(artifact.verifiedAtUtc, ...(artifact.tests ?? []).map(item => item.verifiedAtUtc), artifact.deliveryConfirmedAtUtc);
  }
  for (const timestamp of observedTimes.filter(Boolean)) assertArtifactWithinEvidenceWindow(timestamp, timeline);
  const assertionPolicySha256 = evidenceAssertionPolicySha256({ policy, assignments, expectedHttpPaths, routePolicy, plan });
  if (doc.freshnessPolicy) {
    const recorded = doc.freshnessPolicy;
    if (recorded.id !== EVIDENCE_FRESHNESS_POLICY.id || recorded.checkpointStoreSha256 !== hash(checkpointBytes)
        || recorded.collectionStartedAtUtc !== timeline.collectionStartedAtUtc || recorded.collectionCompletedAtUtc !== timeline.collectionCompletedAtUtc
        || recorded.assertionPolicySha256 !== assertionPolicySha256) fail('Evidence freshness or verification-policy binding changed');
  } else {
    // One-time compatibility for the legacy collector: its 120-minute per-check
    // policy was stricter than this bounded bundle policy. Require the retained
    // hash-bound records to prove that the whole legacy collection fit that old window.
    const oldLimit = plan.smokeRequirements?.maxAgeMinutes;
    if (!Number.isFinite(oldLimit) || oldLimit <= 0 || oldLimit > 120 || timeline.collectionWindowMs > oldLimit * 60_000) {
      fail('Legacy preview evidence is not compatible with the bounded bundle freshness transition');
    }
  }
  return {
    id: EVIDENCE_FRESHNESS_POLICY.id,
    checkpointStoreSha256: hash(checkpointBytes),
    collectionStartedAtUtc: timeline.collectionStartedAtUtc,
    collectionCompletedAtUtc: timeline.collectionCompletedAtUtc,
    assertionPolicySha256,
    expiresAtUtc: timeline.bundleExpiresAtUtc,
    legacyCompatibility: !doc.freshnessPolicy,
  };
}
async function evidenceFiles(refs,packageRoot){
  if(!Array.isArray(refs)||!refs.length)fail('Relevant browser/test evidence files are missing');
  for(const ref of refs){if(!isAbsolute(ref?.path??''))fail('Evidence file must have an absolute path');const rel=relative(resolve(packageRoot),resolve(ref.path));if(rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))fail('Evidence files must be outside candidate');const st=await lstat(ref.path);if(!st.isFile()||st.isSymbolicLink())fail('Evidence must reference an ordinary file');if(hash(await readFile(ref.path))!==ref.sha256)fail('Relevant test evidence file hash mismatch');}
}
export function versionOrigin(url, version) {
  let u; try { u=new URL(url); } catch { fail('Missing exact-version preview URL'); }
  if (u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' || u.search || u.hash || !u.hostname.startsWith(version.slice(0,8)+'-newpurely.') || !u.hostname.endsWith('.workers.dev')) fail('Preview URL does not identify the uploaded version');
  return u.origin;
}
export async function validateSmoke({ evidencePath, plan, state, phase, policyOverride, sourceOwners, expectedHomepageTitle, releaseDir = null }) {
  if(!['preview','production'].includes(phase))fail('Unknown smoke evidence phase');
  if (!isAbsolute(evidencePath??'')) fail('An explicit smoke evidence file is required');
  const inside = relative(resolve(plan.candidatePackage),resolve(evidencePath));
  if (inside==='' || (!inside.startsWith('..'+sep)&&inside!=='..'&&!isAbsolute(inside))) fail('Smoke evidence must be outside immutable package');
  const bytes=await readFile(evidencePath),doc=JSON.parse(bytes);
  const origin=phase==='preview'?versionOrigin(state.previewUrl,state.versionId):'https://purelycanadianmovers.com';
  if(doc.schema!=='pcm-release-smoke/v1'||doc.phase!==phase||doc.worker!=='newpurely'||doc.versionId!==state.versionId||doc.candidateManifestSha256!==plan.candidateManifestSha256||doc.origin!==origin) fail('Smoke evidence does not match the exact candidate and phase');
  if(!Array.isArray(doc.probes)||!Array.isArray(doc.checks)) fail('Required smoke evidence is missing');
  if(new Set(doc.probes.map(p=>p.path)).size!==doc.probes.length||doc.checks.some(c=>c.status!=='PASS'))fail('Smoke evidence contains contradictory or failed results');
  const manifest=JSON.parse(await readFile(plan.candidateManifestPath,'utf8'));
  const baseline=JSON.parse(await readFile(plan.baselinePath,'utf8'));
  const verifiedAssetDifferences=await validateApprovedChangeSet(plan,baseline,manifest);
  const policy=await deriveSmokePolicy(plan,sourceOwners??plan.workflow?.owners);
  for(const name of policy.checks){const rows=doc.checks.filter(check=>check.name===name);if(rows.length!==1||rows[0].status!=='PASS')fail('Required smoke test missing or failed: '+name);}
  if(policyOverride&&JSON.stringify(policyOverride)!==JSON.stringify(policy))fail('Supplied smoke policy differs from source-derived release policy');
  if(!Array.isArray(policy?.browserChecks)||!policy.browserChecks.length||policy.browserChecks.some(c=>!BROWSER_CHECKS.includes(c)&&!LOW_RISK_BROWSER_CHECKS.includes(c)))fail('Required browser-check policy is missing or invalid');
  const classification=policy.classification??'HIGH-RISK FUNCTIONAL';
  if(doc.riskClassification!==classification)fail('Smoke evidence risk classification does not match verified release policy');
  const independentStaticAdditionRoute=await verifiedIndependentStaticAddition(plan,sourceOwners??plan.workflow?.owners,verifiedAssetDifferences);
  const routePolicy=await deriveManusRetirementRoutePolicy(plan,{manifest,origin});
  const browserPolicy=routePolicy.enabled?{...policy,routes:routePolicy.browserRoutes}:policy;
  const assignments=browserCheckAssignments(plan,browserPolicy,sourceOwners??plan.workflow?.owners,independentStaticAdditionRoute);
  const expectedHttpPaths=[...new Set([...(routePolicy.enabled?routePolicy.httpRoutes:assignments.routes),...plan.approvedChanges.filter(change=>change.path.startsWith('site-copy/')&&change.path!=='site-copy/_redirects').map(change=>'/'+change.path.slice(10))])];
  const freshnessPolicy = await validateEvidenceFreshness({ evidencePath, doc, plan, state, phase, policy: browserPolicy, assignments, expectedHttpPaths, routePolicy, releaseDir });
  const freshnessTimeline = { collectionStartedAtUtc: freshnessPolicy.collectionStartedAtUtc, collectionCompletedAtUtc: freshnessPolicy.collectionCompletedAtUtc };
  if(!validateExactHttpProbeCoverage(doc.probes,expectedHttpPaths))fail('HTTP evidence does not cover the exact required route and changed-page set');
  if(classification==='LOW-RISK CONTENT'){
    const owners=sourceOwners??plan.workflow?.owners;
    if(!owners||!plan.baselinePath)fail('Low-risk classification lacks authoritative source ownership evidence');
    const baseline=JSON.parse(await readFile(plan.baselinePath,'utf8'));
    const changes=[];
    for(const c of plan.approvedChanges){
      const old=baseline.file_hashes.find(f=>f.path===c.path);if(!old)fail('Low-risk baseline asset evidence is incomplete');
      changes.push({path:c.path,beforeBytes:await readFile(resolve(baseline.package.root,c.path)),afterBytes:await readFile(resolve(plan.candidatePackage,c.path))});
    }
    const features=policy.checks.filter(c=>!['browser','http'].includes(c));
    const recomputed=classifyChangeRisk({changes,owners,features});
    if(recomputed.classification!=='LOW-RISK CONTENT'||JSON.stringify(recomputed)!==JSON.stringify(policy.riskAssessment)||policy.checks.some(c=>['estimate','chatbot','callback','email','submission'].includes(c))||JSON.stringify(policy.browserChecks)!==JSON.stringify(LOW_RISK_BROWSER_CHECKS))fail('Low-risk classification does not match verified asset differences and ownership');
  }else if(classification!=='HIGH-RISK FUNCTIONAL'||JSON.stringify(policy.browserChecks)!==JSON.stringify(BROWSER_CHECKS))fail('High-risk release must retain the complete browser test set');
  const probeFor = p => doc.probes.find(x=>x.path===p);
  const validateProbe = p => {
    const probe=probeFor(p);
    if(routePolicy.enabled){
      const expected=routePolicy.redirects.find(item=>item.sourcePath===p);
      if(expected){
        const checked=validateRedirectProbeRecord(probe,expected,{origin,versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256:plan.releasePlanSha256});
        if(!checked.passed)fail('Accepted routing redirect verification failed: '+p+' ('+checked.reason+')');
        return null;
      }
    }
    if(!probe||probe.status!==200||probe.url!==origin+p||probe.redirected!==false||probe.cloudflareAccessLogin===true||typeof probe.bodyBase64!=='string') fail('Preview/production probe failed or returned Cloudflare Access login');
    const body=Buffer.from(probe.bodyBase64,'base64');
    if(/cloudflareaccess\.com\/cdn-cgi\/access\/login|<title>[^<]*(?:Access|Sign in|Login)/i.test(body.toString())) fail('Cloudflare Access login is not candidate verification');
    if (phase === 'production') {
      const pathIsHtml = p.endsWith('/') || /\.html?$/i.test(p);
      const verified = verifyProductionHtml(body, probe.comparisonBodySha256, pathIsHtml);
      if (probe.bodySha256 !== verified.rawResponseSha256 || probe.rawResponseSha256 !== verified.rawResponseSha256 || probe.comparisonBodySha256 !== verified.comparisonSha256
          || probe.cloudflareInsightsBeaconApplied !== verified.cloudflareInsightsBeaconApplied) fail('Production HTTP evidence hashes or Cloudflare Insights normalization do not match the captured response');
    }
    return body;
  };
  if(routePolicy.enabled)for(const item of routePolicy.redirects)validateProbe(item.sourcePath);
  for(const route of assignments.routes){
    const bytes=validateProbe(route),path=route==='/'?'site-copy/index.html':'site-copy'+route+(route.endsWith('/')?'index.html':'');
    const file=manifest.files.find(f=>f.path===path);if(file){const compared=phase==='production'?verifyProductionHtml(bytes,file.sha256,true).normalizedBytes:bytes;if(hash(compared)!==file.sha256)fail('Route response bytes do not match approved candidate');}
  }
  for(const c of plan.approvedChanges) {
    if(!c.path.startsWith('site-copy/')||c.path==='site-copy/_redirects') continue;
    const asset='/'+c.path.slice(10),file=manifest.files.find(f=>f.path===c.path);
    const bytes=validateProbe(asset);if(bytes===null)fail('An approved changed page unexpectedly resolved through a redirect: '+asset);
    const compared=phase==='production'&&/\.html?$/i.test(asset)?verifyProductionHtml(bytes,file?.sha256,true).normalizedBytes:bytes;
    if(!file||hash(compared)!==file.sha256) fail('Served asset bytes do not match the approved candidate');
  }
  const required=policy.checks;
  if(!Array.isArray(required)||!required.includes('browser')||!required.includes('http')) fail('Release must require HTTP and interactive browser evidence');
  for(const name of required) {
    const rows=doc.checks.filter(c=>c.name===name);
    if(rows.length!==1||rows[0].status!=='PASS') fail('Required smoke test missing or failed: '+name);
    if(name==='http') continue;
    const ref=rows[0].artifact;
    if(!isAbsolute(ref?.path??'')) fail('Required test artifact missing: '+name);
    const artifactBytes=await readFile(ref.path);
    if(hash(artifactBytes)!==ref.sha256) fail('Test artifact hash mismatch: '+name);
    const a=JSON.parse(artifactBytes);
    if(a.kind!==name||a.versionId!==state.versionId||a.candidateManifestSha256!==plan.candidateManifestSha256||a.origin!==origin||a.status!=='PASS'||!Array.isArray(a.tests)||!a.tests.length||a.tests.some(t=>t.status!=='PASS')) fail('Test artifact is incomplete or belongs to another candidate: '+name);
    assertArtifactWithinEvidenceWindow(a.verifiedAtUtc,freshnessTimeline);
    if(!a.browserEnvironment?.browser||!a.browserEnvironment?.version||!a.browserEnvironment?.platform)fail('Browser/test environment is missing');
    await evidenceFiles(a.evidenceFiles,plan.candidatePackage);
    if(name==='worker-redirect'){
      const expected=(plan.workflow?.redirectChecks??[]).map(item=>({sourcePath:item.sourcePath,destinationPath:item.destinationPath}));
      if(!expected.length||a.tests.length!==expected.length)fail('Worker redirect evidence does not cover the exact approved redirect set');
      for(const item of expected){
        const rows=a.tests.filter(t=>t.sourcePath===item.sourcePath&&t.destinationPath===item.destinationPath);
        if(rows.length!==1||rows[0].status!=='PASS'||!rows[0].observedAtUtc)fail('Worker redirect check is missing or failed: '+item.sourcePath);
      }
      for(const proofRef of a.evidenceFiles){
        const proof=JSON.parse(await readFile(proofRef.path,'utf8'));
        const row=a.tests.find(t=>t.sourcePath===proof.sourcePath);
        if(!row||proof.passed!==true||proof.status!==301||proof.destinationPath!==row.destinationPath||proof.expectedSearch!=='?pcm_probe=1&repeat=a&repeat=b&encoded=%2F')fail('Worker redirect readback proof is invalid');
        if(!validWorkerRedirectLocation({previewOrigin:origin,location:proof.location,destinationPath:row.destinationPath,expectedSearch:proof.expectedSearch}))fail('Worker redirect destination or query preservation is invalid');
      }
    }
    if(name==='browser'&&(!assignments.routes.every(r=>a.routes?.includes(r))||a.browserInteractionPerformed!==true)) fail('Browser interaction evidence is missing required routes');
    if(name==='browser')for(const route of assignments.routes){
      const checks=assignments.byRoute[route]??[];
      const expected=pageIdentity(validateProbe(route).toString());
      const expectedTitle=expectedPageTitle(route,expected.title,expectedHomepageTitle);
      if(checks.includes('page-title')&&(!expectedTitle||!expected.h1))fail('Required route title/H1 is missing in captured candidate HTML');
      for(const check of checks){
        const rows=a.tests.filter(t=>t.name===check&&t.route===route);if(rows.length!==1)fail('Required browser check missing or duplicated: '+check);
        const t=rows[0];if(t.status!=='PASS'||t.versionId!==state.versionId||t.url!==origin+route||t.candidateManifestSha256!==plan.candidateManifestSha256)fail('Browser check failed or belongs to another candidate: '+check);
        assertArtifactWithinEvidenceWindow(t.verifiedAtUtc,freshnessTimeline);await evidenceFiles(t.evidenceFiles,plan.candidatePackage);
        if(!t.browserEnvironment?.browser||!t.browserEnvironment?.version||!t.browserEnvironment?.platform)fail('Browser check environment is missing');
        if(check==='page-title'&&t.actual!==expectedTitle)fail('Browser page title differs from candidate HTML or explicit homepage title expectation');
        if(check==='page-h1'&&t.actual!==expected.h1)fail('Browser H1 differs from candidate HTML');
        if(check==='changed-content'){
          const expectedChange=policy.riskAssessment?.content;
          if(!expectedChange||t.changedContentObserved!==true)fail('Changed content was not observed');
          if(expectedChange.kind==='footer-link-added'&&(t.observedHref!==expectedChange.href||t.observedLabel!==expectedChange.label))fail('Changed link evidence differs from the approved content change');
          if(expectedChange.kind==='static-text-updated'&&t.observedText!==expectedChange.after)fail('Changed text evidence differs from the approved content change');
        }
        if(check==='navigation'&&(t.navigationSucceeded!==true||!isValidNavigationDestination(t.destinationUrl,origin)))fail('Navigation evidence failed');
        if(check==='estimate-form'){
          if(t.interactionPerformed!==true)fail('Estimate interaction evidence missing');
          const baselineFormProfile=await acceptedBaselineEstimateFormProfile(route,baseline);
          validateEstimateValidationEvidence(route,t,{baselineFormProfile,origin});
          if(required.includes('submission')){
            if(t.getHandoffObserved!==true||!t.formValues?.from||!t.formValues?.to||!t.formValues?.homeSize||t.handoff?.method!=='GET'||t.handoff?.responseStatus!==200||t.handoff?.actionUrl!==origin+'/contact/'||t.handoff?.responseUrl!==t.handoff?.requestUrl)fail('Candidate estimate GET handoff evidence is missing or invalid');
            const submitted=new URL(t.handoff.requestUrl);
            if(submitted.origin!==origin||submitted.pathname!=='/contact/'||submitted.searchParams.get('from')!==t.formValues.from||submitted.searchParams.get('to')!==t.formValues.to||submitted.searchParams.get('homeSize')!==t.formValues.homeSize)fail('Estimate GET values differ from the observed form values');
            const slug=route.match(/\/([a-z-]+)-to-([a-z-]+)-movers\/$/i);
            if(route!=='/'&&(!slug||!t.formValues.from.toLowerCase().startsWith(slug[1].replaceAll('-',' '))||!t.formValues.to.toLowerCase().startsWith(slug[2].replaceAll('-',' '))))fail('Estimate form values do not match the required route direction');
          }
        }
        if(check==='estimate-cta-navigation') validateEstimateCtaNavigationEvidence(route,t,{origin});
        if(check==='chatbot-input'&&(t.opened!==true||t.textInputAccepted!==true))fail('Chatbot interaction evidence failed');
        if(check.endsWith('-layout')&&(!Array.isArray(t.blockingDefects)||t.blockingDefects.length||!Number.isFinite(t.viewport?.height)||t.viewport.height<1||(check==='desktop-layout'?!(t.viewport.width>=1024):!(t.viewport.width>0&&t.viewport.width<=480))))fail('Desktop/mobile layout evidence failed');
        if(check==='console-errors'&&(!Array.isArray(t.materialErrors)||t.materialErrors.length))fail('Material browser console errors remain');
      }
    }
    if(name==='browser')for(const route of assignments.newStaticRoutes){
      const htmlPath=`site-copy${route}index.html`,file=manifest.files.find(f=>f.path===htmlPath);
      if(!file)fail('Approved new static page is missing from the candidate manifest');
      for(const check of assignments.pageChecks){
        const rows=a.tests.filter(t=>t.name===check&&t.route===route);if(rows.length!==1)fail('Required new-page browser check missing or duplicated: '+check);
        const t=rows[0];if(t.status!=='PASS'||t.versionId!==state.versionId||t.url!==origin+route||t.candidateManifestSha256!==plan.candidateManifestSha256)fail('New-page browser check failed or belongs to another candidate: '+check);
        assertArtifactWithinEvidenceWindow(t.verifiedAtUtc,freshnessTimeline);await evidenceFiles(t.evidenceFiles,plan.candidatePackage);
        if(!t.browserEnvironment?.browser||!t.browserEnvironment?.version||!t.browserEnvironment?.platform)fail('New-page browser check environment is missing');
        if(check==='candidate-content'&&(t.actualSha256!==file.sha256||t.expectedSha256!==file.sha256))fail('New-page response does not match the exact approved candidate bytes');
        if(check==='illustration-rendered'&&(t.visible!==true||!Number.isFinite(t.width)||t.width<=0||!Number.isFinite(t.height)||t.height<=0||t.accessible!==true))fail('New-page illustration is missing, hidden, or inaccessible');
        if(check==='charity-link'&&(t.href!=='https://christmasbureau.com/'||t.visible!==true||t.target!=='_blank'||!t.rel?.includes('noopener')||!t.rel?.includes('noreferrer')))fail('New-page charity link does not match the approved destination');
      }
    }
    if(name==='submission'){
      if(a.requestSubmitted!==true||a.expectedResponseObserved!==true)fail('Submission behavior evidence is missing');
      const browserCheck=doc.checks.find(check=>check.name==='browser'),browserBytes=await readFile(browserCheck.artifact.path),browserArtifact=JSON.parse(browserBytes.toString('utf8'));
      for(const route of assignments.routes.filter(route=>assignments.byRoute[route]?.includes('estimate-form'))){
        const rows=a.tests.filter(t=>t.route===route&&t.name==='estimate-get-handoff');
        if(rows.length!==1||rows[0].status!=='PASS'||rows[0].method!=='GET'||rows[0].expectedResponseObserved!==true||rows[0].handoff?.responseStatus!==200)fail('Candidate estimate GET submission evidence is incomplete');
        const browserRows=browserArtifact.tests.filter(t=>t.route===route&&t.name==='estimate-form');
        if(browserRows.length!==1||JSON.stringify(rows[0].handoff)!==JSON.stringify(browserRows[0].handoff)||JSON.stringify(rows[0].formValues)!==JSON.stringify(browserRows[0].formValues))fail('Submission artifact differs from the candidate browser GET observation');
      }
    }
    if(['callback','email'].includes(name)){
      if(a.endToEndDeliveryConfirmed!==true||typeof a.deliveryReference!=='string'||!a.deliveryReference.trim())fail('End-to-end delivery has not been evidenced: '+name);
      assertArtifactWithinEvidenceWindow(a.deliveryConfirmedAtUtc,freshnessTimeline);await evidenceFiles(a.deliveryReceipts,plan.candidatePackage);
    }
    if(name!=='browser')for(const t of a.tests){
      if(t.versionId!==state.versionId||t.candidateManifestSha256!==plan.candidateManifestSha256||!t.url?.startsWith(origin+'/')||!t.browserEnvironment?.browser||!t.browserEnvironment?.version||!t.browserEnvironment?.platform)fail('Feature test evidence is missing candidate, URL or environment');
      assertArtifactWithinEvidenceWindow(t.verifiedAtUtc,freshnessTimeline);await evidenceFiles(t.evidenceFiles,plan.candidatePackage);
    }
  }
  return {status:'PASS',sha256:hash(bytes),evidencePath,phase,versionId:state.versionId,candidateManifestSha256:plan.candidateManifestSha256,origin,classification,checks:required,browserChecks:policy.browserChecks,verifiedAtUtc:doc.verifiedAtUtc,freshnessPolicy};
}
export async function probeProductionBytes(plan,fetcher=fetch) {
  const manifest=JSON.parse(await readFile(plan.candidateManifestPath,'utf8'));
  const paths=[...new Set([...(plan.smokeRequirements.routes??[]),...plan.approvedChanges.filter(c=>c.path.startsWith('site-copy/')).map(c=>'/'+c.path.slice(10))])];
  const probes=[];
  for(const path of paths){
    const url='https://purelycanadianmovers.com'+path;
    const response=await fetcher(url,{redirect:'manual',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)});
    if(response.status!==200||response.redirected)fail('Required production HTTP probe failed: '+path);
    const bytes=Buffer.from(await response.arrayBuffer()),assetPath='site-copy'+path+(path.endsWith('/')?'index.html':''),record=manifest.files.find(f=>f.path===assetPath);
    let verified=null;
    if(record){const isHtml=/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')??'')||path.endsWith('/')||/\.html?$/i.test(path);verified=verifyProductionHtml(bytes,record.sha256,isHtml);}
    probes.push({path,status:response.status,sha256:hash(bytes),rawResponseSha256:hash(bytes),comparisonSha256:verified?.comparisonSha256??hash(bytes),cloudflareInsightsBeaconApplied:verified?.cloudflareInsightsBeaconApplied??false,matchesRecordedBytes:record?true:null});
  }
  return {status:'PASS',verifiedAtUtc:new Date().toISOString(),probes};
}
async function recordPreviewSmokeUnprotected({ releaseDir, evidencePath, baseStatePath, baseStateSha256, policyOverride, sourceOwners, expectedHomepageTitle, sourceRootBindingSha256 }) {
  const plan=JSON.parse(await readFile(resolve(releaseDir,'release-plan.json'),'utf8'));
  const {releasePlanSha256,...unsigned}=plan;
  if(hash(Buffer.from(JSON.stringify(unsigned,null,2)+'\n'))!==releasePlanSha256)fail('Release plan changed before smoke review');
  const root=resolve(releaseDir),defaultState=resolve(root,'release-state-revalidated.json'),originalState=resolve(root,'release-state.json');
  const statePath=resolve(baseStatePath??await lstat(defaultState).then(()=>defaultState,e=>{if(e.code==='ENOENT')return originalState;throw e;}));
  const stateRelative=relative(root,statePath);if(stateRelative.startsWith('..')||isAbsolute(stateRelative)||![defaultState,originalState].includes(statePath))fail('Uploaded release state path is outside the guarded release records');
  const stateBytes=await readFile(statePath),state=JSON.parse(stateBytes.toString('utf8')),currentStateSha256=hash(stateBytes);
  if(baseStateSha256&&baseStateSha256!==currentStateSha256)fail('Uploaded release state changed while preview evidence was collected; recollect preview evidence');
  let checked=await validateSmoke({evidencePath,plan,state,phase:'preview',policyOverride,sourceOwners,expectedHomepageTitle});
  let acceptedEvidencePath=resolve(evidencePath);
  if (checked.freshnessPolicy.legacyCompatibility) {
    const originalBytes=await readFile(acceptedEvidencePath),original=JSON.parse(originalBytes.toString('utf8'));
    const bound={...original,freshnessPolicy:{...checked.freshnessPolicy,legacyCompatibility:undefined}};
    const target=join(dirname(acceptedEvidencePath),`preview-evidence-policy-bound-${randomUUID()}.json`);
    const boundBytes=Buffer.from(JSON.stringify(bound,null,2)+'\n');
    await writeFile(target,boundBytes,{flag:'wx'});
    acceptedEvidencePath=target;
    checked=await validateSmoke({evidencePath:acceptedEvidencePath,plan,state,phase:'preview',policyOverride,sourceOwners,expectedHomepageTitle});
  }
  if(sourceRootBindingSha256!==undefined&&!/^[a-f0-9]{64}$/i.test(sourceRootBindingSha256))fail('Separate source-root binding hash is invalid');
  const revised={...state,previewBaseReleaseStateSha256:currentStateSha256,previewSmokeSha256:checked.sha256,previewSmokeEvidencePath:acceptedEvidencePath,previewSmokeRiskClassification:checked.classification,previewSmokeRequiredChecks:checked.checks,previewSmokeFreshnessPolicy:checked.freshnessPolicy.id,...(sourceRootBindingSha256?{sourceRootBindingSha256}:{}),...(expectedHomepageTitle?.trim()?{previewSmokeExpectedHomepageTitle:expectedHomepageTitle.trim()}:{})};
  const out=resolve(releaseDir,'release-state-preview.json');
  const previous=await readFile(out).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  if(previous&&JSON.parse(previous).previewSmokeSha256===checked.sha256&&JSON.parse(previous).previewBaseReleaseStateSha256===currentStateSha256)return {...checked,promotionApprovalRequired:true,releaseStatePath:out,reused:true};
  await markOperationEffect();
  if(previous){
    const archive=resolve(releaseDir,'release-state-preview-history-'+hash(previous)+'.json');
    await writeFile(archive,previous,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    const pending=out+'.pending';await writeFile(pending,JSON.stringify(revised,null,2)+'\n',{flag:'wx'});await rename(pending,out);
  }else await writeFile(out,JSON.stringify(revised,null,2)+'\n',{flag:'wx'});
  return {...checked,evidencePath:acceptedEvidencePath,promotionApprovalRequired:true,releaseStatePath:out};
}

// Authoritative entry points share the environment-wide operation boundary.
export async function recordPreviewSmoke(options, dependencies = {}) {
  return protectOperation({ kind: 'PREVIEW', releaseDir: options.releaseDir, identityEvidencePath:options.evidencePath, identity: {} , expectedCandidateId: options.expectedCandidateId ?? null }, () => recordPreviewSmokeUnprotected(options, dependencies));
}
