import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildContactMap, contactPartners, sourceCoordinates } from './contactMapMath.js';
import { parseStructureText } from './pdbParser.js';
import { parseChromosomeFile } from './chromosome.js';

test('the cutoff includes equality and excludes the three adjacent positions in either direction', () => {
  const xyz = new Float64Array([0,0,0, 1,1,1, 2,2,2, 3,3,3, 8,0,0, 8.001,0,0, -8,0,0]);
  assert.deepEqual(contactPartners(xyz, 0, 8), [4, 6]);
  assert.deepEqual(contactPartners(xyz, -1, 8), []);
  assert.equal(buildContactMap(xyz, false).occupied[6 * 7], 1);
});

test('the 1MBN matrix and highlighted partners agree with an all-pairs calculation on its Cα atoms', async () => {
  const pdb = await readFile(new URL('../public/pdbs/1MBN.pdb', import.meta.url), 'utf8');
  const chain = parseStructureText(pdb, '1MBN.pdb').chains[0];
  const xyz = sourceCoordinates(chain);
  const { occupied, bins, pairs } = buildContactMap(xyz, false);
  assert.equal(pairs, 262);
  assert.equal(bins, chain.length);
  chain.residues.forEach((r, i) => {
    const expected = [];
    for (const [j, p] of chain.residues.entries()) {
      const contact = Math.abs(i - j) >= 4 && Math.hypot(r.x - p.x, r.y - p.y, r.z - p.z) <= 8;
      assert.equal(occupied[i * bins + j], Number(contact));
      if (contact) expected.push(j);
    }
    assert.deepEqual(contactPartners(xyz, i, 8), expected);
  });
});

test('A549 frame 1 retains all native contacts and marks only true partners after pooling', async () => {
  const name = 'contessoto-a549-chr1.cndb';
  const buffer = await readFile(new URL('../public/chromosomes/catalog/' + name, import.meta.url));
  const chain = (await parseChromosomeFile(new File([buffer], name))).chains[0];
  const xyz = sourceCoordinates(chain), { occupied, bins, pairs, cutoff } = buildContactMap(xyz, true);
  assert.equal(chain.length, 4980);
  assert.equal(bins, 192);
  // Independently verified against scipy.spatial.cKDTree on the source CNDB /1 frame.
  assert.equal(pairs, 32100);
  assert.equal(contactPartners(xyz, 0, cutoff).length, 1);
  const transformed = xyz.map((x, i) => 1.8 * x + [5, -10, 20][i % 3]);
  assert.deepEqual(buildContactMap(transformed, true).occupied, occupied);
  const bin = i => Math.floor((i + 0.5) * bins / chain.length);
  for (const i of [0, 436, 1165, 1235, 4979]) {
    const expected = chain.residues.flatMap((r, j) => {
      const p = chain.residues[i];
      return Math.abs(i - j) >= 4 && Math.hypot(r.x-p.x, r.y-p.y, r.z-p.z) <= cutoff ? [j] : [];
    });
    assert.deepEqual(contactPartners(xyz, i, cutoff), expected);
    for (const j of expected) {
      assert.equal(occupied[bin(i) * bins + bin(j)], 1);
      assert.equal(occupied[bin(j) * bins + bin(i)], 1);
    }
  }
});
