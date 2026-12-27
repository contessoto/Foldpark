// Native CNDB 5.0 and 5.1. This is a snapshot reader, not a trajectory converter.
// See OpenMiChroM/docs/source/Reference/cndb_archive_layout.rst.
const HEAD = 32768;
const CATALOG = 2 * 1024 * 1024;
const PAGE = 64 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', {fatal: true});
const uint = (x, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(x) && x >= 0 && x <= max;
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const tuple = (a, n) => Array.isArray(a) && a.length === n;
const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);

function check(ok, what) {
  if (!ok) throw Error('Invalid or unsupported CNDB 5 ' + what + '.');
}

const crcTable = Uint32Array.from({length: 256}, (_, x) => {
  for (let i = 0; i < 8; i++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
  return x;
});

function checksum(...parts) {
  let crc = 0xffffffff;
  for (const bytes of parts) {
    for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
  }
  return ~crc >>> 0;
}

async function inflate(bytes, limit) {
  if (typeof DecompressionStream === 'undefined') {
    throw Error('Opening CNDB 5 requires a browser with DecompressionStream support.');
  }
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      check(size <= limit, 'decompressed size');
      chunks.push(value);
    }
  } catch (cause) {
    await reader.cancel().catch(() => {});
    throw Error('Damaged or oversized CNDB 5 compressed data.', {cause});
  }
  const result = new Uint8Array(size);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

// JSON.parse alone would discard duplicate names, reorder numeric keys and
// round 64-bit frame IDs. Parse only the archive's integer JSON dialect;
// typed floating-point metadata is stored as base64, not JSON numbers.
const order = Symbol('member order');
function parsePage(bytes) {
  const text = utf8.decode(bytes);
  let i = 0, budget = 4_000_000;
  const skip = () => { while (i < text.length && ' \n\r\t'.includes(text[i])) i++; };
  const take = token => {
    skip();
    if (text[i] !== token) return false;
    i++;
    return true;
  };
  function string() {
    const start = i;
    check(text[i++] === '"', 'JSON key');
    while (i < text.length) {
      const c = text[i++];
      if (c === '"') return JSON.parse(text.slice(start, i));
      if (c === '\\') i++;
    }
    throw Error('Unterminated CNDB 5 string.');
  }
  function value(depth) {
    check(depth <= 80 && --budget >= 0, 'JSON complexity');
    if (take('{')) {
      const obj = Object.create(null);
      obj[order] = [];
      if (!take('}')) {
        do {
          skip();
          const key = string();
          check(!Object.hasOwn(obj, key) && take(':'), 'JSON key or duplicate name');
          obj[order].push(key);
          obj[key] = value(depth + 1);
        } while (take(','));
        check(take('}'), 'object');
      }
      return obj;
    }
    if (take('[')) {
      const arr = [];
      if (!take(']')) {
        do { arr.push(value(depth + 1)); } while (take(','));
        check(take(']'), 'array');
      }
      return arr;
    }
    if (text[i] === '"') return string();
    for (const literal of ['null', 'true', 'false']) {
      if (text.startsWith(literal, i)) {
        i += literal.length;
        return JSON.parse(literal);
      }
    }
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else while (text[i] >= '0' && text[i] <= '9') i++;
    check(i > start && i - start <= 20, 'integer');
    const digits = text.slice(start, i);
    const n = Number(digits);
    check(Number.isInteger(n), 'number');
    return Number.isSafeInteger(n) ? n : BigInt(digits);
  }
  const result = value(0);
  skip();
  check(i === text.length && record(result), 'JSON page');
  return result;
}

function checkSpan(span, size, limit = PAGE) {
  check(tuple(span, 2) && uint(span[0], size) && span[0] >= HEAD &&
    uint(span[1], limit) && span[1] > 0 && span[1] <= size - span[0], 'byte range');
}

async function read(file, start, length) {
  const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  check(bytes.length === length, 'truncated range');
  return bytes;
}

function directory(bytes, size) {
  const header = view(bytes);
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  check(magic === 'CNDB5\r\n\x1a' || magic === 'CNDB51\r\n', 'signature');
  check(header.getBigUint64(8, true) === BigInt(size), 'file size');
  const end = 24 + header.getUint32(16, true);
  check(end > 24 && end <= HEAD && !bytes.subarray(end).some(Boolean), 'directory or padding');
  const data = bytes.subarray(24, end);
  check(checksum(data) === header.getUint32(20, true), 'directory checksum');
  return {data, is51: magic === 'CNDB51\r\n'};
}

