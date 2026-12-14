import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateCandidateHtml } from './validate-candidate-html.mjs';

const doc=title=>'<!doctype html><html><head>'+title+'</head><body><h1>Page</h1></body></html>';
// Exact title structure observed in the retained Calgary -> Toronto page.
const realTitle='<title data-pcm-authoritative-route-title="Calgary to Toronto Movers | Purely Canadian Movers">Calgary to Toronto Movers | Purely Canadian Movers</title>';
for(const [name,title,expected] of [
  ['existing Calgary route attributes',realTitle,'Calgary to Toronto Movers | Purely Canadian Movers'],
  ['quoted greater-than and ampersand','<title data-note="a > b" lang="en">A &amp; B</title>','A & B'],
  ['mixed case and multiline attributes','<TITLE\n lang=EN data-test=ok>Valid title</TITLE>','Valid title'],
  ['ordinary title','<title>Valid title</title>','Valid title'],
  ['comment and script title lookalikes','<!-- <title>Fake</title> --><script>const x="<title>Fake</title>";</script>'+realTitle,'Calgary to Toronto Movers | Purely Canadian Movers'],
])test('HTML accepts '+name,()=>assert.equal(validateCandidateHtml(doc(title)).title,expected));
for(const [name,title] of [
  ['missing',''],['empty','<title></title>'],['whitespace','<title> \n\t</title>'],
  ['decoded whitespace','<title>&nbsp;&#32;</title>'],['duplicate','<title>One</title><title>Two</title>'],
  ['unclosed','<title>Missing end'],['duplicate attributes','<title lang="en" lang="fr">Invalid</title>'],
  ['malformed attribute','<title data-value="x"bad>Invalid</title>'],['unclosed attribute','<title data-value="unterminated>Invalid</title>'],
  ['fake title only','<!-- <title>Fake</title> --><script>const x="<title>Fake</title>";</script>'],
])test('HTML rejects '+name,()=>assert.throws(()=>validateCandidateHtml(doc(title))));
test('HTML rejects a title in the body or a second body title',()=>{
  assert.throws(()=>validateCandidateHtml('<html><head></head><body><title>Wrong place</title></body></html>'));
  assert.throws(()=>validateCandidateHtml(doc(realTitle).replace('</body>','<title>Second</title></body>')));
});
test('SVG titles and inert templates do not replace or duplicate the document title',()=>{
  assert.equal(validateCandidateHtml(doc(realTitle).replace('</body>','<svg><title>Icon</title></svg><template><title>Inert</title></template></body>')).title,'Calgary to Toronto Movers | Purely Canadian Movers');
  assert.throws(()=>validateCandidateHtml(doc('').replace('</body>','<svg><title>Icon only</title></svg></body>')));
});
test('explicit document and body remain required',()=>{
  assert.throws(()=>validateCandidateHtml('<title>Title only</title>'));
  assert.throws(()=>validateCandidateHtml('<html><head><title>Title</title></head></html>'));
});
test('representative attributed route title parses without a template dependency',()=>{
  const html=doc(realTitle);
  assert(html.includes(realTitle));assert.equal(validateCandidateHtml(html).title,'Calgary to Toronto Movers | Purely Canadian Movers');
});
test('candidate subprocess retains dependency checks after accepting attributed title',async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-title-'));t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'page'));await writeFile(join(root,'page/index.html'),doc(realTitle).replace('</head>','<script src="/assets/missing.js"></script></head>'));
  const env={...process.env,PCM_QA_SITE_ROOT:root,PCM_QA_CHANGED_PATHS:JSON.stringify(['site-copy/page/index.html'])};delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--test',resolve('tools/deployment-preflight/website-candidate.test.mjs')],{encoding:'utf8',windowsHide:true,env});
  assert.equal(result.status,1,result.stdout+result.stderr);assert.match(result.stdout+result.stderr,/ENOENT|Missing referenced candidate asset/);
});
