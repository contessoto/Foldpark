import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseStructureText } from './pdbParser.js';
import { parseChromosomeFile } from './chromosome.js';
import { keyName, regionLabel, structureKey, registerKey } from './structureKey.js';
import { InterleavedBuffer, InterleavedBufferAttribute } from 'three';

async function loadChain(name) {
  const text = await readFile(new URL('../public/pdbs/' + name + '.pdb', import.meta.url), 'utf8');
  const { chains } = parseStructureText(text, name + '.pdb');
  return chains[0];
}

function model(chain, closeLoop=true) {
  return { chain, closeLoop, nRes:chain.length, residues:chain.residues };
}

test('the 1MBN ruler keeps touching helices B/C and D/E separate and excludes the return', async () => {
  const chain = await loadChain('1MBN');
  const {items, runs} = structureKey(model(chain), {});
  const helices = runs.filter(r => r.key === 'HELIX');
  assert.deepEqual(helices.map(r => chain.residues[r.start].helixLabel), [...'ABCDEFGH']);
  assert.deepEqual(helices.map(r => r.end-r.start), [16,16,7,7,20,9,19,24]);
  assert.equal(regionLabel(chain.residues[35]), 'Helix C');
  assert.equal(items.find(o => o.key === 'HELIX').n, 118);
  assert.equal(items.reduce((sum,o) => sum + o.n, 0), 153);
  assert.equal(items.at(-1).n, 0);
  assert.ok(!items.find(o => o.key === 'SHEET'));
});

test('open nucleic acid tracks have neither a return nor misleading protein labels', async () => {
  const chain = await loadChain('1AOI');
  const {items} = structureKey(model(chain, false), {});
  assert.deepEqual(items.map(o => o.name), ['Nucleic acid']);
  assert.equal(items[0].amount, '146 nucleotides');
});

test('chromosome counts reflect every bead, regardless of rail smoothing or return', async () => {
  const name = 'contessoto-a549-chr1.cndb';
  const bytes = await readFile(new URL('../public/chromosomes/catalog/' + name, import.meta.url));
  const {chains} = await parseChromosomeFile(new File([bytes], name));
  const {items, runs} = structureKey(model(chains[0]), {});
  assert.equal(items.reduce((s,x) => s+x.n, 0), 4980);
  assert.equal(items.find(x => x.key === 'A1').n, 1355);
  assert.equal(keyName('NA'), 'Unassigned');
  assert.equal(runs[0].start, 0);
  assert.equal(runs.at(-1).end, 4980);
  assert.equal(runs.reduce((s,r) => s+r.end-r.start,0), 4980);
});

test('focus applies to both ends of an interleaved line segment and is exactly reversible', () => {
  const colors = Float32Array.from([.5,.5,.5,.3,.3,.3,.6,.6,.6,.7,.7,.7]);
  const original = colors.slice();
  const attr = new InterleavedBufferAttribute(new InterleavedBuffer(colors,6), 3,0);
  const mesh = {userData:{}};
  registerKey(mesh, attr, i => i, 2);
  mesh.userData.emphasize(0);
  assert.ok(colors[0] > .5 && colors[3] > .3 && colors[6] < .1);
  mesh.userData.emphasize(1);
  assert.ok(colors[0] < .1 && colors[9] > .7);
  mesh.userData.emphasize(null);
  assert.deepEqual(colors, original);
});
