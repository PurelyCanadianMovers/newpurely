export const OWNER_APPROVED_OVERLAY_CRITERIA_ID = 'owner-approved-floating-overlay-geometry-2026-12-10';

const geometry = /\b(overlap(?:s|ped|ping)?|collid(?:e|es|ed|ing)|cover(?:s|ed|ing)?|obscur(?:e|es|ed|ing))\b/i;
const functionalImpact = /\b(inaccessible|unreachable|cannot|can't|unable|not clickable|not tappable|unreadable|illegible|blocks?.{0,24}(?:click|tap|access|form|field|control|button|submit|navigation|menu)|prevents?.{0,24}(?:click|tap|access|form|field|control|button|submit|navigation|menu))\b/i;

function normalizeReviewNote(value) {
  let text = String(value ?? '').trim();
  if (/^PASS\b/i.test(text)) text = text.replace(/^PASS\b\s*/i, '').trim();
  if (text.startsWith('(') && text.endsWith(')')) text = text.slice(1, -1).trim();
  return text;
}

function isPositiveNoNewIssueNote(text) {
  return /^(?:pre-existing )?(?:sticky estimate\/(?:chat|chat overlay) (?:overlap|overlay)(?: remains)? deferred; )?(?:approved hero visible and readable|no new hero (?:issue|defect))$/i.test(text);
}

function isOverlayOnlyGeometryNote(text) {
  if (!geometry.test(text) || functionalImpact.test(text)) return false;
  const found = text.match(/\b(?:sticky estimate(?: bar)?|estimate bar|chat(?: button| launcher)?|chatbot launcher|call button)\b/gi) ?? [];
  return found.length >= 1;
}

export function reassessOwnerApprovedOverlayFindings(findings) {
  if (!Array.isArray(findings) || !findings.length) return { accepted: [], blocking: findings ?? [] };
  const accepted = [];
  const blocking = [];
  for (const finding of findings) {
    if (typeof finding !== 'string') { blocking.push(finding); continue; }
    const note = normalizeReviewNote(finding);
    if (isPositiveNoNewIssueNote(note) || isOverlayOnlyGeometryNote(note)) accepted.push(finding);
    else blocking.push(finding);
  }
  return { accepted, blocking };
}

