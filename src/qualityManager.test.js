import test from 'node:test';
import assert from 'node:assert/strict';
import { createQualityController, detectInitialTier, resolveLinkedQuality } from './qualityManager.js';

test('the featured ride adapts on mobile and keeps Ultra on desktop', () => {
  assert.equal(resolveLinkedQuality('desktop-ultra', { coarsePointer: true }), 'auto');
  assert.equal(resolveLinkedQuality('desktop-ultra', { mobile: true }), 'auto');
  assert.equal(resolveLinkedQuality('desktop-ultra', { coarsePointer: false, mobile: false }), 'ultra');
  for (const mode of [null, 'auto', 'performance', 'balanced', 'high', 'ultra']) {
    assert.equal(resolveLinkedQuality(mode, { coarsePointer: true }), mode);
  }
});

test('desktop hardware defaults to ultra while coarse-pointer mobile defaults to balanced', () => {
  assert.equal(detectInitialTier({ coarsePointer: false, smallViewport: false, deviceMemory: 8 }), 'ultra');
  assert.equal(detectInitialTier({ coarsePointer: true, smallViewport: true, deviceMemory: 6 }), 'balanced');
  assert.equal(detectInitialTier({ coarsePointer: false, softwareRenderer: true }), 'performance');
});

test('adaptive quality steps down smoothly on sustained slow frames and respects manual ultra lock', () => {
  const events = [];
  const qc = createQualityController({
    initialMode: 'auto',
    envInfo: { coarsePointer: false, smallViewport: false },
    onChange: state => events.push(state.tier)
  });
  assert.equal(qc.tier, 'ultra');

  // Two consecutive slow 1.3s windows at ~30 FPS should step down ultra -> high
  for (let windowIdx = 0; windowIdx < 2; windowIdx++) {
    for (let f = 0; f < 40; f++) qc.recordFrame(1 / 30, true);
  }
  assert.equal(qc.tier, 'high');
  assert.deepEqual(events, ['high']);

  // Manual lock to ultra overrides adaptive downshift immediately
  qc.setMode('ultra');
  assert.equal(qc.tier, 'ultra');
  for (let f = 0; f < 120; f++) qc.recordFrame(1 / 25, true);
  assert.equal(qc.tier, 'ultra');
});

test('reduced motion state updates cleanly without changing quality preset unexpectedly', () => {
  let count = 0;
  const qc = createQualityController({ initialMode: 'ultra', reducedMotion: false, onChange: () => count++ });
  assert.equal(qc.reducedMotion, false);
  qc.setReducedMotion(true);
  assert.equal(qc.reducedMotion, true);
  assert.equal(qc.tier, 'ultra');
  assert.equal(count, 1);
});
