import { compartmentColor } from './chromatinStyle.js';

const names = { HELIX:'α-helix', SHEET:'β-sheet', LOOP:'Loop', DNA:'Nucleic acid', LIFT:'Return' };
const definitions = {
  HELIX: 'The backbone coils into a helix. The ride widens its turns so you can follow each loop.',
  SHEET: 'In a β-sheet, strands of the chain lie side by side. Trace them across the fold.',
  LOOP: 'These stretches connect regular structures or form flexible ends of the chain.',
  DNA: 'Follow the backbone from the 5′ end to the 3′ end, one nucleotide at a time.',
  LIFT: 'This extra rail connects the end to the start for another lap. It has no biological coordinates.'
};

export function regionKey(residue) {
  return residue.ss === 'CHROMATIN' ? residue.compartment || 'NA' : residue.ss;
}

export function keyName(key) {
  return names[key] || (key === 'NA' ? 'Unassigned' : key);
}

export function regionLabel(r) {
  return r.ss === 'HELIX' && r.helixLabel ? 'Helix ' + r.helixLabel : keyName(regionKey(r));
}

export function regionRuns(residues) {
  const runs = [];
  residues.forEach((r, i) => {
    const key = regionKey(r);
    const last = runs.at(-1);
    if (last?.key === key && residues[i-1].secondaryStart === r.secondaryStart) last.end++;
    else runs.push({key, start:i, end:i+1});
  });
  return runs;
}

export function structureKey(track, palette) {
  const runs = regionRuns(track.residues);
  const totals = new Map();
  for (const {key, start, end} of runs) totals.set(key, (totals.get(key) || 0) + end - start);
  const chrom = track.chain.isChromosome;
  const keys = chrom ? [...totals.keys()].sort() : Object.keys(names).filter(k => totals.has(k));
  if (track.closeLoop) keys.push('LIFT');
  const items = keys.map(key => {
    const n = totals.get(key) || 0;
    const unit = chrom ? 'bead' : key === 'DNA' ? 'nucleotide' : 'residue';
    const amount = n.toLocaleString('en-US') + ' ' + unit + (n === 1 ? '' : 's');
    const explanation = definitions[key] || (key === 'NA'
      ? 'The model gives these beads no compartment assignment.'
      : 'Beads labeled ' + key + ' can be far apart along the DNA. Look for neighbors in 3D.');
    return {key, name:keyName(key), n, explanation, amount, color:palette[key] || compartmentColor(key)};
  });
  return {runs, items};
}

// Apply emphasis to preview meshes only. Each attribute is linked to source
// annotations, so categories can share a color without being merged.
export function registerKey(mesh, attribute, keyAt, stride = 1) {
  const buffer = attribute.isInterleavedBufferAttribute ? attribute.data : attribute;
  let original;
  mesh.userData.emphasize = key => {
    if (!original && key == null) return;
    const array = buffer.array;
    original ??= array.slice();
    if (key == null) {
      array.set(original);
      original = null;
    } else {
      for (let i = 0, j = 0; i < array.length; i += 3*stride, j++) {
        const selected = key === keyAt(j);
        for (let k = i; k < i + 3*stride; k += 3) {
          if (selected) {
            array[k] = original[k]*1.35;
            array[k+1] = original[k+1]*1.35;
            array[k+2] = original[k+2]*1.35;
          } else {
            array[k] = .018;
            array[k+1] = .036;
            array[k+2] = .075;
          }
        }
      }
    }
    buffer.needsUpdate = true;
  };
}
