// All indices here are zero-based positions in one observed chain. No coaster
// samples, smoothing, helix expansion or synthetic return segment enter a measurement.
import { sourceCoordinates, contactCutoff, MIN_SEQUENCE_GAP } from './contactMapMath.js';
import { regionLabel } from './structureKey.js';

const number = (x, digits = 0) => x.toLocaleString('en-US', { maximumFractionDigits: digits });
const midpoint = r => Number.isFinite(r.startBp) && Number.isFinite(r.endBp)
  ? (r.startBp + r.endBp) / 2 : null;

export function formatGenomicGap(bp) {
  if (bp >= 1e6) return number(bp / 1e6, 3) + ' Mb';
  if (bp >= 1e3) return number(bp / 1e3, 2) + ' kb';
  return number(bp, 1) + ' bp';
}

export function parseSites(text, length) {
  const tokens = String(text ?? '').split('-');
  if (tokens.length < 2 || tokens.length > 3 || tokens.some(t => !/^[1-9]\d*$/.test(t))) return null;
  const sites = tokens.map(t => Number(t) - 1);
  return sites.every(i => i < length) && new Set(sites).size === sites.length ? sites : null;
}

export function createMeasurements(chain) {
  const sites = chain.residues, n = sites.length;
  if (n < 2) throw new RangeError('At least two positions are required.');
  const xyz = sourceCoordinates(chain);
  const chrom = !!chain.isChromosome;
  // Several source models describe an entire region with a single interval.
  // That interval cannot localize two distinct beads relative to each other.
  const sharedInterval = chrom && midpoint(sites[0]) != null &&
    sites.every(r => r.startBp===sites[0].startBp && r.endBp===sites[0].endBp);
  let cutoff;
  try {
    cutoff = contactCutoff(xyz, chrom);
  } catch (error) {
    if (!chrom) throw error;
    cutoff = null;
  }
  const spacing = chrom && cutoff ? cutoff / 2 : null;
  const scale = chrom ? spacing : 1;
  const unit = chrom ? '×' : 'Å';
  function distance(i, j) {
    const a = 3 * i, b = 3 * j;
    const dx = xyz[a] - xyz[b], dy = xyz[a+1] - xyz[b+1], dz = xyz[a+2] - xyz[b+2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function name(i) {
    const r = sites[i];
    return chrom ? 'Bead ' + number(r.resSeq ?? i+1) : r.resName + ' ' + r.resSeq + (r.iCode || '');
  }
  function annotation(i) {
    const r = sites[i];
    if (!chrom) return regionLabel(r) + (chain.inferredSS ? ' · inferred' : '');
    const comp = ['NA','UN'].includes(r.compartment) || !r.compartment ? '' : r.compartment;
    if (midpoint(r) == null) return comp || 'Unassigned';
    const label = sharedInterval ? 'Shared interval' : formatGenomicGap(midpoint(r));
    return [label,comp].filter(Boolean).join(' · ');
  }
  function measure(i, j) {
    const steps = Math.abs(j - i);
    const a = midpoint(sites[i]), b = midpoint(sites[j]);
    const bp = chrom && a != null && b != null && a !== b ? Math.abs(b - a) : null;
    const along = bp == null ? number(steps) + (steps === 1 ? ' step' : ' steps') : formatGenomicGap(bp);
    const d = distance(i, j), spatial = scale ? d / scale : null;
    const near = cutoff != null && d <= cutoff && steps >= MIN_SEQUENCE_GAP;
    const spatialText = spatial == null ? 'N/A' : spatial.toFixed(chrom ? 2 : 1) + (chrom ? '×' : ' Å');
    return { i, j, d, steps, bp, along, spatial, spatialText, near };
  }

  function explain({i,j,bp,spatial,near}) {
    if (chrom) {
      const along = sharedInterval ? 'All beads share one DNA interval. Steps count beads.' :
        bp == null ? 'Steps count intervals between beads.' : 'DNA distance uses interval centers.';
      return along + (spatial == null ? ' Relative 3D spacing is unavailable.' :
        ' In 3D, 1× is the median spacing between neighboring beads.');
    }
    const labels = [i,j].map(k => sites[k].atomName || (sites[k].isNucleic ? "C4′" : 'CA'))
      .map(atom => atom === 'CA' ? 'Cα' : atom.replace("'",'′'));
    const anchors = labels[0] === labels[1] ? 'two '+labels[0]+' atoms' : labels.join(' and ')+' atoms';
    if (near && Math.abs(i-j) > .22*n) {
      const [a,b]=[i,j].map(k=>sites[k].helixLabel);
      if(a && b && a!==b && labels.every(l=>l==='Cα')) {
        return 'Helices '+a+' and '+b+' meet here. The 3D distance is between the selected alpha carbons (Cα).';
      }
      return 'The fold brings these '+anchors+' close together despite their separation along the chain.';
    }
    return 'Steps follow the observed chain. The 3D distance is a straight line between the '+anchors+'.';
  }

  // Sample a bounded number of anchors; each scan is linear, never an N × N matrix.
  // Find a close nonlocal partner where possible, including for a hand-picked site.
  function neighbor(i) {
    let best = -1, bestScore = -Infinity;
    const minGap = Math.min(MIN_SEQUENCE_GAP, Math.max(i, n-1-i));
    for (let j = 0; j < n; j++) {
      const gap = Math.abs(j-i);
      if (gap < minGap) continue;
      const d = distance(i,j);
      const score = d === 0 ? -1e10 : (cutoff && d <= cutoff)
        ? 1 + gap/n - 0.10 * d/cutoff : -d;
      if (score > bestScore) { best = j; bestScore = score; }
    }
    return best < 0 ? (i+1) % n : best;
  }

  function examples() {
    const candidates = [];
    const count = Math.min(n, Math.max(6, Math.min(52, Math.floor(1200000/n))));
    for (let k = 0; k < count; k++) {
      const i = Math.round(k * (n-1) / (count-1));
      const j = neighbor(i);
      if (i === j) continue;
      const [a,b] = i < j ? [i,j] : [j,i];
      const { near, d, steps } = measure(a,b);
      const score = (near ? 2 : 0) + steps/n - (cutoff ? .12*d/cutoff : 0);
      candidates.push({ a, b, score });
    }
    candidates.sort((a,b) => b.score-a.score);
    const pairs = [];
    for (const {a,b} of candidates) {
      if (pairs.some(([i,j])=>Math.abs(i-a)+Math.abs(j-b)<Math.max(2,n*.125))) continue;
      pairs.push([a,b]);
      if (pairs.length >= 10) break;
    }
    if (!pairs.length) pairs.push([0,n-1]);
    if (pairs.length < 2) pairs.push([0,1]);
    return pairs;
  }

  // Select three distinct sites with a clear answer at the displayed precision.
  // Some rounds reinforce sequence proximity and other rounds contradict it.
  function challenge(round, pairs) {
    if (n < 3 || !scale) return null;
    for (let t = 0; t < Math.min(pairs.length, 8); t++) {
      const pair = pairs[(round+1+t) % pairs.length];
      const a = pair[round%2], near = pair[1-round%2];
      const gap = Math.abs(a-near), d = distance(a,near);
      const reverse = round%3 === 1;
      let best, score = -1;
      for (let k = 0; k < n; k++) {
        const g = Math.abs(k-a);
        if (k === near || g < Math.min(3, n-2)) continue;
        const raw = distance(a,k);
        if (!(raw > d + Math.max(0.24*scale, d*.5))) continue;
        const priority = (g < gap ? 2 : 0) + Math.min(raw/(d || scale), 5)*.1 - Math.abs(g/n - .19);
        if (priority > score) { best = k; score = priority; }
      }
      if (best == null) continue;
      let correct = near;
      if (reverse && n > 8) {
        const other = a+(a+2<n ? 2 : -2);
        if (other !== best && distance(a,other)*1.5 + .2*scale < distance(a,best)) correct = other;
      }
      return (round%4 === 0 || round%4 === 3) ? [a,best,correct] : [a,correct,best];
    }
    // Short fragments can have too few intervening beads for a nonlocal
    // example. Use the two distance extremes when they are genuinely distinct.
    for (let t=0; t<Math.min(8,n); t++) {
      const a=(round+t)%n;
      let low=Infinity, high=0, nearest, farthest;
      for(let i=0;i<n;i++) {
        if(i===a) continue;
        const d=distance(a,i);
        if(d>0 && d<low) { low=d; nearest=i; }
        if(d>high) { high=d; farthest=i; }
      }
      if(high>1.25*low+.1*scale) {
        const q=round%2===0 ? [a,farthest,nearest] : [a,nearest,farthest];
        if (validChallenge(q)) return q;
      }
    }
    return null;
  }

  function validChallenge(points) {
    if (!Array.isArray(points) || points.length !== 3 || !scale || new Set(points).size !== 3 ||
        points.some(i => !Number.isInteger(i) || i<0 || i>=n)) return false;
    const [a,b,c] = points;
    return measure(a,b).spatialText !== measure(a,c).spatialText;
  }
  return { n, xyz, chrom, sharedInterval, name, annotation, explain, distance, measure, neighbor, examples, challenge,
    validChallenge, cutoff, spacing, unit, chain };
}
