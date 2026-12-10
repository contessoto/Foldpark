"""Rebuild Foldpark's small first-frame indexes from NDB's released ENCODE catalog.

Usage: python tools/index-encode-models.py /path/to/encode-physical-models.json
Requires h5py and requests. Reads HDF5 directory metadata and the embedded object
index by byte range; chromosome coordinates and other trajectory frames are not copied.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import multiprocessing
import gzip
import io
import json
from pathlib import Path
import re
import time

import h5py
import requests


def read_range(session, file, start, end):
    url = file["stream_url"]
    if not url.startswith("https://encode-public.s3.amazonaws.com/"):
        raise ValueError("Unexpected ENCODE source URL")
    expected = f"bytes {start}-{end - 1}/{file['file_size']}"
    with session.get(url, headers={"Range": f"bytes={start}-{end - 1}"}, stream=True,
                     allow_redirects=False, timeout=(10, 75)) as response:
        if response.status_code != 206 or response.headers.get("Content-Range") != expected:
            raise OSError(f"Range request returned {response.status_code} for {file['accession']}")
        content = response.content
        if len(content) != end - start:
            raise OSError("Incomplete ENCODE response")
        return content


class HeaderPages(io.RawIOBase):
    def __init__(self, session, file):
        self.session = session
        self.file = file
        self.offset = 0
        self.pages = {}

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.offset

    def seek(self, offset, whence=0):
        base = (0, self.offset, self.file["file_size"])[whence]
        self.offset = base + offset
        return self.offset

    def readinto(self, buffer):
        size = self.file["file_size"]
        n = min(len(buffer), size - self.offset)
        if n <= 0:
            return 0
        start = self.offset // 65536 * 65536
        end = min(size, max(start + 65536, self.offset + n))
        if end - start > 4 * 1024 * 1024:
            raise ValueError("Unexpectedly large metadata read")
        key = (start, end)
        if key not in self.pages:
            self.pages[key] = read_range(self.session, self.file, start, end)
        within = self.offset - start
        buffer[:n] = self.pages[key][within:within + n]
        self.offset += n
        return n


def first_frame_index(source):
    # The embedded index is a map of absolute HDF5 group names to flat
    # {child name: object header offset} dictionaries. Parse one group at a time
    # instead of holding up to several million unrelated frame offsets in RAM.
    groups, frames = {}, {}
    pattern = rb'"(/replica(\d+)_chr([\w.-]+)(/spatial_position)?)"\s*:\s*(\{[^{}]*\})'
    for match in re.finditer(pattern, source):
        _, replica, chromosome, spatial, contents = match.groups()
        key = (int(replica), chromosome.decode("ascii"))
        if spatial:
            ids = json.loads(contents)
            numbers = [int(label) for label in ids if label.isdigit()]
            if numbers:
                first = min(numbers)
                frames[key] = [str(first), ids[str(first)], len(numbers)]
        else:
            children = json.loads(contents)
            groups[key] = [children.get("types"), children.get("genomic_position")]
    rides = []
    for (replica, chrom), (frame, offset, count) in frames.items():
        if (replica, chrom) not in groups:
            continue
        types, intervals = groups[replica, chrom]
        rides.append([replica, chrom, frame, offset, types, intervals, count])
    if not rides:
        raise ValueError("No indexed chromosome frames")
    return sorted(rides, key=lambda ride: (int(ride[1]) if ride[1].isdigit() else 100, ride[1], ride[0]))


def probe_unindexed(payload):
    """Resolve native HDF5 object addresses for one chromosome's source groups."""
    file, names = payload
    result = []
    with requests.Session() as session, h5py.File(HeaderPages(session, file), "r") as h5:
        for name in names:
            match = re.fullmatch(r"replica(\d+)_chr([\w.-]+)", name)
            group = h5[name]
            frames = group["spatial_position"]
            # Test the two canonical first labels without enumerating thousands
            # of frame links across the remote file. Unresolved conventions are omitted.
            first = next((key for key in ("0", "1") if key in frames), None)
            if first is None:
                continue
            frame = frames[first]
            if len(frame.shape) != 2 or frame.shape[1] != 3 or frame.shape[0] < 4:
                continue
            headers = []
            for key in ("types", "genomic_position"):
                headers.append(h5py.h5o.get_info(group[key].id).addr if key in group else None)
            # An unindexed archive does not cheaply establish a complete frame count.
            result.append([int(match[1]), match[2], first, h5py.h5o.get_info(frame.id).addr, *headers, None])
    return result


