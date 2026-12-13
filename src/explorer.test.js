import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildCoasterTrack, sampleTrackAtU } from './coasterMath.js';
import { parseChromosomeFile } from './chromosome.js';
import { parseStructureText } from './pdbParser.js';
import { positionOnRide } from './explorer.js';
import { nextRideCamera } from './rideCamera.js';

test('the camera button cycles through three views, keeping stereo opt-in', () => {
  assert.equal(nextRideCamera('cockpit'), 'chase');
  assert.equal(nextRideCamera('chase'), 'orbit');
  assert.equal(nextRideCamera('orbit'), 'cockpit');
  assert.equal(nextRideCamera('stereo'), 'cockpit');
});

function checkSelection(track) {
  for (let index = 0; index < track.nRes; index++) {
    const u = positionOnRide(track, index);
    const { meta } = sampleTrackAtU(track, u);
    assert.equal(meta.isLift, false);
    assert.equal(meta.resIdx, index);
  }
}

test('picking a backbone position reaches that residue even when helices are expanded', async () => {
  const data = await readFile(new URL('../public/pdbs/1MBN.pdb', import.meta.url), 'utf8');
  const protein = parseStructureText(data, '1MBN.pdb');
  for (const closeLoop of [true, false]) {
    checkSelection(buildCoasterTrack(protein, 'A', { closeLoop }));
  }
});

test('every source bead in A549 maps back to its own genomic interval', async () => {
  const name = 'contessoto-a549-chr1.cndb';
  const bytes = await readFile(new URL('../public/chromosomes/catalog/' + name, import.meta.url));
  const chromosome = await parseChromosomeFile(new File([bytes], name));
  checkSelection(buildCoasterTrack(chromosome, 'chr1', { smoothing:.90 }));
});
