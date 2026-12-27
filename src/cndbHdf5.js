// First-frame selection for OpenMiChroM HDF5 layouts. Keep the adapter to
// hdf5-indexed-reader 1.0.1 here: its public Dataset.value reads the entire
// array, and its group iterator cannot traverse creation-order links.
import { openH5File } from 'hdf5-indexed-reader/dist/hdf5-indexed-reader.esm.js';

const LIMIT = 64 * 1024 * 1024;
const MAX_BEADS = 1_000_000;

function check(ok, reason) {
  if (!ok) throw Error('Unsupported or invalid CNDB ' + reason + '.');
}

function u64(view, at) {
  const value = Number(view.getBigUint64(at, true));
  check(Number.isSafeInteger(value), 'offset');
  return value;
}

function signature(view, name) {
  check([...name].every((ch, i) => ch.charCodeAt(0) === view.getUint8(i)), name + ' signature');
}

function localReader(file, base) {
  const pages = new Map();
  const pageSize = 16384;
  const size = file.size - base;
  return { async read(start, length) {
    check(Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 &&
      length >= 0 && length <= LIMIT && start <= size - length, 'file range');
    const page = Math.floor(start / pageSize) * pageSize;
    if (start + length > page + pageSize) return file.slice(base + start, base + start + length).arrayBuffer();
    if (!pages.has(page)) {
      if (pages.size >= 16) pages.delete(pages.keys().next().value);
      pages.set(page, await file.slice(base + page, base + Math.min(size, page + pageSize)).arrayBuffer());
    }
    return pages.get(page).slice(start - page, start - page + length);
  } };
}

async function viewAt(fh, at, bytes) {
  return new DataView(await fh.slice(at, at + bytes));
}

// HDF5 managed heap IDs in a name B-tree refer to *logical* positions.
// Translate through the doubling table instead of assuming physical order.
async function managedHeap(fh, address, offsetBytes) {
  const h = await viewAt(fh, address, 142);
  signature(h, 'FRHP');
  const width = h.getUint16(110, true), initial = u64(h, 112), max = u64(h, 120);
  check(h.getUint16(5, true) === offsetBytes + 3 && !h.getUint16(7, true) &&
    h.getUint16(128, true) === offsetBytes * 8 && width > 0 && initial > 0 && max >= initial, 'managed heap');
  const headerSize = 13 + offsetBytes;
  const root = u64(h, 132), rows = h.getUint16(140, true);
  return async (offset, length) => {
    let block = root, size = initial, relative = offset;
    for (let depth = 0; depth <= 8; depth++) {
      const header = await viewAt(fh, block, headerSize);
      check(u64(header, 5) === address && heapOffset(header, 13, offsetBytes) === offset - relative, 'heap block');
      if (depth === 0 ? !rows : size <= max) {
        signature(header, 'FHDB');
        check(relative >= headerSize && relative + length <= size, 'heap bounds');
        return block + relative;
      }
      signature(header, 'FHIB');
      const row = relative < width * initial ? 0 : 1 + Math.floor(Math.log2(relative / (width * initial)));
      check(depth || row < rows, 'link table');
      size = initial * 2 ** Math.max(0, row - 1);
      if (row) relative -= width * size;
      const index = row * width + Math.floor(relative / size);
      relative %= size;
      block = u64(await viewAt(fh, block + headerSize + 8 * index, 8), 0);
    }
    throw Error('Too many CNDB link heap levels.');
  };
}

function heapOffset(data, at, width) {
  return data.getUint32(at, true) + (width === 5 ? data.getUint8(at + 4) * 2 ** 32 : 0);
}

