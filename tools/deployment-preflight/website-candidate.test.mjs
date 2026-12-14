import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateCandidateHtml } from './validate-candidate-html.mjs';

// Candidate-only tests: no source generation, browser submissions, or network.
test('changed website assets have valid local structure and dependencies',async t=>{
  if(!process.env.PCM_QA_SITE_ROOT){t.skip('Invoked by workflow with explicit isolated candidate');return;}
  const root=resolve(process.env.PCM_QA_SITE_ROOT),changes=JSON.parse(process.env.PCM_QA_CHANGED_PATHS??'[]');
  for(const path of changes){
    if(path==='worker/index.mjs'){
      const packageRoot=resolve(process.env.PCM_QA_PACKAGE_ROOT??'');assert(packageRoot,'Worker test requires the isolated candidate package root');
      const file=join(packageRoot,'worker','index.mjs'),bytes=await readFile(file);assert(bytes.length>0,'Changed Worker source is empty');
      const syntax=spawnSync(process.execPath,['--check',file],{encoding:'utf8',windowsHide:true});assert.equal(syntax.status,0,'Worker JavaScript syntax check failed');continue;
    }
    assert(path.startsWith('site-copy/'));const file=join(root,path.slice(10));const bytes=await readFile(file);
    assert(bytes.length>0,'Changed asset is empty');
    if(/\.m?js$/.test(path)){const r=spawnSync(process.execPath,['--check',file],{encoding:'utf8',windowsHide:true});assert.equal(r.status,0,'JavaScript syntax check failed');}
    if(path.endsWith('.html')){const html=bytes.toString();validateCandidateHtml(html);for(const m of html.matchAll(/(?:src|href)=["']\/(assets\/[^?"'#]+)(?:[^"']*)["']/g))assert((await stat(join(root,m[1]))).isFile(),'Missing referenced candidate asset');}
  }
});
