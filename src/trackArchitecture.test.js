import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { parseStructureText } from './pdbParser.js';
import { parseChromosomeFile } from './chromosome.js';
import { buildCoasterTrack, sampleTrackAtU } from './coasterMath.js';
import {
  buildExtrudedRailGeometry,
  createTrackTieSystem
} from './trackArchitecture.js';

test('extruded PBR rail geometry emits monotonic arc-length UVs and valid normals', async () => {
  const pdb = await readFile(new URL('../public/pdbs/1MBN.pdb', import.meta.url), 'utf8');
  const structure = parseStructureText(pdb, '1MBN.pdb');
  const track = buildCoasterTrack(structure, 'A', { closeLoop: true });
  const colors = Array.from({ length: track.M }, () => new THREE.Color('#ff3d8b'));

  const geom = buildExtrudedRailGeometry(track, null, colors, -0.48, 0, 0.068, 16);
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');
  assert.ok(pos.count > 1000);
  assert.equal(pos.count, uv.count);

  const stride = 17;
  let prevArc = -1;
  for (let r = 0; r < 25; r++) {
    const arc = uv.getY(r * stride);
    assert.ok(Number.isFinite(arc) && arc > prevArc);
    prevArc = arc;
  }
  geom.dispose();
});

function positions(mesh) {
  const matrix = new THREE.Matrix4();
  const result = new Set();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    assert.ok(matrix.elements.every(Number.isFinite));
    assert.ok(Math.abs(matrix.determinant() - 1) < 1e-5);
    result.add(matrix.elements.slice(12, 15).join(','));
  }
  assert.equal(result.size, mesh.count, 'no duplicate tie positions');
  return result;
}

function checkStreaming(track, budget) {
  const system = createTrackTieSystem(track, 0.48, 0.42, budget);
  assert.equal(system.usesStreaming, true);
  const [compact, detail] = system.group.children;
  const intervals = Math.round(track.totalLength / 1.08);
  const slots = track.closeLoop ? intervals : intervals + 1;
  assert.equal(detail.count, budget);
  assert.ok(detail.geometry.attributes.position.count > compact.geometry.attributes.position.count);

  system.updateNearField(0, false);
  assert.equal(detail.visible, false);
  const overview = positions(compact);
  assert.equal(overview.size, Math.min(slots, 4200));

  // Cross the seam both ways, reverse inside the same window, seek to a
  // distant section, and verify the exact compact/detail union each time.
  for (const center of [0, 1, 3, 1, intervals - 1, 0, intervals, Math.floor(intervals / 2), 0]) {
    system.updateNearField(center / intervals);
    assert.equal(detail.visible, true);
    const front = center - Math.floor(budget * 0.42);
    const first = track.closeLoop ? front : THREE.MathUtils.clamp(front, 0, slots - budget);
    const expectedNear = new Set();
    const expectedFar = new Set(overview);
    for (let i = 0; i < budget; i++) {
      const slot = THREE.MathUtils.euclideanModulo(first + i, slots);
      const point = sampleTrackAtU(track, slot / intervals).position.toArray().map(Math.fround).join(',');
      expectedNear.add(point);
      expectedFar.delete(point);
    }
    assert.deepEqual(positions(detail), expectedNear);
    assert.deepEqual(positions(compact), expectedFar);
  }
  system.updateNearField(0, false);
  assert.deepEqual(positions(compact), overview);
}

test('whole chromosomes use the same tie lattice at both levels, including the closed seam', async () => {
  const data = await readFile(new URL('../public/chromosomes/catalog/contessoto-a549-chr1.cndb', import.meta.url));
  const chr = await parseChromosomeFile(new File([data], 'contessoto-a549-chr1.cndb'));
  checkStreaming(buildCoasterTrack(chr, chr.chains[0].id, { closeLoop: true, smoothing: 0.9 }), 160);
});

test('1MBN respects the tie budget on open and closed tracks, including near-full windows', async () => {
  const pdb = await readFile(new URL('../public/pdbs/1MBN.pdb', import.meta.url), 'utf8');
  const structure = parseStructureText(pdb, '1MBN.pdb');
  const track = buildCoasterTrack(structure, 'A');
  checkStreaming(track, 300);
  checkStreaming(track, Math.round(track.totalLength / 1.08) - 1);
  checkStreaming(buildCoasterTrack(structure, 'A', { closeLoop: false }), 83);
  const full = createTrackTieSystem(track, 0.48, 0.42, 2000);
  assert.equal(full.usesStreaming, false);
  assert.equal(full.group.children.length, 1);
  assert.equal(positions(full.group.children[0]).size, Math.round(track.totalLength / 1.08));
});

test('one-slot advances only upload entering ties and repeated frames do no work', async () => {
  const pdb = await readFile(new URL('../public/pdbs/1MBN.pdb', import.meta.url), 'utf8');
  const track = buildCoasterTrack(parseStructureText(pdb, '1MBN.pdb'), 'A');
  const system = createTrackTieSystem(track, 0.48, 0.42, 160);
  const [far, near] = system.group.children.map(mesh => mesh.instanceMatrix);
  for (const attr of [far, near]) attr.onUploadCallback();
  const step = 1 / Math.round(track.totalLength / 1.08);
  for (const u of [step, 0, 1 - step, 0]) {
    system.updateNearField(u);
    assert.equal(near.updateRanges.length, 1);
    assert.equal(near.updateRanges[0].count, 16);
    assert.ok(far.updateRanges.length <= 4);
    const versions = [far.version, near.version];
    for (const attr of [far, near]) attr.onUploadCallback();
    system.updateNearField(u);
    assert.deepEqual([far.version, near.version], versions);
  }
});