// Name-indexed dense links (type 5) and attributes (type 8) use the same
// B-tree traversal, with different record layouts and managed heap IDs.
async function denseRecords(obj, heapAddress, treeAddress, kind, consume) {
  const fh = obj.fh;
  const attr = kind === 8, width = attr ? 5 : 4;
  const heap = await managedHeap(fh, heapAddress, width);
  const header = await viewAt(fh, treeAddress, 34);
  signature(header, 'BTHD');
  const size = header.getUint32(6, true), record = header.getUint16(10, true);
  const depth = header.getUint16(12, true), count = u64(header, 26);
  check(header.getUint8(5) === kind && record === (attr ? 17 : 11) && size >= 32 && size <= 65536 &&
    depth <= 8 && count <= (attr ? 4096 : 1_000_000), 'name index');
  const ptr = [0];
  let total = 0;
  for (let level = 0; level < depth; level++) {
    const max = Math.floor((size - 10 - ptr[level]) / (record + ptr[level]));
    check(max > 0 && max < 256, 'link node capacity');
    total = max + (max + 1) * total;
    ptr.push(9 + (level ? Math.ceil(Math.log2(total + 1) / 8) : 0));
  }
  let seen = 0;
  async function visit(address, level, n) {
    seen += n;
    check(n > 0 && seen <= count && 10 + record*n + ptr[level]*(n + 1) <= size, 'link count');
    const node = await viewAt(fh, address, size);
    signature(node, level ? 'BTIN' : 'BTLF');
    let cursor = 6;
    for (let i = 0; i < n; i++, cursor += record) {
      const id = cursor + (attr ? 0 : 4);
      check(node.getUint8(id) === 0 && (!attr || !node.getUint8(id + 8)), 'managed heap ID');
      const length = node.getUint16(id + 1 + width, true);
      await consume(await heap(heapOffset(node, id + 1, width), length), length);
    }
    if (level) for (let i = 0; i <= n; i++, cursor += ptr[level]) {
      await visit(u64(node, cursor), level - 1, node.getUint8(cursor + 8));
    }
  }
  await visit(u64(header, 16), depth, header.getUint16(24, true));
  check(seen === count, 'incomplete link index');
}

// hdf5-indexed-reader gets compact attributes only. Repacking an NDB file
// moves its provenance into a dense heap; a bead index is not a bp interval.
async function attributes(obj) {
  const attrs = await obj.get_attributes();
  for (const msg of obj.find_msg_type(21)) {
    const info = await viewAt(obj.fh, msg.get('offset_to_message'), 20);
    const flags = info.getUint8(1), base = flags & 1 ? 4 : 2;
    check(info.getUint8(0) === 0 && !(flags & ~3), 'attribute info');
    if (info.getBigUint64(base, true) === 0xffffffffffffffffn) continue;
    await denseRecords(obj, u64(info, base), u64(info, base + 8), 8, async (offset, length) => {
      check(length >= 8, 'attribute record');
      const record = await viewAt(obj.fh, offset, length);
      const version = record.getUint8(0), start = version === 3 ? 9 : 8;
      const size = record.getUint16(2, true);
      check((version === 1 || version === 3) && size && start + size <= length, 'attribute name');
      const name = new TextDecoder().decode(new Uint8Array(record.buffer, start, size)).replace(/\0$/, '');
      if (!['chromosome', 'genomic_position_provenance', 'format_version', 'ndb_dataset', '_index_offset'].includes(name)) return;
      const padded = n => version === 1 ? Math.ceil(n / 8) * 8 : n;
      const space = start + padded(size) + padded(record.getUint16(4, true));
      check(space + 2 <= length && !record.getUint8(space + 1), 'non-scalar attribute');
      const [key, value] = await obj.unpack_attribute(offset);
      check(key === name && value != null, 'attribute value');
      attrs[name] = value;
    });
  }
  return attrs;
}

async function links(obj, embedded) {
  const out = new Map();
  function put([name, offset]) {
    check(!out.has(name) && Number.isSafeInteger(offset) && offset >= 0, 'hard link');
    out.set(name, offset);
  }
  if (embedded) {
    for (const pair of Object.entries(embedded)) put(pair);
    return out;
  }
  for (const msg of obj.msgs) {
    const at = msg.get('offset_to_message');
    switch (msg.get('type')) {
      case 17: // Legacy symbol table
        for await (const link of obj._iter_links_from_symbol_tables(msg)) put(link);
        break;
      case 6: // Compact link
        put((await obj._decode_link_msg(obj.fh, at))[1]);
        break;
      case 2: { // Dense links
        const info = await obj._decode_link_info_msg(obj.fh, at);
        if (info.get('name_btree_address') != null) {
          await denseRecords(obj, info.get('heap_address'), info.get('name_btree_address'), 5, async (offset, length) => {
            const link = await obj.fh.slice(offset, offset + length);
            put((await obj._decode_link_msg(link, 0))[1]);
          });
        }
        break;
      }
    }
  }
  return out;
}

