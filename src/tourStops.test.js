import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildCoasterTrack, sampleTrackAtU } from './coasterMath.js';
import { chromosomeFromColumns, parseChromosomeFile } from './chromosome.js';
import { contactCutoff, contactPartners, sourceCoordinates } from './contactMapMath.js';
import { parseStructureText } from './pdbParser.js';
import { buildTourStops } from './tourStops.js';

function checkStops(track) {
  const stops = buildTourStops(track);
  assert.ok(stops.length >= 3 && stops.length <= 5);
  assert.equal(stops[0].u, 0);
  let previous = -1;
  for (const stop of stops) {
    assert.ok(previous < stop.u && stop.u < 1);
    previous = stop.u;
    assert.ok(stop.title && stop.label && stop.text.length <= 155);
    const { meta } = sampleTrackAtU(track, stop.u);
    assert.equal(meta.isLift, false);
    if (['helix', 'loop', 'sheet'].includes(stop.kind)) assert.equal(meta.ss, stop.kind.toUpperCase());
    if (stop.kind === 'contact') {
      const other = sampleTrackAtU(track, stop.partnerU).meta;
      assert.equal(other.isLift, false);
      assert.ok(stop.partnerLabel);
      const coords = sourceCoordinates(track.chain);
      const cutoff = contactCutoff(coords, track.chain.isChromosome);
      assert.ok(contactPartners(coords, meta.resIdx, cutoff).includes(other.resIdx));
    }
  }
  return stops;
}

async function pdb(id) {
  const name = id + '.pdb';
  return parseStructureText(await readFile(new URL('../public/pdbs/' + name, import.meta.url), 'utf8'), name);
}

test('protein tours visit assigned secondary structures and real contacts on open and closed tracks', async () => {
  for (const id of ['1MBN', '1EMA', '1UBQ']) {
    const structure = await pdb(id);
    for (const closeLoop of [true, false]) {
      const track = buildCoasterTrack(structure, 'A', {closeLoop});
      const stops = checkStops(track);
      assert.ok(stops.some(s => s.kind === 'helix'));
      assert.equal(stops.some(s => s.kind === 'sheet'), id !== '1MBN');
      assert.equal(stops.filter(s => s.kind === 'contact').length, 1);
      assert.equal(stops.at(-1).text.includes('return rail'), closeLoop);
    }
  }
});

test('a nucleic acid strand has its own tour', async () => {
  const stops = checkStops(buildCoasterTrack(await pdb('1AOI'), 'I'));
  assert.equal(stops[0].kind, 'dna');
  assert.equal(stops[0].label, 'DA 1');
  assert.ok(stops.every(s => !['helix', 'loop', 'sheet'].includes(s.kind)));
});

test('the A549 tour identifies an annotated transition and contact in the loaded conformation', async () => {
  const name = 'contessoto-a549-chr1.cndb';
  const bytes = await readFile(new URL('../public/chromosomes/catalog/' + name, import.meta.url));
  const structure = await parseChromosomeFile(new File([bytes], name));
  const track = buildCoasterTrack(structure, 'chr1', {smoothing: 0.9});
  const stops = checkStops(track);
  assert.ok(stops.every(s => s.u < track.nativeEndU && s.label.endsWith(' Mb')));
  const transition = stops.find(stop => stop.title.startsWith('From '));
  const { resIdx, residue } = sampleTrackAtU(track, transition.u).meta;
  const previous = track.residues[resIdx - 1];
  assert.notEqual(previous.compartment, residue.compartment);
  assert.equal(transition.title, `From ${previous.compartment} to ${residue.compartment}`);
  assert.equal(stops.filter(s => s.kind === 'contact').length, 1);
});

test('a short unannotated chromosome has no invented intervals, contacts or compartments', () => {
  const model = chromosomeFromColumns('local', '', 'chr1', 4, [0,0,0, 1,0,0, 2,0,0, 3,0,0]);
  const stops = checkStops(buildCoasterTrack(model, 'chr1', {closeLoop: false}));
  assert.ok(stops.every(s => s.label.startsWith('Bead ') && !s.text.includes('compartment') && s.kind !== 'contact'));
});
