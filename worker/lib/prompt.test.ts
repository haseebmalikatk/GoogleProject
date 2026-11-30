import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildApplyPrompt,
  classifyGeminiError,
  normalizeBBox,
  parseAndNormalizeExtraction,
} from './prompt';

test('normalizeBBox clamps out-of-range coordinates into 0..1', () => {
  const bbox = normalizeBBox([-0.2, 0.9, 1.5, 0.5]);
  assert.equal(bbox[0], 0);
  assert.equal(bbox[1], 0.9);
  assert.ok(bbox[2] <= 1);
  assert.ok(bbox[3] <= 0.1 + 0.0001);
});

test('parseAndNormalizeExtraction deduplicates keys and preserves groups', () => {
  const raw = JSON.stringify({
    layout: 'single',
    face: 'front',
    fields: [
      { key: 'code', label: 'Code', value: 'A-100', group: 'header', bbox: [0.1, 0.1, 0.2, 0.05] },
      { key: 'code', label: 'Secondary Code', value: 'B-200', group: 'dense monospace block', bbox: [0.1, 0.8, 0.8, 0.08] },
    ],
  });
  const parsed = parseAndNormalizeExtraction(raw);
  assert.equal(parsed.layout, 'single');
  assert.equal(parsed.face, 'front');
  assert.equal(parsed.fields.length, 2);
  assert.equal(parsed.fields[0]?.key, 'code');
  assert.equal(parsed.fields[1]?.key, 'code_2');
  assert.equal(parsed.fields[1]?.group, 'dense monospace block');
});

test('buildApplyPrompt includes exact replacement instructions for inpaint and full modes', () => {
  const fields = [
    {
      key: 'recipient_name',
      label: 'Recipient',
      value: 'Clara Vance',
      bbox: [0.12, 0.24, 0.35, 0.06] as [number, number, number, number],
    },
  ];

  const inpaintPrompt = buildApplyPrompt(fields, 'inpaint');
  assert.match(inpaintPrompt, /in place/i);
  assert.match(inpaintPrompt, /replace the text at the region described by \[x=0\.1200, y=0\.2400, w=0\.3500, h=0\.0600\] with 'Clara Vance'/);
  assert.match(inpaintPrompt, /preserve font, weight, colour, perspective, spacing and background texture; keep every unedited field pixel-identical\./);

  const fullPrompt = buildApplyPrompt(fields, 'full');
  assert.match(fullPrompt, /Regenerate the full frame/i);
  assert.match(fullPrompt, /replace the text at the region described by/);
});

test('classifyGeminiError maps timeout, safety, and quota errors to exact error codes', () => {
  const timeout = classifyGeminiError(new Error('Request DEADLINE_EXCEEDED'));
  assert.equal(timeout.code, 'UPSTREAM_TIMEOUT');
  assert.equal(timeout.status, 504);
  assert.equal(timeout.retryable, true);

  const safety = classifyGeminiError(new Error('Blocked by SAFETY policy'));
  assert.equal(safety.code, 'SAFETY_BLOCKED');
  assert.equal(safety.status, 422);

  const quota = classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED: quota exceeded'));
  assert.equal(quota.code, 'QUOTA_EXCEEDED');
  assert.equal(quota.status, 429);
});