async function child(parent, offset) {
  const obj = new parent.constructor(parent.fh, offset);
  await obj.ready;
  return obj;
}

async function unfilter(buffer, filters, mask, width, bytes) {
  let data = new Uint8Array(buffer);
  for (let i = filters.length - 1; i >= 0; i--) {
    if (mask & (1 << i)) continue;
    const id = filters[i].get('filter_id');
    if (id === 1) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
      data = new Uint8Array(bytes);
      let cursor = 0;
      const reader = stream.getReader();
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          check(cursor + value.length <= bytes, 'chunk length');
          data.set(value, cursor);
          cursor += value.length;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      check(cursor === bytes, 'truncated chunk');
    } else if (id === 2) {
      check(data.length === bytes, 'shuffled chunk length');
      const plain = new Uint8Array(bytes);
      for (let b = 0; b < width; b++) {
        for (let j = 0; j < bytes / width; j++) plain[j*width + b] = data[b*(bytes / width) + j];
      }
      data = plain;
    } else throw Error('Unsupported CNDB coordinate filter ' + id + '.');
  }
  check(data.length === bytes, 'coordinate chunk size');
  return data;
}

// CNDB 3 and 4.1 use one frame per chunk along the first dimension.
// A long chromosome can span several chunks along the second dimension.
async function firstPackedRow(obj, n) {
  const dtype = await obj.dtype;
  check(/^[<>]f[48]$/.test(dtype), 'coordinate type');
  const width = Number(dtype[2]), bytes = n * 3 * width;
  const xyz = new Uint8Array(bytes);
  const msg = obj.find_msg_type(8)[0];
  const [version, , layout, offset] = await obj._get_data_message_properties(msg.get('offset_to_message'));
  check(version === 3 || (version === 4 && layout === 1), 'coordinate layout version');
  if (layout === 1) {
    const storage = await viewAt(obj.fh, offset, 16);
    const start = u64(storage, 0);
    check(u64(storage, 8) >= bytes, 'coordinate storage');
    xyz.set(new Uint8Array(await obj.fh.slice(start, start + bytes)));
  } else {
    check(layout === 2, 'coordinate storage');
    const dims = await obj.chunks;
    check(dims.length === 3 && dims[0] === 1 && dims[1] > 0 && dims[1] <= n && dims[2] === 3, 'chunk dimensions');
    const filters = await obj.get_filter_pipeline() || [];
    let filled = 0;
    async function visit(addr, depth) {
      const header = await viewAt(obj.fh, addr, 24);
      signature(header, 'TREE');
      const count = header.getUint16(6, true);
      check(depth < 16 && header.getUint8(4) === 1 && count && count <= 4096, 'chunk tree');
      const node = await viewAt(obj.fh, addr + 24, count * 48);
      for (let pos = 0; pos < count * 48 && filled < n; pos += 48) {
        if (u64(node, pos + 8) !== 0) break;
        const ptr = u64(node, pos + 40);
        if (header.getUint8(5)) {
          await visit(ptr, depth + 1);
        } else {
          check(u64(node, pos + 16) === filled && !u64(node, pos + 24) && !u64(node, pos + 32), 'chunk position');
          const size = node.getUint32(pos, true);
          const raw = await obj.fh.slice(ptr, ptr + size);
          const data = await unfilter(raw, filters, node.getUint32(pos + 4, true), width, dims[1] * 3 * width);
          const start = filled * 3 * width;
          xyz.set(data.subarray(0, bytes - start), start);
          filled += dims[1];
        }
      }
    }
    await visit(obj._chunk_address, 0);
    check(filled >= n, 'incomplete coordinate row');
  }
  const view = new DataView(xyz.buffer);
  const getter = width === 4 ? 'getFloat32' : 'getFloat64';
  return Array.from({length: n * 3}, (_, i) => view[getter](i*width, dtype[0] === '<'));
}

function firstFrame(names) {
  let first, id;
  for (const name of names) {
    const match = /^(?:t_)?(\d+)$/.exec(name);
    if (!match) continue;
    const value = BigInt(match[1]);
    if (id === undefined || value < id) { first = name; id = value; }
  }
  return first;
}

async function annotation(group, map, key, shape) {
  if (!map.has(key)) return null;
  const obj = await child(group, map.get(key));
  const dims = await obj.shape;
  check(dims.length === shape.length && dims.every((v, i) => v === shape[i]), key + ' shape');
  const values = await obj.get_data();
  if (key !== 'types') check(values.every(Number.isSafeInteger), 'genomic interval');
  return values;
}

