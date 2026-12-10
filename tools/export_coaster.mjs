#!/usr/bin/env node
// CLI Generator for ChimeraX (.py), VMD (.tcl), and PyMOL (.pml) Protein Roller Coasters
// Usage:
//   node tools/export_coaster.mjs public/pdbs/1MBN.pdb --chain A --smoothing 0.62 --speed 1.0 --out exports

import fs from 'node:fs';
import path from 'node:path';
import { parseStructureText } from '../src/pdbParser.js';
import { buildCoasterTrack } from '../src/coasterMath.js';
import {
  generateChimeraXScript,
  generateVMDScript,
  generatePyMOLScript
} from '../src/exporters.js';

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: node tools/export_coaster.mjs <file.pdb|.cif> [--chain A] [--smoothing 0.62] [--speed 1.0] [--open-loop] [--out exports]`);
  process.exit(0);
}

const inputPath = args[0];
const getFlag = (flag, def) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
};

const chainPref = getFlag('--chain', null);
const smoothing = parseFloat(getFlag('--smoothing', '0.62'));
const speed = parseFloat(getFlag('--speed', '1.0'));
const closeLoop = !args.includes('--open-loop');
const outDir = getFlag('--out', 'exports');

const text = fs.readFileSync(inputPath, 'utf8');
const structure = parseStructureText(text, path.basename(inputPath));
const chainId = chainPref || structure.chains[0].id;
const track = buildCoasterTrack(structure, chainId, { smoothing, closeLoop });

fs.mkdirSync(outDir, { recursive: true });
const base = `coaster_${structure.pdbId}_${track.chain.id}`;

const cxPath = path.join(outDir, `${base}_chimerax.py`);
const vmdPath = path.join(outDir, `${base}_vmd.tcl`);
const pmlPath = path.join(outDir, `${base}_pymol.pml`);

fs.writeFileSync(cxPath, generateChimeraXScript(structure, track, speed), 'utf8');
fs.writeFileSync(vmdPath, generateVMDScript(structure, track, speed), 'utf8');
fs.writeFileSync(pmlPath, generatePyMOLScript(structure, track, speed), 'utf8');

console.log(`Exported coaster scripts for ${structure.pdbId} (Chain ${track.chain.id}, ${track.nRes} residues):`);
console.log(`  ChimeraX: ${cxPath}`);
console.log(`  VMD:      ${vmdPath}`);
console.log(`  PyMOL:    ${pmlPath}`);
