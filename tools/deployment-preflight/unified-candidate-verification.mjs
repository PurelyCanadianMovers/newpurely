import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const REPORT_SCHEMA = 'pcm-candidate-verification/v1';
export const AUTHORIZATION_NOTICE = 'Verification does not grant authorization for any consequential operation.';
export const EXIT_CODES = Object.freeze({ PASS: 0, PASS_WITH_ACCEPTED_LIMITATIONS: 0, FAIL: 1, BLOCKED: 2, INCOMPLETE: 3, STALE: 4 });
const OUTCOMES = new Set(['PASS','FAIL','STALE','UNAVAILABLE','INAPPLICABLE']);
const INAPPLICABLE_POLICIES = Object.freeze({
  'historical-asset-inventory':{limitation:'historical-asset-inventory-owner-attested',
    stages:['PREPARED','BEFORE_UPLOAD','UPLOADED','PREVIEW_VERIFIED','BEFORE_PROMOTION',
      'PRODUCTION_PENDING','PRODUCTION_CONFIRMED','CLOSED','NO_CHANGES','ROLLED_BACK']},
});
const LOCAL = ['candidate-identity','package-integrity','baseline-integrity','ownership-authority','tooling-integrity','source-integrity','local-tests'];
const UPLOADED = ['uploaded-version','release-plan-binding','uploaded-configuration'];
const PREVIEW = ['protected-preview','smoke-evidence'];
const PRODUCTION = ['production-confirmation','production-smoke','public-byte-checks','rollback-evidence'];
export const STAGE_CHECKS = Object.freeze({
  PREPARED: [...LOCAL],
  BEFORE_UPLOAD: [...LOCAL,'production-preflight','account-binding','rollback-availability'],
  UPLOADED: [...LOCAL,...UPLOADED],
  PREVIEW_VERIFIED: [...LOCAL,...UPLOADED,...PREVIEW],
  BEFORE_PROMOTION: [...LOCAL,...UPLOADED,...PREVIEW,'production-preflight','account-binding','live-uploaded-version','rollback-availability'],
  PRODUCTION_PENDING: [...LOCAL,...UPLOADED,'post-promotion-state','production-live','rollback-availability'],
  PRODUCTION_CONFIRMED: [...LOCAL,...UPLOADED,'post-promotion-state','production-live',...PRODUCTION],
  CLOSED: [...LOCAL,...UPLOADED,'post-promotion-state','production-live',...PRODUCTION,'baseline-acceptance','closeout-record'],
  UPLOADED_INCOMPLETE: [...LOCAL,...UPLOADED,'release-state-reconciliation'],
  NO_CHANGES: [...LOCAL],
  ROLLED_BACK: [...LOCAL,'rollback-record'],
});
const STATES = Object.freeze({
  PREPARED_FOR_REVIEW:'PREPARED', UPLOADED_VERIFIED_NOT_PROMOTED:'UPLOADED',
  PREVIEW_VERIFIED_NOT_PROMOTED:'PREVIEW_VERIFIED', UPLOADED_INCOMPLETE_NOT_PROMOTED:'UPLOADED_INCOMPLETE', PROMOTED_VERIFIED:'PRODUCTION_PENDING',
  PRODUCTION_CONFIRMED_BASELINE_PENDING:'PRODUCTION_CONFIRMED', CLOSED:'CLOSED',
  NO_CHANGES:'NO_CHANGES', ROLLED_BACK_VERIFIED:'ROLLED_BACK',
});
export function selectStage(state, requested = null) {
  const stage = STATES[state];
  if (!stage) throw new Error('Unsupported or uncertain lifecycle state');
  if (requested === null || requested === stage) return stage;
  if (requested === 'BEFORE_UPLOAD' && stage === 'PREPARED') return requested;
  if (requested === 'BEFORE_PROMOTION' && stage === 'PREVIEW_VERIFIED') return requested;
  throw new Error('Requested verification stage is incompatible with the lifecycle state');
}
export function aggregate(checks, { blocked = false, limitations = [], stage = null } = {}) {
  if (blocked || !Array.isArray(checks) || checks.some(c => !OUTCOMES.has(c.outcome)
      || (c.outcome === 'INAPPLICABLE' && (!c.justification || c.mandatory ||
        INAPPLICABLE_POLICIES[c.id]?.limitation !== c.justification ||
        !limitations.includes(c.justification) || !INAPPLICABLE_POLICIES[c.id]?.stages.includes(stage))))) return 'BLOCKED';
  const mandatory = checks.filter(c => c.mandatory);
  if (mandatory.some(c => c.outcome === 'FAIL')) return 'FAIL';
  if (mandatory.some(c => c.outcome === 'STALE')) return 'STALE';
  if (mandatory.some(c => c.outcome === 'UNAVAILABLE' || c.outcome === 'INAPPLICABLE')) return 'INCOMPLETE';
  if (checks.some(c => c.outcome === 'FAIL')) return 'FAIL';
  return limitations.length ? 'PASS_WITH_ACCEPTED_LIMITATIONS' : 'PASS';
}
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function contains(root, path) {
  const r = relative(resolve(root),resolve(path));
  return r === '' || (r !== '..' && !r.startsWith('..'+sep) && !isAbsolute(r));
}
async function ordinary(path) {
  const st=await lstat(path);
  if(st.isSymbolicLink() || st.isReparsePoint?.() || resolve(await realpath(path)).toLowerCase()!==resolve(path).toLowerCase())
    throw new Error('Evidence contains a link or noncanonical path');
  return st;
}
// This session only retains bytes for this invocation. A final re-read detects changes
// to all watched files and directory membership before any result is returned.
export class EvidenceSession {
  constructor(roots) { this.roots=roots.map(root=>resolve(root));this.files=new Map();this.trees=new Map();this.refs=new Map(); }
  permitted(path) {
    if(!isAbsolute(path??'') || !this.roots.some(root=>contains(root,path))) throw new Error('Evidence path is outside approved roots');
    return resolve(path);
  }
  async read(path, label = null, observedAtUtc = null) {
    path=this.permitted(path);
    if(!this.files.has(path)) {
      const st=await ordinary(path);if(!st.isFile()) throw new Error('Evidence is not an ordinary file');
      const bytes=await readFile(path);this.files.set(path,{bytes,sha256:digest(bytes)});
    }
    const entry=this.files.get(path);
    if(label) this.refs.set(label,{source:label,sha256:entry.sha256,observedAtUtc:observedAtUtc??null});
    return entry.bytes;
  }
  async tree(path) {
    path=this.permitted(path);
    const scan=async p=>{
      const st=await ordinary(p);
      if(st.isFile()) return [[relative(path,p).replaceAll('\\','/'),digest(await readFile(p))]];
      if(!st.isDirectory()) throw new Error('Evidence contains a nonordinary entry');
      const rows=[['directory:'+relative(path,p).replaceAll('\\','/'),'']];
      for(const name of (await readdir(p)).sort()) rows.push(...await scan(join(p,name)));
      return rows;
    };
    const hash=async()=>digest(JSON.stringify(await scan(path)));
    if(!this.trees.has(path))this.trees.set(path,{hash:await hash(),rescan:hash});
  }
  async stable() {
    for(const [p,e] of this.files) {
      const st=await ordinary(p);if(!st.isFile()||digest(await readFile(p))!==e.sha256)throw new Error('Evidence changed during verification');
    }
    for(const e of this.trees.values())if(await e.rescan()!==e.hash)throw new Error('Evidence changed during verification');
  }
  references(now=Date.now()) {
    return [...this.refs.values()].sort((a,b)=>a.source.localeCompare(b.source,'en')).map(r=>{
      const ms=Date.parse(r.observedAtUtc??'');
      return {...r,ageSeconds:Number.isFinite(ms)&&ms<=now?Math.floor((now-ms)/1000):null};
    });
  }
}
export function errorOutcome(error) {
  if(error?.code==='ENOENT')return 'UNAVAILABLE';
  if(/\bstale\b|expired|collection exceeded|too long after/i.test(error?.message??''))return 'STALE';
  return 'FAIL';
}
export function makeCheck(id, outcome, {mandatory=true, justification=null, source='retained'}={}) {
  if(!OUTCOMES.has(outcome))throw new Error('Unsupported check outcome');
  return {id,mandatory,outcome,source,...(justification?{justification}:{})};
}
export function buildReport({candidateId,preparationId,stage,checks,limitations=[],evidence=[],blocked=false,live=false,
  historicalValidity='NOT_EVALUATED',currentEligibilityAllowed=true,identityContext=null}) {
  const required=STAGE_CHECKS[stage];
  const ids=checks.filter(c=>c.mandatory).map(c=>c.id);
  const invalid=!required || required.some(id=>ids.filter(x=>x===id).length!==1) || ids.some(id=>!required.includes(id));
  const result=aggregate(checks,{blocked:blocked||invalid,limitations,stage});
  const successful=result==='PASS'||result==='PASS_WITH_ACCEPTED_LIMITATIONS';
  let eligibility='NOT_ELIGIBLE',next='Inspect the verification findings and use the existing guarded recovery or preparation workflow.';
  if(successful) {
    eligibility=!currentEligibilityAllowed?'NOT_ELIGIBLE':stage==='BEFORE_UPLOAD'?'READY_FOR_SEPARATE_UPLOAD_REVIEW':
      stage==='BEFORE_PROMOTION'?'READY_FOR_SEPARATE_PROMOTION_REVIEW':
      ['CLOSED','NO_CHANGES','ROLLED_BACK'].includes(stage)?'NO_FURTHER_RELEASE_ACTION':'REVIEW_ONLY';
    const actions={
      PREPARED:'Run check with --live true before requesting separate upload approval.',
      BEFORE_UPLOAD:'Review the candidate and request separate owner upload approval.',
      UPLOADED:'Collect protected preview evidence through the existing guarded workflow.',
      PREVIEW_VERIFIED:'Run check with --live true to review promotion prerequisites.',
      BEFORE_PROMOTION:'Review all prerequisites and request separate owner promotion approval.',
      PRODUCTION_PENDING:'Run check with --live true and review production confirmation evidence.',
      PRODUCTION_CONFIRMED:'Review the confirmation before separately authorized baseline acceptance and closeout.',
      CLOSED:'No further release action.',NO_CHANGES:'No further release action.',ROLLED_BACK:'No further release action.'
    };
    next=currentEligibilityAllowed?(actions[stage]??'Inspect the existing guarded recovery workflow.'):'Inspect historical evidence only; prepare a new candidate for any future release.';
  } else if(result==='STALE'||result==='INCOMPLETE') next='Obtain the missing or fresh evidence using the existing guarded verification workflow.';
  return {schema:REPORT_SCHEMA,candidateId,preparationId,stage,result,technicalEligibility:eligibility,
    authorization:'NOT_EVALUATED',authorizationNotice:AUTHORIZATION_NOTICE,historicalValidity,identityContext,
    nextPermittedAction:next,mode:live?'LIVE_GET_ONLY':'RETAINED_ONLY',
    mandatoryChecks:checks.filter(c=>c.mandatory),contextualChecks:checks.filter(c=>!c.mandatory),
    acceptedLimitations:[...limitations].sort(),evidence,exitCode:EXIT_CODES[result]};
}
export function renderVerificationReport(r) {
  const lines=['PCM Candidate Verification','Candidate: '+(r.candidateId??'unresolved'),
    'Preparation: '+(r.preparationId??'unresolved'),'Stage: '+r.stage,'Result: '+r.result,
    'Technical eligibility: '+r.technicalEligibility,'Historical validity: '+r.historicalValidity,
    'Authorization: '+r.authorization,'Mode: '+r.mode,r.authorizationNotice];
  for(const [title,checks] of [['Mandatory checks',r.mandatoryChecks],['Contextual checks',r.contextualChecks]]) {
    lines.push(title);for(const c of checks)lines.push('  '+c.id+'  '+c.outcome+(c.justification?' ('+c.justification+')':''));
  }
  if(r.acceptedLimitations.length)lines.push('Accepted limitations: '+r.acceptedLimitations.join(', '));
  lines.push('Evidence');for(const e of r.evidence)lines.push('  '+e.source+'  '+e.sha256+'  age(s) '+(e.ageSeconds??'unknown'));
  lines.push('Next permitted action: '+r.nextPermittedAction);return lines.join('\n');
}
export async function evaluateChecks(stage, validators, {live=false}={}) {
  const required=STAGE_CHECKS[stage];if(!required)throw new Error('Unsupported verification stage');
  const checks=[];
  for(const id of required) {
    const validator=validators[id];
    if(!validator){checks.push(makeCheck(id,'UNAVAILABLE'));continue;}
    try {
      const result=await validator({live});
      // A missing result or an inapplicable mandatory check cannot become PASS.
      checks.push(makeCheck(id,result?.outcome??'UNAVAILABLE',{source:result?.source??'retained',justification:result?.justification??null}));
    } catch(error){checks.push(makeCheck(id,errorOutcome(error)));}
  }
  return checks;
}
