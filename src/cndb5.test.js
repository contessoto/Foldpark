import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateSync} from 'node:zlib';
import {readCNDB5} from './cndb5.js';
import {parseChromosomeFile} from './chromosome.js';
import {loadEncodeRide} from './encodeLibrary.js';

const head = 32768;
const json = obj => deflateSync(JSON.stringify(obj));
const tree = (attrs = {}, data = {}) => ({
  attrs, children: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, {attrs: {}, data: v}]))
});

// A small independent encoder; no Python install, network or binary assets.
function tile(values, dtype, compressed, index, encode, name) {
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
  const legacy = compressed
    ? Buffer.concat([planes.subarray(0, cut), deflateSync(planes.subarray(cut))]) : raw;
  const payload = encode ? encode(legacy, raw, name) : legacy;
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
  adaptive = false, encode,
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
  if (adaptive) root.version = '5.1';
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
      tiles.push(tile(xyz.slice(3*k, 3*(k+width)), dtype, compressed, tiles.length, encode, name));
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
    if (adaptive) entry.codec = 'adaptive';
    change(entry, row, name);
    if (paged) {
      const page = deflateSync(JSON.stringify({[name]: entry}).replaceAll('"LARGE_ID"', '9007199254740993'));
      root.trajectories[name] = root.pages.length;
      root.pages.push([...append(page), crc32(page)]);
    } else root.trajectories[name] = entry;
  }
  changeRoot(root);
  const data = deflateSync(changeText(JSON.stringify(root)).replaceAll('"LARGE_ID"', '9007199254740993'));
  header.write(adaptive ? 'CNDB51\r\n' : 'CNDB5\r\n\x1a');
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

const tagged = (tag, data) => Buffer.concat([Buffer.of(tag), data]);
const asFile = options => new File([archive({adaptive: true, ...options}).bytes], 'snapshot.cndb');
const fromPayload = (payload, options) => asFile({...options, encode: () => payload});

for (const dtype of ['<f4', '>f4', '<f8', '>f8']) {
  const w = Number(dtype[2]);
  test('5.1 raw, legacy delta and shuffled blocks in ' + dtype, async () => {
    for (const tag of [0, 1, 2]) {
      const {bytes, expected} = archive({adaptive: true, dtype, beads: 1601, compressed: tag === 1,
        encode(legacy, raw) {
          if (!tag) return raw;
          if (tag === 1) return tagged(1, legacy);
          const planes = Buffer.alloc(raw.length);
          for (let i = 0; i < raw.length; i++) planes[(i % w) * (raw.length / w) + Math.floor(i / w)] = raw[i];
          return tagged(2, deflateSync(planes));
        }});
      const [frame] = await readCNDB5(new Blob([bytes]));
      assert.deepEqual(Array.from(frame.xyz), expected['/']);
    }
  });

  test('5.1 packed deltas and gaps in ' + dtype, async () => {
    // Reference vectors from OpenMiChroM adaptive._packed. The origin is
    // always little endian, the bitmap spans two bytes, and Z uses zero bits.
    const vectors = w === 4 ? [
      '030000c84200000643000000801010000404005c5cbcbcbcbcbcbcbcb8b6',
      '0421080000ce420000034300000080111000040500566cd9e26bcb962d5a'
    ] : [
      '0300000000000059400000000000c0604000000000000000802d2d000404005c5cbcbcbcbcbcbcbcb8b6',
      '0421080000000000c05940000000000060604000000000000000802e2d00040500566cd9e26bcb962d5a'
    ];
    for (const [masked, hex] of vectors.entries()) {
      const file = fromPayload(Buffer.from(hex, 'hex'), {dtype, beads: 12});
      const [frame] = await readCNDB5(file);
      const expected = Array.from({length: 12}, (_, i) =>
        masked && [0, 5, 11].includes(i) ? [NaN, NaN, NaN] : [100 + 3*i, 134 - 3*i, -0]);
      assert.deepEqual(Array.from(frame.xyz), expected.flat());
      const {chains} = await parseChromosomeFile(file);
      assert.deepEqual(chains.map(c => c.length), masked ? [4, 5] : [12]);
    }
  });
}

test('5.1 zero or one observed row and arbitrary 64-bit IEEE words stay exact', async () => {
  const options = {dtype: '>f8'};
  const [missing] = await readCNDB5(fromPayload(Buffer.of(4, 255), options));
  assert.ok(missing.xyz.every(Number.isNaN));
  const origin = Buffer.alloc(24);
  origin.writeBigUInt64LE(0x7ff0000000000001n);
  origin.writeBigUInt64LE(0x8000000000000000n, 8);
  const [one] = await readCNDB5(fromPayload(Buffer.concat([Buffer.of(4, 253), origin]), options));
  assert.equal(new BigUint64Array(one.xyz.buffer)[3], 0x7ff0000000000001n);
  assert.ok(Object.is(one.xyz[4], -0));
  const payload = Buffer.concat([Buffer.of(3), origin, Buffer.of(0, 0, 0, 64, 0, 0), Buffer.alloc(7 * 8, 255)]);
  const [all] = await readCNDB5(fromPayload(payload, options));
  assert.equal(new BigUint64Array(all.xyz.buffer)[3], 0xfff0000000000001n);
});

