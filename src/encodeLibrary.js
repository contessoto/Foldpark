import { chromosomeFromColumns } from './chromosome.js';

const base = `${import.meta.env?.BASE_URL ?? './'}chromosomes/encode/`;
const MAX_RANGE = 4 * 1024 * 1024;
const sampleIndexes = new Map();
let catalog;

async function readJSON(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error('The ENCODE catalog file could not be loaded. Please retry.');
  return response.json();
}

export async function getEncodeCatalog({ signal } = {}) {
  if (!catalog) catalog = (await readJSON(base + 'catalog.json', signal)).models;
  return catalog;
}

async function lookup(id, signal) {
  const matches = await getEncodeCatalog({ signal });
  const model = matches.find(candidate => candidate.id === id);
  if (!model) throw Error('Unknown ENCODE model.');
  if (model.unavailable) throw Error(model.unavailable);
  return model;
}

export async function getEncodeTrajectories(id, { signal } = {}) {
  if (sampleIndexes.has(id)) return sampleIndexes.get(id);
  const model = await lookup(id, signal);
  const index = await readJSON(base + id + '.json', signal);
  if (index.sourceMd5 !== model.md5) throw Error('The ENCODE trajectory index does not match this release.');
  const records = index.rides.map(([replica, chromosome, firstFrame, frame, types, intervals, frameCount]) => ({
    id: `replica${replica}_chr${chromosome}`, replica, chromosome, firstFrame, frameCount,
    frameOffset: frame, typesOffset: types, intervalsOffset: intervals
  }));
  sampleIndexes.set(id, records);
  return records;
}

function rangeReader(model, signal) {
  const url = new URL(model.url);
  if (url.origin !== 'https://encode-public.s3.amazonaws.com' || url.username || url.password) {
    throw Error('Unknown ENCODE data host.');
  }
  const pageSize = 65536;
  const pages = new Map();

  async function range(start, end) {
    const timeout = AbortSignal.timeout(45000);
    const response = await fetch(url, {
      headers: { Range: `bytes=${start}-${end - 1}` },
      credentials: 'omit', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    const expected = `bytes ${start}-${end - 1}/${model.size}`;
    if (response.status !== 206 || response.headers.get('Content-Range') !== expected ||
        Number(response.headers.get('Content-Length')) !== end - start) {
      await response.body?.cancel();
      throw Error('The ENCODE server did not return the requested byte range.');
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength !== end - start) throw Error('Incomplete ENCODE response.');
    return buffer;
  }

  return { async read(start, length) {
    const end = start + length;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) ||
        start < 0 || length < 0 || end > model.size || length > MAX_RANGE) {
      throw Error('Invalid ENCODE frame range.');
    }
    if (!length) return new ArrayBuffer(0);
    const baseOffset = Math.floor(start / pageSize) * pageSize;
    if (end > baseOffset + pageSize) return range(start, end);
    if (!pages.has(baseOffset)) {
      if (pages.size >= 32) pages.delete(pages.keys().next().value);
      pages.set(baseOffset, range(baseOffset, Math.min(baseOffset + pageSize, model.size)));
    }
    const bytes = await pages.get(baseOffset);
    return bytes.slice(start - baseOffset, end - baseOffset);
  }};
}

export async function loadEncodeRide(id, trajectoryId, { signal } = {}) {
  const model = await lookup(id, signal);
  const records = await getEncodeTrajectories(id, { signal });
  const trajectory = trajectoryId ? records.find(record => record.id === trajectoryId) : records[0];
  if (!trajectory) throw Error('This chromosome and replica are absent from the ENCODE file.');
  const chain = `chr${trajectory.chromosome}`;
  const title = `${model.biosample} · ${chain} · ${model.assembly} · replica ${trajectory.replica}, frame ${trajectory.firstFrame}`;
  const reader = rangeReader(model, signal);
  // This page is cached for both the HDF5 superblock and the native directory.
  const magic = String.fromCharCode(...new Uint8Array(await reader.read(0, 8)));
  if (magic.startsWith('CNDB5')) {
    const { readCNDB5 } = await import('./cndb5.js');
    // Native archives contain their own offsets. Keep the catalog's exact
    // replica, chromosome and frame checks, not its HDF5 object addresses.
    const file = {size: model.size, slice(start, end) {
      return {async arrayBuffer() {
        if (end - start <= MAX_RANGE) return reader.read(start, end - start);
        const bytes = new Uint8Array(end - start);
        for (let pos = start; pos < end; pos += MAX_RANGE) {
          const chunk = await reader.read(pos, Math.min(MAX_RANGE, end - pos));
          bytes.set(new Uint8Array(chunk), pos - start);
        }
        return bytes.buffer;
      }};
    }};
    const [frame] = await readCNDB5(file, trajectory);
    return chromosomeFromColumns(id, title, chain, frame.xyz.length / 3, frame.xyz, frame.types, frame.intervals);
  }
  const { frameOffset, typesOffset, intervalsOffset } = trajectory;
  // The compact shipped index maps these aliases to the original object's header.
  // This skips the full embedded index, which can describe millions of other frames.
  const links = { coordinates: frameOffset };
  if (typesOffset != null) links.types = typesOffset;
  if (intervalsOffset != null) links.intervals = intervalsOffset;
  const { openH5File } = await import('hdf5-indexed-reader/dist/hdf5-indexed-reader.esm.js');
  const h5 = await openH5File({ reader, index: { '/': links } });
  const frame = await h5.get('coordinates');
  const shape = await frame.shape;
  if (shape.length !== 2 || shape[1] !== 3 || shape[0] < 4) throw Error('Invalid ENCODE frame dimensions.');
  const n = shape[0];

  async function column(name, columns) {
    if (!(name in links)) return null;
    const ds = await h5.get(name);
    const dimensions = await ds.shape;
    if (dimensions[0] !== n || (columns === 1 ? dimensions.length !== 1
      : dimensions.length !== 2 || dimensions[1] !== columns)) {
      throw Error('ENCODE bead annotations do not match the coordinate count.');
    }
    return ds.value;
  }
  const [coordinates, types, intervals] = await Promise.all([
    frame.value, column('types', 1), column('intervals', 2)
  ]);
  return chromosomeFromColumns(id, title, chain, n, coordinates, types, intervals);
}
