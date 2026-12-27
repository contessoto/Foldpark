// A continuous stretch of four observed beads defines a ride. Gaps split a
// trajectory into independently selectable stretches in the same coordinate frame.
const MIN_BEADS = 4;
const DISPLAY_BEAD_SPACING = 3.8;
const NUMERIC_COMPARTMENTS = ['A1', 'A2', 'B1', 'B2', 'B3', 'B4', 'NA'];

function makeBead(seq, type, x, y, z, start, end) {
  const label = String(type ?? '').replace(/\0/g, '').trim();
  const compartment = /^[0-6]$/.test(label) ? NUMERIC_COMPARTMENTS[Number(label)] : label || 'NA';
  const hasInterval = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start;
  return {
    type: 'chromatin', ss: 'CHROMATIN', atomName: 'BEAD', resName: compartment,
    isNucleic: false, bFactor: 0, iCode: '', resSeq: seq, x, y, z, compartment,
    startBp: hasInterval ? start : null, endBp: hasInterval ? end : null
  };
}

function finishStructure(filename, title, polymers) {
  const chains = [];
  const chainIds = new Set();
  const distances = [];
  const origin = { x: 0, y: 0, z: 0 };
  let total = 0;
  for (const [name, beads] of polymers) {
    if (beads.at(-1) === null) beads.pop(); // A final TER closes the chain.
    const segments = [];
    let segment = [];
    for (const bead of beads) {
      const finite = bead && [bead.x, bead.y, bead.z].every(Number.isFinite);
      if (!finite || (segment.length && bead.resSeq !== segment.at(-1).resSeq + 1)) {
        if (segment.length >= MIN_BEADS) segments.push(segment);
        segment = [];
      }
      if (finite) segment.push(bead);
    }
    if (segment.length >= MIN_BEADS) segments.push(segment);
    for (const residues of segments) {
      const first = residues[0];
      const last = residues.at(-1);
      const label = residues.length === beads.length ? name : `${name} (${first.resSeq}–${last.resSeq})`;
      let id = label;
      for (let suffix = 2; chainIds.has(id); suffix++) id = `${label} #${suffix}`;
      const bonds = [];
      for (let i = 1; i < residues.length; i++) {
        const a = residues[i - 1], b = residues[i];
        const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        if (d > 0 && Number.isFinite(d)) bonds.push(d);
      }
      if (!bonds.length) continue;
      chainIds.add(id);
      for (const d of bonds) distances.push(d);
      for (const bead of residues) {
        bead.chain = id;
        origin.x += bead.x;
        origin.y += bead.y;
        origin.z += bead.z;
        total++;
      }
      chains.push({ id, isChromosome: true, isNucleic: false, length: residues.length,
        helixPct: 0, sheetPct: 0, residues });
    }
  }
  if (!chains.length) throw Error('The structure needs at least four consecutive beads with distinct, finite 3D positions.');
  origin.x /= total;
  origin.y /= total;
  origin.z /= total;
  distances.sort((a, b) => a - b);
  const mid = Math.floor(distances.length / 2);
  const median = distances.length % 2 ? distances[mid] : (distances[mid - 1] + distances[mid]) / 2;
  const scale = DISPLAY_BEAD_SPACING / median;
  for (const { residues } of chains) {
    for (const bead of residues) {
      bead.x = (bead.x - origin.x) * scale;
      bead.y = (bead.y - origin.y) * scale;
      bead.z = (bead.z - origin.z) * scale;
    }
  }
  const pdbId = filename.replace(/\.(c?ndb)$/i, '');
  return { pdbId, title: title || pdbId, isChromosome: true, chains, center: {x: 0, y: 0, z: 0},
    ligands: [], ssbonds: [] };
}

export function parseNDBText(text, filename = 'chromosome.ndb') {
  const polymers = new Map();
  const titles = [];
  let lastChain;
  for (const line of text.split(/\r?\n/)) {
    const record = line.slice(0, 6).trim();
    if ((record === 'ENDMDL' || record === 'MODEL') && polymers.size) break;
    if (record === 'TITLE') titles.push(line.slice(10).trim());
    if (record === 'TER' && lastChain) polymers.get(lastChain).push(null);
    if (record !== 'CHROM') continue;
    // The OpenMiChroM writer uses a split chain label such as "A   1" and
    // contiguous eight-column XYZ fields. The original NDB uses intact IDs.
    let fields = line.trim().split(/\s+/);
    if (line[24] === 'A' && /^\s*\d+$/.test(line.slice(25, 29)) && line[29] === ' ') {
      fields = ['CHROM', line.slice(7, 15), line.slice(16, 18), 'A' + line.slice(25, 29).trim(),
        line.slice(30, 38), line.slice(38, 46), line.slice(46, 54), line.slice(54, 62),
        line.slice(62, 72), line.slice(72, 82)];
    }
    const [, , type, id, seqText, x, y, z, start, end] = fields;
    const seq = Number(seqText);
    if (!id || !seqText?.trim() || !Number.isSafeInteger(seq) || !z?.trim()) {
      throw Error('Malformed NDB CHROM record.');
    }
    if (!polymers.has(id)) polymers.set(id, []);
    polymers.get(id).push(makeBead(seq, type, Number(x), Number(y), Number(z),
      start?.trim() ? Number(start) : null, end?.trim() ? Number(end) : null));
    lastChain = id;
  }
  return finishStructure(filename, titles.join(' '), polymers);
}

function beadsFromColumns(n, xyz, types, bp) {
  if (xyz.length !== n * 3 || (types && types.length !== n) || (bp && bp.length !== 2 * n)) {
    throw Error('CNDB annotations and coordinates have different bead counts.');
  }
  return Array.from({length: n}, (_, i) => makeBead(i + 1, types?.[i],
    xyz[3*i], xyz[3*i+1], xyz[3*i+2], bp?.[2*i], bp?.[2*i+1]));
}

// ENCODE reads the same coordinate/annotation columns by object offset, without
// opening the rest of the HDF5 trajectory tree in the browser.
export function chromosomeFromColumns(id, title, chain, count, coordinates, types, intervals) {
  const beads = beadsFromColumns(count, coordinates, types, intervals);
  return finishStructure(id, title, new Map([[chain, beads]]));
}

export async function parseChromosomeFile(file) {
  const filename = file.name || 'chromosome.cndb';
  const magic = String.fromCharCode(...new Uint8Array(await file.slice(0, 8).arrayBuffer()));
  let chains, title = '';
  if (magic.startsWith('CNDB5')) {
    const { readCNDB5 } = await import('./cndb5.js');
    chains = await readCNDB5(file);
  } else {
    const base = magic === 'CNDB4S\r\n' || magic === 'CNDB41\r\n' ? 16384 : 0;
    if (!base && magic !== '\x89HDF\r\n\x1a\n' && /\.ndb$/i.test(filename)) {
      return parseNDBText(await file.text(), filename);
    }
    const { readHdf5CNDB } = await import('./cndbHdf5.js');
    ({chains, title} = await readHdf5CNDB(file, base));
  }
  const polymers = new Map();
  for (const {name, xyz, types, intervals} of chains) {
    const id = !name || name === '/' ? 'Chromosome' : name;
    polymers.set(id, beadsFromColumns(xyz.length / 3, xyz, types, intervals));
  }
  return finishStructure(filename, title, polymers);
}