function selectNames(names, requested) {
  const chosen = new Map();
  for (const name of names) {
    check((name === '/' && names.length === 1) ||
      (name && !/[\/\0]/.test(name) && name !== '.' && name !== '..'), 'trajectory name');
    if (requested !== undefined && name !== requested) continue;
    const parts = /^replica(\d+)_(chr.+)$/i.exec(name);
    if (!parts) {
      chosen.set(name, name);
      continue;
    }
    const key = 'replica/' + parts[2].toLowerCase();
    const previous = chosen.get(key);
    check(parts[1].length <= 20, 'replica');
    if (!previous || BigInt(parts[1]) < BigInt(/^replica(\d+)/i.exec(previous)[1])) chosen.set(key, name);
  }
  check(chosen.size > 0 && chosen.size <= 4096, 'number of selected chromosomes');
  return [...chosen.values()];
}

async function descriptors(file, root, names, selected) {
  if (!Object.hasOwn(root, 'pages')) return root.trajectories;
  const pages = root.pages;
  check(Array.isArray(pages) && pages.length > 0 && pages.length <= names.length, 'descriptor pages');
  const groups = pages.map(() => []);
  for (const name of names) {
    const page = root.trajectories[name];
    check(uint(page, groups.length - 1), 'page index');
    groups[page].push(name);
  }
  const result = Object.create(null);
  const wanted = new Set(selected);
  let last = HEAD, descriptorBytes = 0;
  for (const [i, page] of pages.entries()) {
    check(tuple(page, 3) && groups[i].length > 0 && groups[i].length <= 128, 'descriptor page');
    const [start, length, crc] = page;
    checkSpan([start, length], file.size, CATALOG);
    check(start >= last && uint(crc, 0xffffffff), 'descriptor span or checksum');
    last = start + length;
    if (!groups[i].some(name => wanted.has(name))) continue;
    const data = await read(file, start, length);
    check(checksum(data) === crc, 'descriptor checksum');
    const decoded = await inflate(data, CATALOG);
    descriptorBytes += decoded.length;
    check(descriptorBytes <= PAGE, 'browser descriptor budget');
    const entries = parsePage(decoded);
    check(entries[order].length === groups[i].length &&
      groups[i].every((name, j) => entries[order][j] === name), 'descriptor names or order');
    for (const name of groups[i]) if (wanted.has(name)) result[name] = entries[name];
  }
  return result;
}

function layout(entry, size, name, is51) {
  check(record(entry) && ['<f4', '>f4', '<f8', '>f8'].includes(entry.dtype), 'coordinate dtype');
  // A 5.1 assembly can contain unmodified 5.0 trajectories.
  check(!('codec' in entry) || (is51 && entry.codec === 'adaptive'), 'tile codec');
  const {count, beads, first, step, prefix, offset, identity} = entry;
  const width = Number(entry.dtype[2]);
  check(uint(count, 10_000_000) && count && uint(beads, 1_000_000) && beads, 'browser frame dimensions');
  const id = n => uint(n) || (typeof n === 'bigint' && n >= 0n && n < 2n ** 63n);
  check(id(first) && id(step) && BigInt(first) + BigInt(count - 1) * BigInt(step) < 2n ** 63n &&
    (prefix === '' || prefix === 't_'), 'frame IDs');
  if (step === 0) checkSpan(entry.ids, size);
  if ('chain_index' in entry) check(identity !== undefined && uint(entry.chain_index), 'chain index');
  if ('source_trajectory' in entry) {
    check(typeof entry.source_trajectory === 'string' && entry.source_trajectory.length, 'source trajectory');
  }
  if (identity !== undefined) {
    const label = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$/.test(x);
    check(tuple(identity, 3) && id(identity[0]) && typeof identity[1] === 'string' &&
      identity[1].startsWith('chr') && label(identity[1].slice(3)) &&
      (identity[2] === null || label(identity[2])) &&
      name === 'replica' + identity[0] + '_' + identity[1] + (identity[2] === null ? '' : '_copy' + identity[2]),
    'chromosome identity');
  }
  checkSpan(entry.metadata, size);
  check(('slots' in entry) !== ('segments' in entry), 'slot layout');
  const segments = 'slots' in entry ? [[count, entry.slots]] : entry.segments;
  check(Array.isArray(segments) && segments.length && segments.length <= 64, 'segment count');
  const blocks = Math.ceil(beads / 1600);
  const blockSize = Math.ceil(beads / blocks);
  let row = 0, volume = 0, firstStride;
  for (const segment of segments) {
    check(tuple(segment, 2), 'segment');
    const [end, slots] = segment;
    check(uint(end, count) && end > row && tuple(slots, blocks), 'segment endpoint or slot count');
    let stride = 0;
    for (const [j, len] of slots.entries()) {
      const n = Math.min(blockSize, beads - j * blockSize);
      check(uint(len, 8 + n * 3 * width) && len >= (entry.codec === 'adaptive' ? 10 : 9), 'slot size');
      stride += len;
    }
    if (!row) firstStride = stride;
    volume += (end - row) * stride;
    row = end;
  }
  check(row === count, 'incomplete segments');
  checkSpan([offset, volume], size, size);
  return {blockSize, width, slots: segments[0][1], firstStride};
}

