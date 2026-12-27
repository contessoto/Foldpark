import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateSync} from 'node:zlib';
import {readCNDB5} from './cndb5.js';

const head = 32768;
const json = obj => deflateSync(JSON.stringify(obj));
const tree = (attrs = {}, data = {}) => ({
  attrs, children: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, {attrs: {}, data: v}]))
});

// A small independent encoder; no Python install, network or binary assets.
function tile(values, dtype, compressed, index) {
  const w = Number(dtype[2]);
  const raw = Buffer.alloc(values.length * w);
  const little = dtype[0] === '<';
  const words = new DataView(raw.buffer, raw.byteOffset, raw.length);
  const prev = [0n, 0n, 0n];
  const planes = Buffer.alloc(raw.length);
  const bits = w * 8;
  values.forEach((x, i) => {
    if (w === 4) words.setFloat32(w*i, x, little);
    else words.setFloat64(w*i, x, little);
    const u = w === 4 ? BigInt(words.getUint32(w*i, little)) : words.getBigUint64(w*i, little);
    const d = BigInt.asIntN(bits, u - prev[i%3]);
    prev[i%3] = u;
    const z = d < 0n ? -2n*d - 1n : 2n*d;
    for (let k = 0; k < w; k++) planes[i + k*values.length] = Number((z >> BigInt(k*8)) & 255n);
  });
  const cut = (w-2)*values.length;
  const payload = compressed
    ? Buffer.concat([planes.subarray(0, cut), deflateSync(planes.subarray(cut))]) : raw;
  const slot = Buffer.alloc(raw.length + 8);
  if (compressed) assert.ok(payload.length < raw.length);
  const prefix = Buffer.alloc(8);
  prefix.writeUInt32LE(index, 4);
  slot.writeUInt32LE(payload.length);
  slot.writeUInt32LE(crc32(payload, crc32(prefix)), 4);
  payload.copy(slot, 8);
  return slot;
}

function archive({dtype = '<f4', compressed = false, beads = 8, paged = false, attrs,
  annotations, names = ['/'], change = () => {}, changeRoot = () => {}, changeText = s => s} = {}) {
  const header = Buffer.alloc(head);
  const chunks = [header];
  let offset = head;
  function append(bytes) {
    const start = offset;
    offset += bytes.length;
    chunks.push(bytes);
    return [start, bytes.length];
  }
  const root = {metadata: append(json(tree(attrs))), trajectories: {}};
  const expected = {};
  const firstRows = [];
  if (paged) root.pages = [];
  for (const [i, name] of names.entries()) {
    const xyz = Array.from({length: beads*3}, (_, j) => (j - 33) * 0.125 + i);
    xyz[1] = -0;
    xyz.fill(NaN, 6, 9);
    expected[name] = xyz;
    const width = Math.ceil(beads / Math.ceil(beads / 1600));
    const tiles = [];
    for (let k = 0; k < beads; k += width) {
      tiles.push(tile(xyz.slice(3*k, 3*(k+width)), dtype, compressed, tiles.length));
    }
    const slots = tiles.map(t => t.length);
    const ids = Buffer.alloc(16);
    ids.writeBigInt64LE(9007199254740993n);
    ids.writeBigInt64LE(9007199254740995n, 8);
    const entry = {beads, dtype, count: 2, prefix: 't_', first: 'LARGE_ID', step: 0,
      ids: append(deflateSync(ids)), metadata: append(json(annotations ?? tree())),
      segments: [[1, slots], [2, slots]], offset};
    const row = Buffer.concat(tiles);
    firstRows.push(append(row));
    // Not even a valid frame. Snapshot loading must not inspect row 1.
    append(Buffer.alloc(row.length, 0xff));
    change(entry, row);
    if (paged) {
      const page = deflateSync(JSON.stringify({[name]: entry}).replaceAll('"LARGE_ID"', '9007199254740993'));
      root.trajectories[name] = root.pages.length;
      root.pages.push([...append(page), crc32(page)]);
    } else root.trajectories[name] = entry;
  }
  changeRoot(root);
  const data = deflateSync(changeText(JSON.stringify(root)).replaceAll('"LARGE_ID"', '9007199254740993'));
  header.write('CNDB5\r\n\x1a');
  header.writeBigUInt64LE(BigInt(offset), 8);
  header.writeUInt32LE(data.length, 16);
  header.writeUInt32LE(crc32(data), 20);
  data.copy(header, 24);
  return {bytes: Buffer.concat(chunks), expected, firstRows};
}

for (const dtype of ['<f4', '<f8', '>f4', '>f8']) {
  for (const compressed of [false, true]) {
    test('CNDB 5: two blocks, segmented irregular IDs, gaps, signed zero: ' + dtype +
      (compressed ? ' compressed' : ' raw'), async () => {
      const {bytes, expected} = archive({dtype, compressed, beads: 1601});
      const [frame] = await readCNDB5(new Blob([bytes]));
      assert.equal(frame.name, 'Chromosome');
      assert.deepEqual(Array.from(frame.xyz), expected['/']);
      assert.equal(frame.types, null);
      assert.equal(frame.intervals, null);
    });
  }
}