def native_index(file, names):
    # Each process owns its HTTP connection and HDF5 handle. h5py serializes
    # HDF5 calls between threads; separate processes allow concurrent byte ranges.
    size = 8
    tasks = [(file, names[i:i + size]) for i in range(0, len(names), size)]
    with ProcessPoolExecutor(max_workers=12, mp_context=multiprocessing.get_context("spawn")) as workers:
        result = [row for batch in workers.map(probe_unindexed, tasks) for row in batch]
    if not result:
        raise ValueError("No first-frame dataset was verified in the original file")
    return sorted(result, key=lambda row: (int(row[1]) if row[1].isdigit() else 100, row[1], row[0]))


def fetch_index(annotation, target, cache):
    file = annotation["cndb"]
    accession = file["accession"]
    path = target / f"{accession}.json"
    previous = cache / f"{accession}.json" if cache else None
    if previous and previous.exists():
        prior = json.loads(previous.read_bytes())
        if prior.get("sourceMd5") == file["md5sum"]:
            path.write_bytes(previous.read_bytes())
            return len(prior["rides"])
    with requests.Session() as session, h5py.File(HeaderPages(session, file), "r") as h5:
        if "_index" in h5:
            native_groups = None
            index = h5["_index"]
            offset, length = index.id.get_offset(), index.id.get_storage_size()
            if offset is None or length > 70 * 1024 * 1024 or offset + length > file["file_size"]:
                raise ValueError("Unsupported embedded index layout")
        else:
            native_groups = [key for key in h5.keys() if re.fullmatch(r"replica\d+_chr[\w.-]+", key)]
    if native_groups is None:
        with requests.Session() as session:
            compressed = read_range(session, file, offset, offset + length)
        rides = first_frame_index(gzip.decompress(compressed))
    else:
        rides = native_index(file, native_groups)
    out = {"sourceMd5": file["md5sum"], "rides": rides}
    path.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    return len(rides)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "public/chromosomes/encode")
    parser.add_argument("--reuse", type=Path, help="Previously built first-frame index directory")
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    document = json.loads(args.catalog.read_bytes())

    def build(a):
        f = a["cndb"]
        result = {"id": f["accession"], "accession": a["accession"], "biosample": a["biosample"]["term_name"],
                  "assembly": a["assembly"], "classification": a["biosample"]["classification"],
                  "source": f["record_url"], "annotationUrl": a["annotation_url"],
                  "url": f["stream_url"], "size": f["file_size"], "md5": f["md5sum"]}
        for attempt in range(3):
            try:
                result["trajectoryCount"] = fetch_index(a, args.out, args.reuse)
                break
            except (ValueError, OSError, KeyError, RuntimeError, requests.RequestException) as exc:
                if attempt == 2:
                    result["trajectoryCount"] = 0
                    result["unavailable"] = "The source file’s HDF5 directory could not be read. No chromosome frames have been verified."
                    print(result["id"], str(exc)[:160], flush=True)
                else:
                    time.sleep(1)
        print(result["id"], result["trajectoryCount"], flush=True)
        return result

    with ThreadPoolExecutor(max_workers=args.jobs) as workers:
        models = list(workers.map(build, document["annotations"]))
    catalog = {"source": document["source"], "sourceDate": document["generated_at"], "models": models}
    (args.out / "catalog.json").write_text(json.dumps(catalog, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