async function validateIds(file, entry) {
  if (entry.step !== 0) return;
  const size = 8 * entry.count;
  const bytes = await inflate(await read(file, ...entry.ids), size);
  check(bytes.length === size, 'ID table length');
  const ids = view(bytes);
  let previous = -1n;
  for (let i = 0; i < size; i += 8) {
    const id = ids.getBigInt64(i, true);
    check(id > previous && (i || id === BigInt(entry.first)), 'ID order or first ID');
    previous = id;
  }
}

function checkBits(bytes, bits) {
  check(bytes.length === Math.ceil(bits / 8) &&
    (bits % 8 === 0 || !(bytes.at(-1) >> (bits % 8))), 'packed length or padding');
}

function unpack(payload, words) {
  const width = words.BYTES_PER_ELEMENT;
  const rows = words.length / 3;
  const masked = payload[0] === 4;
  let pos = 1, observed = rows;
  const missing = i => masked && (payload[1 + (i >> 3)] & (1 << (i & 7)));
  if (masked) {
    pos += Math.ceil(rows / 8);
    checkBits(payload.subarray(1, pos), rows);
    for (let i = 0; i < rows; i++) if (missing(i)) observed--;
  }
  // The first observed XYZ is absolute and little-endian even for >f4 / >f8.
  const previous = [];
  if (observed) {
    check(pos + 3 * width <= payload.length, 'packed origin');
    const data = view(payload);
    for (let j = 0; j < 3; j++, pos += width) {
      previous.push(width === 4 ? BigInt(data.getUint32(pos, true)) : data.getBigUint64(pos, true));
    }
  }
  const shifts = [], widths = [];
  let rowBits = 0;
  if (observed > 1) {
    check(pos + 6 <= payload.length, 'packed header');
    for (let j = 0; j < 3; j++) {
      const shift = payload[pos + j], bits = payload[pos + 3 + j];
      check(shift < 8 * width && shift + bits <= 8 * width, 'packed field width');
      shifts.push(BigInt(shift));
      widths.push(bits);
      rowBits += bits;
    }
    pos += 6;
  }
  checkBits(payload.subarray(pos), Math.max(0, observed - 1) * rowBits);

  // Fields are LSB-first across byte and row boundaries; gaps don't advance prediction.
  let pending = 0n, available = 0, first = true;
  for (let i = 0; i < rows; i++) {
    if (missing(i)) {
      words.fill(width === 4 ? 0x7fc00000 : 0x7ff8000000000000n, i * 3, i * 3 + 3);
      continue;
    }
    for (let j = 0; j < 3; j++) {
      if (!first) {
        const bits = widths[j];
        while (available < bits) {
          pending |= BigInt(payload[pos++]) << BigInt(available);
          available += 8;
        }
        const z = BigInt.asUintN(bits, pending);
        pending >>= BigInt(bits);
        available -= bits;
        const delta = ((z >> 1n) ^ -(z & 1n)) << shifts[j];
        previous[j] = BigInt.asUintN(width * 8, previous[j] + delta);
      }
      words[i * 3 + j] = width === 4 ? Number(previous[j]) : previous[j];
    }
    first = false;
  }
}