test('paged directories: earliest replica for each copy, no reads of later replicas or frames', async () => {
  const names = ['replica10_chr2_copyA', 'replica2_chr2_copyB', 'replica2_chr2_copyA'];
  const {bytes, expected, firstRows} = archive({paged: true, names, change(entry) {
    entry.first = 1;
    entry.step = 1;
    delete entry.ids;
    entry.slots = entry.segments[0][1];
    delete entry.segments;
  }});
  const reads = [];
  const frames = await readCNDB5({size: bytes.length, slice(a, b) {
    reads.push([a, b-a]);
    return new Blob([bytes.subarray(a, b)]);
  }});
  assert.deepEqual(frames.map(f => f.name).sort(), ['chr2_copyA', 'chr2_copyB']);
  for (const frame of frames) assert.deepEqual(Array.from(frame.xyz), expected['replica2_' + frame.name]);
  assert.deepEqual(reads.filter(([offset]) => firstRows.some(([a, len]) => offset >= a && offset < a + 2*len))
    .sort(([a], [b]) => a-b), firstRows.slice(1));
});

test('fixed labels and exact signed 64-bit intervals with explicit precedence', async () => {
  const labels = Buffer.from('A1B1'.repeat(4));
  const positions = Buffer.alloc(16*8);
  for (let i = 0; i < 16; i++) positions.writeBigInt64BE(10_000_000_000n + BigInt(i), i*8);
  const annotations = tree({chromosome: ['utf8', [], ['X']]}, {
    types: ['|S2', [8], labels.toString('base64')],
    genomic_position: ['|u1', [8, 2], Buffer.alloc(16).toString('base64')],
    _ndb_genomic_intervals: ['>i8', [8, 2], positions.toString('base64')]
  });
  const [f] = await readCNDB5(new Blob([archive({annotations}).bytes]));
  assert.equal(f.name, 'chrX');
  assert.deepEqual(f.types, ['A1', 'B1', 'A1', 'B1', 'A1', 'B1', 'A1', 'B1']);
  assert.deepEqual(f.intervals, Array.from({length: 16}, (_, i) => 10_000_000_000 + i));
  positions.writeBigInt64BE(2n**60n, 0);
  annotations.children._ndb_genomic_intervals.data[2] = positions.toString('base64');
  await assert.rejects(readCNDB5(new Blob([archive({annotations}).bytes])), /unsafe/);
});

test('variable text and byte labels; bead index placeholders are not genomic intervals', async () => {
  const attrs = {genomic_position_provenance: ['bytes', [], [[Buffer.from('bead_index_only').toString('base64')]]]};
  const annotations = tree({}, {
    types: ['utf8', [8], Array.from({length: 8}, (_, i) => i%2 ? ['QjE='] : 'A2')],
    genomic_position: ['<i4', [8, 2], Buffer.alloc(64).toString('base64')]
  });
  const [f] = await readCNDB5(new Blob([archive({attrs, annotations}).bytes]));
  assert.deepEqual(f.types, ['A2', 'B1', 'A2', 'B1', 'A2', 'B1', 'A2', 'B1']);
  assert.equal(f.intervals, null);
  annotations.children._ndb_genomic_intervals = {
    attrs: {}, data: ['|u1', [8, 2], Buffer.from(Array.from({length: 16}, (_, i) => i)).toString('base64')]
  };
  const [exact] = await readCNDB5(new Blob([archive({attrs, annotations}).bytes]));
  assert.deepEqual(exact.intervals, Array.from({length: 16}, (_, i) => i));
});

test('typed numeric labels, inherited attributes and ordered paged descriptor checks', async () => {
  const options = {paged: true, attrs: {chromosome: ['<i4', [], 'FgAAAA==']},
    annotations: tree({}, {types: ['>f2', [8], Buffer.from('00003c00400042004400450046000000', 'hex').toString('base64')]})};
  const [frame] = await readCNDB5(new Blob([archive(options).bytes]));
  assert.equal(frame.name, 'chr22');
  assert.deepEqual(frame.types, [0, 1, 2, 3, 4, 5, 6, 0]);
  await assert.rejects(readCNDB5(new Blob([archive({...options, changeRoot: r => {
    r.trajectories = {chr22: 0};
  }}).bytes])), /descriptor names/);
});

test('bad checksums, offsets, segment coverage, duplicate JSON fields and decompression limits fail closed', async () => {
  const {bytes} = archive();
  bytes[30] ^= 1;
  await assert.rejects(readCNDB5(new Blob([bytes])), /directory checksum/);
  const bad = [
    [{change: e => { e.offset = 25; }}, /byte range/],
    [{change: e => { e.segments.pop(); }}, /segments/],
    [{change: (e, row) => { row[9] ^= 1; }}, /coordinate checksum/],
    [{beads: 100, compressed: true, change: (e, row) => { row[row.length-1] = 3; }}, /slot padding/],
    [{paged: true, changeRoot: r => { r.pages[0][2]++; }}, /descriptor checksum/],
    [{changeText: s => s.replace('"beads":8', '"beads":7,"beads":8')}, /duplicate/],
    [{changeText: s => s.replace('"beads":8', '"beads":9'.padEnd(2*1024*1024))}, /oversized/],
    [{change: e => { e.dtype = '<f2'; }}, /coordinate dtype/]
  ];
  for (const [options, reason] of bad) {
    await assert.rejects(readCNDB5(new Blob([archive(options).bytes])), reason);
  }
});