test('5.1 rejects inconsistent headers, unsupported codecs and malformed tiles with valid CRCs', async () => {
  await assert.rejects(readCNDB5(asFile({changeRoot: r => { delete r.version; }})), /version/);
  await assert.rejects(readCNDB5(asFile({adaptive: false, changeRoot: r => { r.version = '5.1'; }})), /version/);
  await assert.rejects(readCNDB5(asFile({adaptive: false, change: e => { e.codec = 'adaptive'; }})), /codec/);
  await assert.rejects(readCNDB5(asFile({change: e => { e.codec = 'unknown'; }})), /codec/);
  await assert.rejects(readCNDB5(asFile({change: (e, row) => { row[8] ^= 1; }})), /checksum/);
  const packed = Buffer.concat([Buffer.of(4, 2), Buffer.alloc(12), Buffer.of(3, 2, 0, 2, 1, 0, 6)]);
  const invalid = [
    Buffer.of(0, 1), Buffer.of(1), Buffer.of(1, 2), Buffer.of(3, 0), Buffer.of(4, 7, 0),
    packed.subarray(0, -1), Buffer.concat([packed, Buffer.of(0)]),
    ...[[1, 130], [14, 32], [17, 30], [20, 134]].map(([i, x]) => {
      const copy = Buffer.from(packed);
      copy[i] = x;
      return copy;
    })
  ];
  for (const payload of invalid) {
    await assert.rejects(readCNDB5(fromPayload(payload, {beads: 3})), /Invalid or unsupported CNDB/);
  }
  const data = deflateSync(Buffer.alloc(96));
  for (const compressed of [deflateSync(Buffer.alloc(95)), deflateSync(Buffer.alloc(97)),
    data.subarray(0, -1), Buffer.concat([data, Buffer.of(0)])]) {
    await assert.rejects(readCNDB5(fromPayload(tagged(2, compressed))), /compressed|shuffled/);
  }
});

test('5.1 mixed assemblies preserve legacy descriptors and check requested frame metadata', async () => {
  const names = ['replica1_chr2', 'replica2_chr3'];
  const {bytes, expected} = archive({adaptive: true, paged: true, names, beads: 80, compressed: true,
    encode: (legacy, raw, name) => name === names[0] ? legacy : tagged(1, legacy),
    change(entry, row, name) { if (name === names[0]) delete entry.codec; }});
  const file = new Blob([bytes]);
  const frames = await readCNDB5(file);
  assert.deepEqual(frames.map(f => f.name), ['chr2', 'chr3']);
  for (const [i, frame] of frames.entries()) assert.deepEqual(Array.from(frame.xyz), expected[names[i]]);
  await assert.rejects(readCNDB5(file, {id: 'replica1_chr3'}));
  await assert.rejects(readCNDB5(file, {id: names[0], firstFrame: '1'}), /first frame ID/);
  await assert.rejects(readCNDB5(file, {id: names[0], frameCount: 1}), /frame count/);
});

test('native ENCODE ranges target the requested replica and never use HDF5 offsets', async t => {
  const names = ['replica10_chr2', 'replica2_chr2'];
  const {bytes} = archive({adaptive: true, names, beads: 1601, compressed: true, encode: data => tagged(1, data),
    change(entry, row, name) { if (name === names[1]) row[8] ^= 1; }});
  const url = 'https://encode-public.s3.amazonaws.com/example.cndb';
  const model = {id: 'example', size: bytes.length, url, md5: 'same', biosample: 'test', assembly: 'test'};
  const ranges = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (typeof path === 'string') {
      if (path.endsWith('catalog.json')) return Response.json({models: [model]});
      return Response.json({sourceMd5: 'same', rides: [
        [10, '2', '9007199254740993', null, null, null, 2], [2, '2', '9007199254740993', null, null, null, 2]
      ]});
    }
    assert.equal(path.href, url);
    assert.equal(options.credentials, 'omit');
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range).map(Number);
    ranges.push([a, b]);
    return new Response(bytes.subarray(a, b + 1), {status: 206, headers: {
      'Content-Range': 'bytes ' + a + '-' + b + '/' + bytes.length, 'Content-Length': b + 1 - a
    }});
  });
  const result = await loadEncodeRide('example', names[0]);
  assert.match(result.title, /replica 10, frame 9007199254740993/);
  assert.equal(result.chains[0].length, 1598);
  assert.deepEqual(ranges, [[0, 65535]]);
  assert.ok(bytes.length > 65536);
  await assert.rejects(loadEncodeRide('example', names[1]), /checksum/);
});
