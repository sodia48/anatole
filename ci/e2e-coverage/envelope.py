"""One already-final ZIP per group. No upload of an incomplete or oversized tree."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from zipfile import ZIP_STORED, ZipFile, ZipInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pilot

check = pilot.check
LIMIT = 128 * 1024 * 1024
PARTS = (1, 2)


def identity(sha, run, part):
    check(re.fullmatch('[a-f0-9]{40}', sha) and pilot.valid_run(run)
          and type(part) is int and part in PARTS, 'pilot identity')
    return f'pilot-{sha}-{run}-{part}'


def measure(file):
    s = file.lstat()
    print('pilot_envelope_bytes', file.name, s.st_size, 'limit', LIMIT, flush=True)
    check(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and 0 < s.st_size <= LIMIT, 'ZIP refused')
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def path_parts(name):
    parts = name.split('/')
    check(len(parts) >= 2 and parts[0] in ('ledger', 'report') and len(name.encode()) <= 1024
          and all(s not in ('', '.', '..') and not re.search(r'[:\\\x00-\x1f]', s)
                  for s in parts), 'archive path')
    return parts


def seal(root, output, sha, run, part):
    name = identity(sha, run, part)
    check(root.is_dir() and not root.is_symlink() and
          {p.name for p in root.iterdir()} == {'ledger','report'}, 'incomplete group')
    ledger, report = root/'ledger', root/'report'
    pilot.verify_receipt(part, ledger, report)
    raw = pilot.budget(ledger, report)
    output.mkdir(exist_ok=False)
    target = output/(name+'.zip')
    size = count = 0
    with ZipFile(target, 'x', compression=ZIP_STORED, allowZip64=False) as z:
        for f in sorted(pilot.inventory(root)):
            rel = f.relative_to(root).as_posix()
            path_parts(rel)
            b = f.read_bytes()
            count += 1
            size += len(b)
            check(count <= pilot.GROUP_FILES and size <= pilot.GROUP_BYTES, 'payload overflow')
            item = ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (stat.S_IFREG | 0o600) << 16
            z.writestr(item, b)
    check(size == raw, 'payload drift')
    checksum = measure(target)
    # A second read of the finished ZIP is the last gate before the artifact action.
    with tempfile.TemporaryDirectory() as tmp:
        unpack(target, Path(tmp), name, checksum, part)
    check(checksum == measure(target), 'ZIP drift')
    print('pilot_sealed', name, 'sha256', checksum, 'members', count, 'raw', raw, flush=True)
    return checksum


def unpack(file, dest, name, expected, part):
    check(file.name == name+'.zip' and re.fullmatch('[0-9a-f]{64}', expected)
          and measure(file) == expected, 'wrong artifact or SHA')
    paths = set()
    total = 0
    with ZipFile(file, 'r') as z:
        check(0 < len(z.infolist()) <= pilot.GROUP_FILES, 'ZIP count')
        for item in z.infolist():
            pieces = path_parts(item.filename)
            check(item.filename == item.orig_filename and item.filename not in paths and
                  stat.S_ISREG(item.external_attr >> 16) and item.compress_type == ZIP_STORED
                  and not item.flag_bits & 1 and item.compress_size == item.file_size, 'ZIP member')
            paths.add(item.filename)
            total += item.file_size
            check(total <= pilot.GROUP_BYTES, 'unpacked group limit')
            f = dest/(name+'-'+pieces[0])
            f = f.joinpath(*pieces[1:])
            check(f.resolve().is_relative_to(dest.resolve()), 'output path')
            f.parent.mkdir(parents=True, exist_ok=True)
            with f.open('xb') as out:
                out.write(z.read(item))
    pilot.verify_receipt(part, dest/(name+'-ledger'), dest/(name+'-report'))
    return total


def verdict(folder, sha, run, results, hashes):
    check(results == ['success'] * 5, 'one or more required jobs missing, failed or cancelled')
    check(len(hashes) == len(set(hashes)) == 2, 'missing or duplicated hashes')
    names = [identity(sha, run, part) for part in PARTS]
    check(folder.is_dir() and not folder.is_symlink()
          and sorted(f.name for f in folder.iterdir()) == sorted(n+'.zip' for n in names),
          'artifact set')
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp)
        total = zbytes = 0
        for part, name, checksum in zip(PARTS, names, hashes, strict=True):
            f = folder/(name+'.zip')
            total += unpack(f, dest, name, checksum, part)
            zbytes += f.stat().st_size
        check(total <= pilot.MAX_PAYLOAD and zbytes <= len(PARTS)*LIMIT, 'combined size')
        result = pilot.aggregate(dest, sha, run, 'success')
        check(result['payload_bytes'] == total, 'aggregate size drift')
        result.update(zip_bytes=zbytes, zip_sha256=hashes)
        return result


def diagnostic(tmp, sha, run, part):
    """Keep available evidence on a test failure. Never generate a success receipt or job digest."""
    source, output = tmp/'proof', tmp/'handoff'
    ledger, report = source/'ledger', source/'report'
    check(source.is_dir() and not source.is_symlink() and
          {p.name for p in source.iterdir()} == {'ledger','report'}, 'missing diagnostic report')
    check(all(f.name in ('main.jsonl','fixed.jsonl') for f in ledger.iterdir())
          and (report/'html/index.html').is_file(), 'no completed HTML or already sealed')
    pilot.budget(ledger,report)
    output.mkdir()
    target = output/(identity(sha,run,part)+'.zip')
    hashes = {}
    with ZipFile(target,'x',compression=ZIP_STORED,allowZip64=False) as z:
        for f in sorted(pilot.inventory(source)):
            rel = f.relative_to(source).as_posix()
            path_parts(rel)
            data = f.read_bytes()
            hashes[rel] = pilot.digest(data)
            z.writestr(rel,data)
        z.writestr('ledger/FAILED.json',json.dumps(dict(accepted=False, hashes=hashes)))
    checksum = measure(target)
    with ZipFile(target) as z:
        check(z.testzip() is None and len(z.infolist()) == len(hashes)+1 and
              all(pilot.digest(z.read(k)) == v for k,v in hashes.items()), 'diagnostic drift')
    print('diagnostic_only', checksum, flush=True)


def delivered(tmp, sha, run):
    # Download separately. A third artifact cannot overwrite an expected path.
    source, received = tmp/'drops', tmp/'received'
    expected = sorted(identity(sha, run, g) for g in PARTS)
    check(source.is_dir() and not source.is_symlink() and
          sorted(f.name for f in source.iterdir()) == expected, 'delivery set')
    received.mkdir()
    for name in expected:
        item = source/name
        target = item/(name+'.zip')
        check(item.is_dir() and not item.is_symlink() and list(item.iterdir()) == [target], 'delivery contents')
        measure(target)
        target.rename(received/target.name)
    return received


if __name__ == '__main__':
    mode = sys.argv[1]
    params = os.environ
    sha, run = params['PILOT_SHA'], params['PILOT_RUN']
    if mode == 'diagnose':
        diagnostic(Path(params['RUNNER_TEMP']), sha, run, int(params['PILOT_GROUP']))
    elif mode == 'seal':
        tmp = Path(params['RUNNER_TEMP'])
        checksum = seal(tmp/'proof', tmp/'handoff', sha, run, int(params['PILOT_GROUP']))
        with Path(params['GITHUB_OUTPUT']).open('a', encoding='utf-8') as out:
            print('sha256='+checksum, file=out)
    else:
        check(mode == 'verdict', 'bad mode')
        statuses = params['JOB_RESULTS'].split(',')
        checksums = [params['SHA_ONE'], params['SHA_TWO']]
        folder = delivered(Path(params['RUNNER_TEMP']), sha, run)
        data = verdict(folder, sha, run, statuses, checksums)
        print(json.dumps(data, sort_keys=True))
