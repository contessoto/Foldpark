// Contacts refer to ordered positions in the observed chain, including insertion codes.
export const MIN_SEQUENCE_GAP = 4;
const MAX_BINS = 192;

export function sourceCoordinates(chain) {
  const xyz = new Float64Array(chain.residues.length * 3);
  chain.residues.forEach(({ x, y, z }, i) => {
    xyz[3 * i] = x;
    xyz[3 * i + 1] = y;
    xyz[3 * i + 2] = z;
  });
  return xyz;
}

function squaredDistance(xyz, i, j) {
  const a = 3 * i, b = 3 * j;
  const x = xyz[a] - xyz[b], y = xyz[a + 1] - xyz[b + 1], z = xyz[a + 2] - xyz[b + 2];
  return x * x + y * y + z * z;
}

export function contactCutoff(xyz, chromosome) {
  if (!chromosome) return 8; // Å in PDB/mmCIF source coordinates.
  const adjacent = new Float64Array(xyz.length / 3 - 1);
  for (let i = 0; i < adjacent.length; i++) adjacent[i] = Math.sqrt(squaredDistance(xyz, i, i + 1));
  adjacent.sort();
  const mid = Math.floor(adjacent.length / 2);
  const median = adjacent.length % 2 ? adjacent[mid] : (adjacent[mid - 1] + adjacent[mid]) / 2;
  if (!(median > 0)) throw new Error('The median adjacent-bead spacing is zero.');
  // Translation and the chromosome parser's uniform display scaling cancel in this ratio.
  return 2 * median;
}

export function contactPartners(xyz, index, cutoff) {
  const partners = [], n = xyz.length / 3, limit = cutoff * cutoff;
  if (index < 0 || index >= n) return partners;
  for (let j = 0; j < n; j++) {
    if (Math.abs(index - j) >= MIN_SEQUENCE_GAP && squaredDistance(xyz, index, j) <= limit) partners.push(j);
  }
  return partners;
}

export function buildContactMap(xyz, chromosome) {
  const n = xyz.length / 3, cutoff = contactCutoff(xyz, chromosome), limit = cutoff * cutoff;
  const bins = Math.min(n, MAX_BINS), occupied = new Uint8Array(bins * bins);
  const grid = new Map();
  let pairs = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.floor(xyz[3 * i] / cutoff), y = Math.floor(xyz[3 * i + 1] / cutoff);
    const z = Math.floor(xyz[3 * i + 2] / cutoff), row = Math.floor((i + 0.5) * bins / n);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (let c = -1; c <= 1; c++) {
          const nearby = grid.get(`${x + a},${y + b},${z + c}`);
          if (!nearby) continue;
          for (const j of nearby) {
            if (i - j < MIN_SEQUENCE_GAP || squaredDistance(xyz, i, j) > limit) continue;
            const col = Math.floor((j + 0.5) * bins / n);
            occupied[row * bins + col] = occupied[col * bins + row] = 1;
            pairs++;
          }
        }
      }
    }
    const key = `${x},${y},${z}`;
    const cell = grid.get(key);
    if (cell) cell.push(i);
    else grid.set(key, [i]);
  }
  return { bins, occupied, cutoff, pairs };
}
