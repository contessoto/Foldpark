"""Refresh Foldpark's on-demand first conformations (Python 3, h5py, numpy, curl).

Run from the Foldpark root. --ndb-repo points to the official NDB checkout for
the Nir NDB text files. Existing verified snapshots are reused unless --force
is given. The NDB API supplies the catalog; extraction reads bounded HDF5
byte ranges from the public files and does not download whole trajectories.
"""
import argparse
import concurrent.futures
import functools
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import quote

import h5py
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://ndb.rice.edu'
OUT = ROOT / 'public/chromosomes/catalog'
GROUPS = [
    ('Mello_etal_2026_GM12878_500-frames', 'GM12878', 'Mello et al. (2026)', range(1, 22)),
    ('Contessoto_etal_NAR_A549_2020', 'A549', 'Contessoto et al. (2020)', [1, 8, 14, 19, 21, 22]),
    ('Oliveira_Junior_etal_2020', 'GM12878', 'Oliveira Junior et al. (2020)', [4, 8, 14, 19, 21]),
] + [
    ('Cheng_etal_' + name + '_eLife_2020', cell, 'Cheng et al. (2020)', [1, 2, 8, 14, 19, 21, 22])
    for name, cell in [('H1-hESC', 'H1-hESC'), ('Hela-S3', 'HeLa-S3'), ('HMEC', 'HMEC'),
                       ('HUVEC', 'HUVEC'), ('IMR90', 'IMR90'), ('K562', 'K562')]
]
NIR = 'Nir_etal_PlosGen_2018'
BINTU = 'Bintu_etal_Science_2018'


class MissingTrace(ValueError):
    pass


def request(url, byte_range=None):
    command = ['curl', '--fail', '--silent', '--show-error', '--max-time', '18',
               '--retry', '1', '--retry-max-time', '22', '--write-out', '%{http_code}']
    if byte_range is not None:
        a, b = byte_range
        command += ['--range', f'{a}-{b - 1}', '--max-filesize', str(b - a)]
    content = subprocess.check_output(command + [url], stderr=subprocess.PIPE)
    body, code = content[:-3], content[-3:]
    if byte_range is not None and (code != b'206' or len(body) != b - a):
        raise ValueError('NDB server did not honor the exact byte range')
    return body


class RangeFile(io.RawIOBase):
    """Seekable HDF5 file backed by a small cache of public HTTP ranges."""
    block = 65536

    def __init__(self, url, size):
        self.url, self.size, self.pos = url, size, 0
        self.bytes_requested = 0

    def bounded_range(self, start, end):
        self.bytes_requested += end - start
        if self.bytes_requested > 8 * 1024 * 1024:
            raise OSError('First-frame extraction exceeded the 8 MiB range budget')
        return request(self.url, (start, end))

    @functools.lru_cache(maxsize=24)
    def page(self, index):
        start = index * self.block
        return self.bounded_range(start, min(start + self.block, self.size))

    def readinto(self, buf):
        total = min(len(buf), self.size - self.pos)
        if total <= 0:
            return 0
        end = self.pos + total
        if total >= self.block:
            buf[:total] = self.bounded_range(self.pos, end)
            self.pos = end
            return total
        cursor = 0
        while self.pos < end:
            index, offset = divmod(self.pos, self.block)
            page = self.page(index)
            count = min(len(page) - offset, end - self.pos)
            buf[cursor:cursor + count] = page[offset:offset + count]
            self.pos += count
            cursor += count
        return total

    def seek(self, offset, whence=0):
        self.pos = (0, self.pos, self.size)[whence] + offset
        return self.pos

    def tell(self):
        return self.pos


def source_url(entry):
    return BASE + '/d/' + quote(entry['id'], safe='/')


