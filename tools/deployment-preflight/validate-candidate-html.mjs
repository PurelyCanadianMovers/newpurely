import assert from 'node:assert/strict';
import { parse } from 'parse5';

// Parse without executing scripts or fetching resources. Restrict new syntax
// checks to the document title; unrelated legacy markup is not reclassified.
export function validateCandidateHtml(html) {
  const errors=[];
  const document=parse(html,{sourceCodeLocationInfo:true,onParseError:e=>errors.push(e)});
  const elements=[];
  function visit(node){
    if(node.namespaceURI==='http://www.w3.org/1999/xhtml')elements.push(node);
    for(const child of node.childNodes??[])visit(child);
    // Template content is a separate inert fragment, not the document title.
  }
  visit(document);
  const root=elements.find(n=>n.tagName==='html'),body=elements.find(n=>n.tagName==='body');
  assert(root?.sourceCodeLocation?.startTag,'Missing explicit HTML document element');
  assert(body?.sourceCodeLocation?.startTag,'Missing explicit HTML body element');
  const titles=elements.filter(n=>n.tagName==='title');
  assert.equal(titles.length,1,'Expected exactly one document title');
  const title=titles[0],location=title.sourceCodeLocation;
  assert.equal(title.parentNode?.tagName,'head','Document title must be in the head');
  assert(location?.startTag&&location?.endTag,'Document title must have a closing tag');
  assert(!errors.some(e=>e.startOffset>=location.startOffset&&e.startOffset<location.endOffset),'Malformed document title');
  const text=title.childNodes.map(n=>n.value??'').join('');
  assert(text.trim().length>0,'Document title must not be empty');
  return {title:text};
}