function copyRaw(bytes, words, little) {
  const data = view(bytes);
  for (let i = 0; i < words.length; i++) {
    words[i] = words.BYTES_PER_ELEMENT === 4 ? data.getUint32(i * 4, little) : data.getBigUint64(i * 8, little);
  }
}

async function decodeBlock(payload, words, little, adaptive) {
  const count = words.length, width = words.BYTES_PER_ELEMENT;
  const raw = words.byteLength;
  if (payload.length === raw) return copyRaw(payload, words, little);
  if (adaptive) {
    check(payload.length >= 2 && payload.length < raw, 'adaptive block length');
    const tag = payload[0];
    if (tag === 3 || tag === 4) return unpack(payload, words);
    payload = payload.subarray(1);
    if (tag === 2) {
      const planes = await inflate(payload, raw);
      check(planes.length === raw, 'shuffled byte planes');
      const bytes = new Uint8Array(raw);
      for (let j = 0; j < width; j++) {
        for (let i = 0; i < count; i++) bytes[i * width + j] = planes[j * count + i];
      }
      return copyRaw(bytes, words, little);
    }
    check(tag === 1, 'adaptive tile tag');
  }
  const cut = (width - 2) * count;
  check(payload.length > cut && payload.length < raw, 'encoded block length');
  const high = await inflate(payload.subarray(cut), 2 * count);
  check(high.length === 2 * count, 'truncated byte planes');
  // The codec predicts IEEE words per axis, not numerical coordinate deltas.
  // Restore each bit pattern exactly, including negative zero and missing sites.
  const previous = [0n, 0n, 0n];
  for (let i = 0; i < count; i++) {
    let u = BigInt(high[i + count] * 256 + high[i]);
    for (let j = width - 3; j >= 0; j--) u = (u << 8n) | BigInt(payload[j * count + i]);
    const delta = (u >> 1n) ^ -(u & 1n);
    const word = previous[i % 3] = BigInt.asUintN(width * 8, previous[i % 3] + delta);
    words[i] = width === 4 ? Number(word) : word;
  }
}

async function firstFrame(file, entry, plan) {
  const {blockSize, width, slots, firstStride} = plan;
  const bytes = await read(file, entry.offset, firstStride);
  const frame = view(bytes);
  const xyz = width === 4 ? new Float32Array(entry.beads * 3) : new Float64Array(entry.beads * 3);
  // Write unsigned words directly to preserve all IEEE patterns, including noncanonical NaNs.
  const words = width === 4 ? new Uint32Array(xyz.buffer) : new BigUint64Array(xyz.buffer);
  const rowAndBlock = new Uint8Array(8); // row zero even when the first ID is not zero
  let pos = 0;
  for (const [j, slot] of slots.entries()) {
    const length = frame.getUint32(pos, true);
    const expected = frame.getUint32(pos + 4, true);
    check(length && length <= slot - 8, 'payload length');
    const payload = bytes.subarray(pos + 8, pos + 8 + length);
    view(rowAndBlock).setUint32(4, j, true);
    check(checksum(rowAndBlock, payload) === expected, 'coordinate checksum');
    check(!bytes.subarray(pos + 8 + length, pos + slot).some(Boolean), 'slot padding');
    const start = j * blockSize;
    await decodeBlock(payload, words.subarray(start * 3, (start + blockSize) * 3),
      entry.dtype[0] === '<', entry.codec === 'adaptive');
    pos += slot;
  }
  return xyz;
}