function chainName(key, attrs) {
  const suffix = /(?:^|_)(chr[^/]+)$/i.exec(key)?.[1];
  if (suffix) return suffix;
  const chr = String(attrs.chromosome ?? '').trim();
  if (/^(?:chr)?(?:\d+|x|y|m|mt)$/i.test(chr)) return /^chr/i.test(chr) ? chr : 'chr' + chr;
  if (chr && chr.toLowerCase() !== 'unknown') return chr;
  return key || 'Chromosome';
}

async function readChain(obj, map, attrs, version, spatialIndex) {
  const packed = map.has('coordinates') && map.has('frame_ids');
  let frame;
  if (packed) {
    check(!version || /^(?:3\.0|4\.[01])(?:\.0)?$/.test(version), 'packed version');
    frame = await child(obj, map.get('coordinates'));
  } else {
    const frames = map.has('spatial_position') ?
      await links(await child(obj, map.get('spatial_position')), spatialIndex) : map;
    const key = firstFrame(frames.keys());
    if (key === undefined) return null;
    frame = await child(obj, frames.get(key));
    if (!frame.is_dataset) return null;
    check(!version || Number.parseInt(version, 10) < 3, 'numeric frame layout');
  }
  const dims = await frame.shape;
  const n = dims.at(-2);
  check(dims.length === (packed ? 3 : 2) && dims.at(-1) === 3 && n > 0 && n <= MAX_BEADS, 'frame dimensions');
  if (packed) {
    const ids = await child(obj, map.get('frame_ids'));
    const shape = await ids.shape;
    check(shape.length === 1 && shape[0] === dims[0] && shape[0] > 0, 'frame IDs');
  }
  const xyz = packed ? await firstPackedRow(frame, n) : await frame.get_data();
  const types = await annotation(obj, map, 'types', [n]);
  const field = map.has('_ndb_genomic_intervals') ? '_ndb_genomic_intervals' : 'genomic_position';
  const intervals = String(attrs.genomic_position_provenance) === 'bead_index_only' ? null :
    await annotation(obj, map, field, [n, 2]);
  return {xyz, types, intervals};
}

export async function readHdf5CNDB(file, base = 0) {
  // Skip automatic enumeration. A 2.1 file can have a dense group with
  // thousands of frame links, while packed files use compact groups.
  const reader = localReader(file, base);
  const h5 = await openH5File({reader, index: {'/': {}}});
  const root = h5._dataobjects;
  const attrs = await attributes(root);
  // Prefer the legacy embedded map when present: walking old-style symbol
  // tables can otherwise touch metadata interleaved with every frame.
  const indexed = attrs._index_offset ? await openH5File({reader, indexOffset: attrs._index_offset}) : null;
  const index = indexed?.index;
  const map = await links(root, index?.['/']);
  const version = String(attrs.format_version ?? '').replace(/\0/g, '');
  check(!version || /^(?:[012]\.\d+|3\.0|4\.[01])(?:\.\d+)?$/.test(version), 'HDF5 version ' + version);
  const chains = [];
  const single = await readChain(root, map, attrs, version, index?.['/spatial_position']);
  if (single) {
    chains.push({name: chainName('', attrs), ...single});
  } else {
    const names = [...map.keys()].filter(key => !['Header', '_index'].includes(key))
      .sort((a, b) => a.localeCompare(b, 'en', {numeric: true}));
    const seen = new Set();
    let total = 0;
    for (const key of names) {
      const group = await child(root, map.get(key));
      if (group.is_dataset) continue;
      const groupAttrs = await attributes(group);
      const name = chainName(key, groupAttrs);
      if (seen.has(name)) continue;
      const groupLinks = await links(group, index?.['/' + key]);
      const data = await readChain(group, groupLinks, groupAttrs, version, index?.['/' + key + '/spatial_position']);
      if (data) {
        total += data.xyz.length / 3;
        check(total <= 2_000_000 && chains.length < 4096, 'browser bead or chain limit');
        seen.add(name);
        chains.push({name, ...data});
      }
    }
  }
  check(chains.length > 0, 'file: no HDF5 frames found');
  return {title: String(attrs.ndb_dataset || ''), chains};
}
