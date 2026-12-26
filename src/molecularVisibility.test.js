import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group } from 'three';
import { CoasterWorld } from './coasterScene.js';
import { parseStructureText } from './pdbParser.js';
import { buildCoasterTrack } from './coasterMath.js';

test('the ride builds optional molecular overlays once and toggles them independently', async () => {
  const pdb = await readFile(new URL('../public/pdbs/1TIM.pdb', import.meta.url), 'utf8');
  const structure = parseStructureText(pdb, '1TIM.pdb');
  // Exercise the real scene layers without a renderer or browser.
  const world = Object.assign(Object.create(CoasterWorld.prototype), {
    structure, track: buildCoasterTrack(structure, 'A', { closeLoop: true }),
    frames: { invalidate() {} }, boarding: false, showAtoms: false, showOtherChains: false,
    previewRails: new Group(), leadCar: new Group(), trailCar: new Group(),
    landmarksGroup: new Group(), molecularGroup: new Group(), supportsGroup: new Group(),
    otherChainPoints: []
  });
  world.applyVisibilityFlags();
  assert.equal(world.molecularGroup.children.length, 0);
  world.showOtherChains = true;
  world.applyVisibilityFlags();
  const atoms = world.molecularGroup.getObjectByName('activeAtoms');
  const partner = world.molecularGroup.getObjectByName('otherChains');
  assert.equal(partner.visible, true);
  assert.equal(atoms.visible, false);
  assert.equal(world.atomDetails.visible, false);
  world.showAtoms = true;
  world.showOtherChains = false;
  world.applyVisibilityFlags();
  assert.equal(world.molecularGroup.getObjectByName('activeAtoms'), atoms);
  assert.equal(atoms.visible, true);
  assert.equal(world.atomDetails.visible, true);
  assert.equal(partner.visible, false);
  world.showAtoms = false;
  world.applyVisibilityFlags();
  assert.equal(atoms.visible, false);
  assert.equal(world.atomDetails.visible, false);
  assert.equal(world.landmarksGroup.visible, true);
});
