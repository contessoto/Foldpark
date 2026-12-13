import { contactCutoff, contactPartners, sourceCoordinates } from './contactMapMath.js';

function label(chain, r) {
  if (chain.isChromosome) {
    if (Number.isFinite(r.startBp) && Number.isFinite(r.endBp) && r.endBp - r.startBp >= 1000) {
      const digits = r.endBp - r.startBp >= 10000 ? 2 : 3;
      return `${(r.startBp / 1e6).toFixed(digits)}–${(r.endBp / 1e6).toFixed(digits)} Mb`;
    }
    return `Bead ${r.resSeq}`;
  }
  const name = chain.isNucleic ? r.resName : r.resName[0] + r.resName.slice(1).toLowerCase();
  return `${name} ${r.resSeq}${r.iCode || ''}`;
}

// Keep only positions the actual ride can reach. Long chains can have more
// beads than rendered samples, and helix expansion makes spacing nonuniform.
function tourSites(track) {
  const sites = new Map();
  for (const sample of track.sampleMeta) {
    if (sample.isLift || sample.u >= 1) break;
    const i = sample.resIdx, previous = sites.get(i);
    if (!previous || Math.abs(sample.resFloat - i) < Math.abs(previous.resFloat - i)) sites.set(i, sample);
  }
  return sites;
}

function nearestSite(sites, target, match) {
  let site;
  for (const s of sites.values()) {
    if (match && !match(s)) continue;
    if (!site || Math.abs(s.u - target) < Math.abs(site.u - target)) site = s;
  }
  return site;
}

// Probe a fixed number of places instead of building the full contact map.
// Cap the optional median-spacing calculation and temporary arrays for big imports.
function contactStop(chain, sites, lastU) {
  if (chain.length > 65536) return;
  const xyz = sourceCoordinates(chain);
  let cutoff;
  try {
    cutoff = contactCutoff(xyz, chain.isChromosome);
  } catch {
    return; // A zero median bead spacing gives no usable contact threshold.
  }
  let best;
  const probes = new Set();
  for (let k = 0; k < 12; k++) {
    const site = nearestSite(sites, lastU * (0.55 + k * 0.02));
    if (site.u < lastU * 0.5 || site.u > lastU * 0.8 || probes.has(site)) continue;
    probes.add(site);
    for (const j of contactPartners(xyz, site.resIdx, cutoff)) {
      const gap = Math.abs(j - site.resIdx);
      if (sites.has(j) && (!best || gap > best.gap)) best = { site, other: sites.get(j), gap };
    }
  }
  if (!best) return;
  const { site, other, gap } = best;
  const a = site.residue, b = other.residue;
  const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const partnerLabel = label(chain, b);
  const text = chain.isChromosome
    ? `These beads are ${gap.toLocaleString('en-US')} steps apart along the chromosome. In this model their gap is ${(2 * d / cutoff).toFixed(1)}× the median bead spacing.`
    : `${label(chain, a)} and ${partnerLabel} are ${gap} steps apart along the chain. The two atoms used to trace them are ${d.toFixed(1)} Å apart in the source structure.`;
  return { u: site.u, label: label(chain, a), kind: 'contact', title: 'Neighbors in 3D', text,
    partnerU: other.u, partnerLabel };
}

export function buildTourStops(track) {
  const { chain } = track;
  const sites = tourSites(track);
  const lastU = [...sites.values()].at(-1)?.u;
  if (!lastU) return [];
  const stops = [];
  const finalSite = nearestSite(sites, 0.94 * lastU);
  function add(fraction, kind, title, text, match = () => true) {
    const site = nearestSite(sites, fraction * lastU, s => s.u < finalSite.u - 0.08 * lastU &&
      match(s) && stops.every(stop => Math.abs(stop.u - s.u) >= 0.08 * lastU));
    if (!site) return;
    stops.push({ u: site.u, label: label(chain, site.residue), kind,
      title: typeof title === 'function' ? title(site) : title, text });
  }

  const count = chain.length.toLocaleString('en-US');
  const contact = contactStop(chain, sites, lastU);
  if (contact) stops.push(contact);
  if (chain.isChromosome) {
    add(0, 'chromosome', 'DNA in space',
      `A chromosome is DNA packaged with proteins. Here ${count} beads trace its path. Each bead represents a stretch of DNA.`);
    const type = i => chain.residues[i]?.compartment;
    const known = i => /^[AB]\d*$/.test(type(i));
    add(0.27, 'chromosome', s => `From ${type(s.resIdx - 1)} to ${type(s.resIdx)}`,
      'This bead marks a change in compartment. These labels group regions of DNA by the contacts they tend to make.',
      ({resIdx: i}) => known(i - 1) && known(i) && type(i - 1) !== type(i));
    add(0.43, 'chromosome', 'Beads and rails',
      'The beads mark positions in one 3D model. Smoothing rounds the turns of the track while keeping the DNA in order.');
  } else if (chain.isNucleic) {
    add(0, 'dna', 'One strand',
      `DNA and RNA are chains of building blocks called nucleotides. This strand has ${count} positions in the structure.`);
    add(0.28, 'dna', 'Trace the backbone',
      'The track follows one atom per nucleotide along the strand. These guide atoms trace the path of its backbone.');
  } else {
    add(0, 'structure', 'Follow the chain',
      `A protein is a chain of amino acids. Each one in the chain is called a residue. Follow ${count} positions in this structure.`);
    add(0.23, 'helix', 'Inside a helix',
      'The backbone coils like a spring. This local shape is called a helix, one kind of secondary structure.',
      s => s.ss === 'HELIX');
    add(0.41, 'sheet', 'Along a β-strand',
      'A β-strand is an extended stretch of the chain. Strands can line up side by side to form a β-sheet.',
      s => s.ss === 'SHEET');
    if (stops.length < 4) add(0.42, 'loop', 'Around a bend',
      'Here the chain runs through a loop, a stretch outside the assigned helices and β-strands. Trace how its direction changes.',
      s => s.ss === 'LOOP');
  }
  stops.push({
    u: finalSite.u, label: label(chain, finalSite.residue), kind: 'structure', title: 'The whole fold',
    text: track.closeLoop
      ? 'Trace the whole path in the global view. Foldpark adds a return rail to take you back to the start.'
      : 'Where are the two ends of this chain? Rotate the structure in the global view to compare their positions.'
  });
  return stops.sort((a, b) => a.u - b.u);
}