function base64(s) {
  check(typeof s === 'string' && s.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(s), 'base64');
  const raw = atob(s);
  check(btoa(raw) === s, 'base64 encoding');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// Metadata may contain binary16 labels even on older browsers without
// DataView.getFloat16. Coordinates themselves must use binary32 or binary64.
function halfFloat(bits) {
  const exponent = (bits >> 10) & 31;
  const fraction = (bits & 1023) / 1024;
  if (exponent === 31) return fraction ? NaN : bits & 0x8000 ? -Infinity : Infinity;
  return (bits & 0x8000 ? -1 : 1) *
    (exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14);
}

function values(item, shape) {
  check(tuple(item, 3) && typeof item[0] === 'string' && tuple(item[1], shape.length) &&
    shape.every((n, i) => item[1][i] === n), 'annotation dimensions');
  const [kind, , content] = item;
  const n = shape.reduce((a, b) => a * b, 1);
  if (kind === 'utf8' || kind === 'bytes') {
    check(tuple(content, n), 'string count');
    return content.map(x => {
      if (typeof x === 'string') return x;
      check(tuple(x, 1), 'string encoding');
      return utf8.decode(base64(x[0]));
    });
  }
  check(/^[<>|](?:[iu][1248]|f[248]|S[1-9]\d{0,6})$/.test(kind), 'annotation dtype');
  const width = Number(kind.slice(2));
  const bytes = base64(content);
  check(bytes.length === n * width, 'annotation length');
  if (kind[1] === 'S') return Array.from({length: n}, (_, i) =>
    utf8.decode(bytes.subarray(i * width, (i + 1) * width)).replace(/\0+$/, ''));
  const data = view(bytes);
  const method = 'get' + (kind[1] === 'f' ? 'Float' : (width === 8 ? 'Big' : '') +
    (kind[1] === 'u' ? 'Uint' : 'Int')) + (width * 8);
  return Array.from({length: n}, (_, i) => {
    if (kind[1] === 'f' && width === 2) return halfFloat(data.getUint16(i * 2, kind[0] !== '>'));
    const value = data[method](i * width, kind[0] !== '>');
    check(typeof value !== 'bigint' || Number.isSafeInteger(Number(value)), 'unsafe annotation integer');
    return Number(value);
  });
}

async function metadata(file, span) {
  const tree = parsePage(await inflate(await read(file, ...span), PAGE));
  check(record(tree.attrs) && record(tree.children), 'annotation tree');
  return tree;
}

function attribute(tree, key) {
  check(record(tree) && record(tree.attrs), 'attribute group');
  const value = tree.attrs[key];
  if (value === undefined) return null;
  check(tuple(value, 3), 'attribute');
  return String(values(value, tuple(value[1], 1) ? [1] : [])[0]);
}

function columns(tree, root, name, beads) {
  const attr = key => attribute(tree, key) ?? attribute(tree.children._cndb_source ?? root, key);
  const chromosome = attr('chromosome')?.trim();
  const suffix = /(?:^|_)(chr.+)$/i.exec(name)?.[1];
  const fallback = chromosome && !/^unknown$/i.test(chromosome)
    ? (/^(?:\d+|x|y|m|mt)$/i.test(chromosome) ? 'chr' + chromosome : chromosome)
    : name === '/' ? 'Chromosome' : name;
  const field = (key, shape) => {
    const node = tree.children[key];
    if (node === undefined) return null;
    check(record(node) && record(node.attrs), 'annotation dataset');
    return values(node.data, shape);
  };
  const types = field('types', [beads]);
  let intervals = field('_ndb_genomic_intervals', [beads, 2]);
  if (!intervals && attr('genomic_position_provenance') !== 'bead_index_only') {
    intervals = field('genomic_position', [beads, 2]);
  }
  if (intervals) check(intervals.every(Number.isSafeInteger), 'genomic interval');
  return {name: suffix || fallback, types, intervals};
}

export async function readCNDB5(file, {id, firstFrame: firstID, frameCount} = {}) {
  check(uint(file.size) && file.size >= HEAD, 'file size');
  const {data, is51} = directory(await read(file, 0, HEAD), file.size);
  const root = parsePage(await inflate(data, CATALOG));
  check(is51 ? root.version === '5.1' : !('version' in root), 'directory version');
  check(record(root.trajectories), 'directory');
  checkSpan(root.metadata, file.size);
  const names = root.trajectories[order];
  const selected = selectNames(names, id);
  const entries = await descriptors(file, root, names, selected);
  const global = await metadata(file, root.metadata);
  const output = [];
  let total = 0;
  for (const name of selected) {
    const entry = entries[name];
    const plan = layout(entry, file.size, name, is51);
    if (firstID !== undefined) check(String(entry.first) === String(firstID), 'first frame ID');
    if (frameCount !== undefined) check(entry.count === frameCount, 'frame count');
    total += entry.beads;
    check(total <= 2_000_000, 'browser bead limit');
    await validateIds(file, entry);
    const annotations = columns(await metadata(file, entry.metadata), global, name, entry.beads);
    output.push({...annotations, xyz: await firstFrame(file, entry, plan)});
  }
  return output;
}
