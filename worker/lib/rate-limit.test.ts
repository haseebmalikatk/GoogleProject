import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyRateLimitState,
  evaluateRateLimit,
  RATE_WINDOW_MS,
} from './rate-limit';

test('enforces 20 extract and 10 apply limits independently per hour', () => {
  let state = createEmptyRateLimitState();
  const baseTime = 1_700_000_000_000;

  for (let i = 0; i < 20; i += 1) {
    const decision = evaluateRateLimit(state, 'extract', baseTime + i * 1000);
    assert.equal(decision.allowed, true);
    state = decision.nextState;
  }

  const extractBlocked = evaluateRateLimit(state, 'extract', baseTime + 25_000);
  assert.equal(extractBlocked.allowed, false);
  assert.equal(extractBlocked.remaining, 0);
  assert.ok(extractBlocked.retryAfterSeconds > 0);

  // Apply bucket is still independent and has 10 requests available
  for (let i = 0; i < 10; i += 1) {
    const decision = evaluateRateLimit(state, 'apply', baseTime + i * 1000);
    assert.equal(decision.allowed, true);
    state = decision.nextState;
  }

  const applyBlocked = evaluateRateLimit(state, 'apply', baseTime + 25_000);
  assert.equal(applyBlocked.allowed, false);

  // After 1 hour window elapses past all 20 prior requests, bucket resets to full capacity
  const afterWindow = evaluateRateLimit(
    state,
    'extract',
    baseTime + 20_000 + RATE_WINDOW_MS + 1000,
  );
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 19);
});