def first_frame(handle, chromosome):
    if '1' in handle or '0' in handle:
        group = frames = handle
        trajectory = 'root'
    else:
        typical = 'replica1_chr' + chromosome
        candidates = [typical] if typical in handle else sorted(
            [name for name in handle if isinstance(handle[name], h5py.Group)
             and 'spatial_position' in handle[name]],
            key=lambda name: [int(n) if n.isdigit() else n for n in re.split(r'(\d+)', name)])
        if not candidates:
            # Some standalone root files number frames in irregular steps.
            group = frames = handle
            trajectory = 'root'
        else:
            trajectory = candidates[0]
            group = handle[trajectory]
            frames = group['spatial_position']
    key = next((k for k in ['0', '1'] if k in frames), None)
    if key is None:
        key = min((k for k in frames if k.isdigit()), key=int)
    xyz = frames[key][:]
    types = group['types'][:] if 'types' in group else np.full(len(xyz), b'NA')
    positions = group['genomic_position'][:] if 'genomic_position' in group else None
    provenance = str(group.attrs.get('genomic_position_provenance', handle.attrs.get('genomic_position_provenance', '')))
    if provenance == 'bead_index_only':
        positions = None
    chrom = str(group.attrs.get('chromosome', handle.attrs.get('chromosome', chromosome)))
    replica = str(group.attrs.get('replicate', handle.attrs.get('replicate', '1')))
    return xyz, types, positions, chrom, replica, key, trajectory


def text_model(path):
    rows = []
    assembly = ''
    for line in path.read_text().splitlines():
        if line.startswith('ASMBLY'):
            assembly = line[6:].strip()
        if line.startswith('ENDMDL') and rows:
            break
        if line.startswith('CHROM'):
            rows.append(line.split())
    assert len(set(r[3] for r in rows)) == 1
    assert [int(r[4]) for r in rows] == list(range(1, len(rows) + 1))
    return (np.array([r[5:8] for r in rows], dtype='f4'),
            np.asarray([r[2] for r in rows], dtype='S'),
            np.asarray([r[8:10] for r in rows], dtype='i4'), assembly)


def add_entry(todo, entry, cell, study, chromosome, label, identifier):
    todo.append((identifier, entry, cell, study, chromosome, label))


def selections(datasets):
    todo = []
    for ds, cell, study, chromosomes in GROUPS:
        prefix = ds.split('_')[0].lower()
        for f in datasets[ds]['files']:
            match = re.search(r'(?:chr|-C)(\d+)(?:[-.]|$)', f['name'], re.I)
            if match and int(match[1]) in chromosomes:
                n = str(int(match[1]))
                add_entry(todo, f, cell, study, n, 'chromosome ' + n, f'{prefix}-{cell.lower()}-chr{n}')
    for f in datasets[BINTU]['files']:
        name = f['name'][:-5]
        cell = name.split('_')[0]
        label = name.split('_', 1)[-1].replace('_', ' ')
        add_entry(todo, f, cell, 'Bintu et al. (2018)', '21', label, 'bintu-' + name.lower().replace('_', '-'))
    for f in datasets[NIR]['files']:
        tag = f['name'][:-5]
        if tag != 'CS1A':
            add_entry(todo, f, 'GM23248', 'Nir et al. (2018)', '19', 'chr19 region ' + tag, 'nir-' + tag.lower())
    return todo


def trace_note(identifier, original, bp):
    if not identifier.startswith('bintu-'):
        return original
    note = 'Chromatin tracing. Missing measurements split observed beads into separate rides.'
    named_range = re.search(r'chr21-(\d+)-(\d+)mb', identifier)
    if named_range and bp is not None:
        lo, hi = float(bp[0, 0]) / 1e6, float(bp[-1, 1]) / 1e6
        if abs(lo - int(named_range[1])) > 0.5 or abs(hi - int(named_range[2])) > 0.5:
            note += (f' The source filename says {named_range[1]}–{named_range[2]} Mb; '
                     f'the deposited intervals displayed here span {lo:g}–{hi:g} Mb.')
    return note


def make_one(args, job):
    ident, entry, cell, study, chromosome, label = job
    dest = OUT / (ident + '.cndb')
    source = source_url(entry)
    if dest.exists() and not args.force:
        with h5py.File(dest, 'r+') as h:
            record = json.loads(h.attrs['foldpark_metadata'])
            if ident.startswith('bintu-'):
                bp = h['genomic_position'][:] if 'genomic_position' in h else None
                updated = trace_note(ident, record['note'], bp)
                if updated != record['note']:
                    record['note'] = updated
                    h.attrs['foldpark_metadata'] = json.dumps(record)
            return ident, record
    assembly = ''
    note = ''
    if ident.startswith('nir-') and args.ndb_repo:
        tag = entry['name'][:-5]
        path = args.ndb_repo / 'main/static/structures/Template/download' / NIR / (tag + '.ndb')
        xyz, types, bp, assembly = text_model(path)
        chrom, replica, key, traj = chromosome, '', '1', 'NDB text model 1'
        source = 'https://doi.org/10.1371/journal.pgen.1007872'
        note = 'Reconstruction of a chromosome 19 region. Intervals follow the deposited NDB text model.'
    else:
        remote = RangeFile(source, entry['size'])
        with h5py.File(remote, 'r') as h:
            xyz, types, bp, chrom, replica, key, traj = first_frame(h, chromosome)
        if ident.startswith('mello-'):
            assembly = 'hg19'
            note = 'Simulation. The deposited 50 kb grid can extend beyond the chromosome end.'
        note = trace_note(ident, note, bp)
    if xyz.ndim != 2 or xyz.shape[1] != 3 or len(types) != len(xyz):
        raise ValueError('Unexpected coordinate/annotation dimensions')
    finite = np.isfinite(xyz).all(axis=1)
    if not np.any(np.convolve(finite.astype('i4'), np.ones(4, dtype='i4'), 'valid') == 4):
        raise MissingTrace('No four consecutive observed beads in the first frame')
    if bp is not None and bp.shape != (len(xyz), 2):
        raise ValueError('Unexpected genomic interval dimensions')
    title = f'{cell} · {label}'
    details = [cell, label, assembly, 'replicate ' + replica if replica else '', 'frame ' + str(key)]
    record = dict(title=title, description=' • '.join(s for s in details if s), source=source,
                  credit=study + ' · Source ↗', note=note, cellLine=cell, study=study,
                  chromosome='chr' + chromosome, path='./chromosomes/catalog/' + dest.name,
                  beadCount=len(xyz), observedBeads=int(finite.sum()), frame=str(key), replica=replica)
    with tempfile.NamedTemporaryFile(dir=OUT, suffix='.tmp', delete=False) as tmp:
        tmp_path = Path(tmp.name)
    try:
        with h5py.File(tmp_path, 'w') as h:
            h.attrs['chromosome'] = chromosome
            h.attrs['ndb_dataset'] = title
            h.attrs['source_record'] = entry['id']
            h.attrs['source_trajectory'] = traj
            h.attrs['source_frame'] = str(key)
            h.attrs['foldpark_metadata'] = json.dumps(record)
            h.create_dataset(str(key), data=xyz, compression='gzip', shuffle=True, track_times=False)
            h.create_dataset('types', data=np.asarray(types, dtype='S'), compression='gzip', track_times=False)
            if bp is not None:
                h.create_dataset('genomic_position', data=bp, compression='gzip', shuffle=True, track_times=False)
        os.chmod(tmp_path, 0o644)
        os.replace(tmp_path, dest)
    finally:
        tmp_path.unlink(missing_ok=True)
    return ident, record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ndb-repo', type=Path)
    parser.add_argument('--workers', type=int, default=2)
    parser.add_argument('--force', action='store_true')
    args = parser.parse_args()
    groups = json.loads(request(BASE + '/visual-preview/api/catalog'))['datasets']
    todo = selections({g['id']: g for g in groups if g.get('source') == 'ndb'})
    OUT.mkdir(parents=True, exist_ok=True)
    records = {}
    errors = []
    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        tasks = {pool.submit(make_one, args, job): job[0] for job in todo}
        for t in concurrent.futures.as_completed(tasks):
            try:
                k, v = t.result()
                records[k] = v
                print(k, v['beadCount'], flush=True)
            except MissingTrace as exc:
                print('Skipping', tasks[t], str(exc), flush=True)
            except Exception as exc:
                print(tasks[t], str(exc), flush=True)
                errors.append(tasks[t])
    if errors:
        raise SystemExit('Incomplete refresh; retry to reuse completed snapshots: ' + ', '.join(errors))
    manifest = 'export const ndbCatalog = ' + json.dumps(records, ensure_ascii=False, sort_keys=True, indent=2) + ';\n'
    (ROOT / 'src/ndbCatalog.js').write_text(manifest)
    print(f'{len(records)} models, {sum(f.stat().st_size for f in OUT.glob("*.cndb")):,} bytes')


if __name__ == '__main__':
    main()
