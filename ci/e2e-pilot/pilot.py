"""Read-only inventory and fail-closed result gate for the non-required pilot."""
from collections import Counter, defaultdict
from hashlib import sha256
from contextlib import contextmanager
from pathlib import Path
import shutil
import tempfile
import time
import json
import os
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PLAN = HERE / 'manifest.json'
LANES = ('main', 'fixed')
REPORTER = './ci/e2e-pilot/ledger.cjs'
PROJECTS = {'desktop-chromium', 'mobile-pixel-7', 'mobile-iphone-14'}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def unique(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs), 'duplicate key')
    return result


def read(data):
    return json.loads(data, object_pairs_hook=unique, parse_constant=lambda x: check(False, 'nonfinite'))


def digest(data):
    return sha256(data).hexdigest()


def plan():
    # Keep the commit-specific inputs frozen independently of the reports.
    data = PLAN.read_bytes().replace(b'\r\n', b'\n')
    check(digest(data) == '4a08876fe165d0c144187596f5a778449ed3ed34126eb3178213973976f785c2', 'manifest hash')
    p = read(data)
    check(p['base'] == 'ddff786fa07c22aecec04f09d24c7462b14ccbbf', 'base')
    check(len(p['groups']) == 2 and p['fixedGroup'] == 1, 'partition')
    files = [f for group in p['groups'] for f in group]
    check(len(files) == len(set(files)) == 92 and set(files) == set(p['weights']), 'file union')
    check(set(p['profiles']) == PROJECTS and len(p['ids']) == 1581, 'inventory')
    check(len(p['skips']) == 89 and len(p['network']) == 3, 'specialty')
    check(len(set(p['fixed'])) == len(p['fixed']) == 9, 'fixed count')
    check(all(re.fullmatch(r'[\w-]+\.spec\.ts', f) for f in files), 'filename')
    check(all(pr in PROJECTS and (f == 'fixed-income.check.ts' if k in p['fixed'] else f in files)
              for k, (f, pr) in p['ids'].items()), 'unexpected file or project')
    return p, digest(data)


def selection(p, group, lane):
    check(group in (1, 2) and lane in LANES, 'unknown group')
    if lane == 'fixed':
        check(group == p['fixedGroup'], 'misplaced fixed income')
        return {k: p['ids'][k] for k in p['fixed']}
    return {k: v for k, v in p['ids'].items() if v[0] in p['groups'][group-1]}


def invoke(group, lane, listing, output):
    p, fingerprint = plan()
    want = ({k:v for k,v in p['ids'].items() if k not in p['fixed']} if lane=='all' else selection(p, group, lane))
    dest = output / (lane + ('.list' if listing else '.jsonl'))
    env = {k: v for k, v in os.environ.items() if k not in ('PILOT_LIST', 'PILOT_LOG')}
    check(env.get('CI') == 'true' and not (env.keys() & {'PLAYWRIGHT_BASE_URL', 'PLAYWRIGHT_API_URL'}),
          'unexpected endpoint configuration')
    args = ['pnpm.cmd' if os.name == 'nt' else 'pnpm', 'exec', 'playwright', 'test']
    if lane == 'fixed':
        args += ['--config', 'tests/e2e/fixed-income.config.ts', '--workers=2']
    elif lane == 'main':
        args += [r'[/\\]' + re.escape(f) + '$' for f in p['groups'][group-1]]
    if listing:
        args.extend(['--list', '--reporter='+REPORTER])
        env['PILOT_LIST'] = str(dest)
    else:
        check(os.environ.get('PILOT_OFFLINE') == 'yes' and sys.platform == 'linux', 'runner only')
        check(set(os.listdir('/sys/class/net')) == {'lo'}, 'non-loopback network')
        args += ['--reporter=' + ('list,' if lane == 'fixed' else 'github,html,') + REPORTER]
        env.update(PILOT_LOG=str(dest), PILOT_LANE=lane, PILOT_GROUP=str(group), PILOT_HASH=fingerprint,
                   PLAYWRIGHT_HTML_OPEN='never', PLAYWRIGHT_HTML_OUTPUT_DIR='/proof/report/html')
    subprocess.run(args, check=True, env=env, cwd=ROOT)
    if listing:
        tests = read(dest.read_bytes())
        got = {x['id']: [x['file'], x['project']] for x in tests}
        check(len(tests) == len(got) and got == want, 'Playwright list drift')
        print('listed', group, lane, len(tests), flush=True)



# Combined payload limit, including every ledger and receipt. Two disjoint
# allocations avoid a shared counter or a network call before uploading.
MAX_PAYLOAD = 200_000_000
GROUP_BYTES = MAX_PAYLOAD // 2
GROUP_FILES = 2048


@contextmanager
def phase(name):
    start = time.monotonic_ns()
    outcome = 'failed'
    try:
        yield
        outcome = 'ok'
    finally:
        print('pilot_phase', name, outcome, 'ms', (time.monotonic_ns() - start) // 1_000_000, flush=True)


def inventory(directory):
    """Regular files only. Do not follow symlinks, skip unreadable paths or accept hard links."""
    check(directory.is_dir() and not directory.is_symlink(), 'invalid artifact directory')
    pending = [directory]
    while pending:
        for f in pending.pop().iterdir():
            check(not f.is_symlink() and not getattr(f, 'is_junction', lambda: False)(), 'linked artifact')
            if f.is_dir():
                pending.append(f)
                continue
            check(f.is_file() and f.stat().st_nlink == 1, 'nonregular artifact')
            yield f


def budget(ledger, report, extra=None):
    size = count = 0
    for folder in (ledger, report, extra):
        if folder is None:
            continue
        for f in inventory(folder):
            size += f.stat().st_size
            count += 1
            check(size <= GROUP_BYTES and count <= GROUP_FILES, 'group payload limit')
    return size


def copy_fixed(source, ledger, report):
    dest = report/'fixed-income'
    check(not dest.exists() and not dest.is_symlink(), 'fixed collision')
    if source.exists() or source.is_symlink():
        budget(ledger, report, source)
        shutil.copytree(source, dest, symlinks=True)


def receipt(group, ledger, report):
    check(group in (1, 2), 'unknown group')
    budget(ledger, report)
    lanes = LANES if group == 1 else LANES[:1]
    names = {lane+'.jsonl' for lane in lanes}
    check({f.name for f in ledger.iterdir()} - {'report.json'} == names, 'wrong ledger set')
    check(group == 1 or not (report/'fixed-income').exists(), 'wrong fixed group')
    if group == 1:
        last = report/'fixed-income/.last-run.json'
        check(last.is_file() and 0 < last.stat().st_size <= 65536
              and read(last.read_bytes()) == {'status':'passed', 'failedTests':[]},
              'fixed-income completion marker')
    hashes = {}
    for name in sorted(names):
        f = ledger/name
        check(f.is_file() and 0 < f.stat().st_size < 4_000_000, 'invalid ledger')
        hashes[name] = digest(f.read_bytes())
    return {'group':group, 'ledger':hashes, 'report':report_hashes(report)}


def finalize(group, ledger, report):
    record = receipt(group, ledger, report)
    data = json.dumps(record, sort_keys=True).encode()
    check(budget(ledger, report) + len(data) <= GROUP_BYTES, 'receipt exceeds payload limit')
    with (ledger/'report.json').open('xb') as stream:
        stream.write(data)
    budget(ledger, report)


def verify_receipt(group, ledger, report):
    expected = receipt(group, ledger, report)
    f = ledger/'report.json'
    check(f.is_file() and read(f.read_bytes()) == expected, 'artifact digest')


def promote(group, stage, destination, failed_fixed=None):
    # The container has exited. Only the sibling directory named 'proof'
    # is visible to Actions; the staging directory cannot be uploaded.
    check(stage.parent == destination.parent and stage != destination and not stage.is_symlink()
          and not destination.exists() and not destination.is_symlink(), 'ambiguous destination')
    check({f.name for f in stage.iterdir()} == {'ledger','report'}, 'unexpected staging files')
    ledger, report = stage/'ledger', stage/'report'
    if failed_fixed is None:
        verify_receipt(group, ledger, report)
    else:
        check(not (ledger/'report.json').exists(), 'cannot rescue signed results')
        if group == 1 and not (report/'fixed-income').exists():
            copy_fixed(failed_fixed, ledger, report)
        check({f.name for f in ledger.iterdir()} <= {'main.jsonl','fixed.jsonl'}, 'unexpected rescue files')
    size = budget(ledger, report)
    stage.rename(destination)
    print('pilot_payload', group, 'diagnostic' if failed_fixed is not None else 'sealed',
          size, 'limit', GROUP_BYTES, flush=True)
    return size


def run(group, listing, output):
    output.mkdir(exist_ok=True, parents=True)
    lanes = LANES if group == 1 else LANES[:1]
    with tempfile.TemporaryDirectory() as scratch:
        dest = output if listing else Path(scratch)
        for lane in ('all', *lanes):
            with phase('list-'+lane):
                invoke(group, lane, True, dest)
    if not listing:
        report = output.parent/'report'
        for lane in lanes:
            with phase('tls-build-and-main' if lane == 'main' else 'fixed-income'):
                invoke(group, lane, False, output)
            if lane == 'fixed':
                with phase('copy-fixed'):
                    copy_fixed(ROOT/'test-results/fixed-income', output, report)
        with phase('receipt'):
            finalize(group, output, report)


def validate(rows, group, lane, sha, run):
    p, fingerprint = plan()
    want = selection(p, group, lane)
    check(len(rows) >= 2 and rows[0] == dict(event='start', sha=sha, run=run, plan=fingerprint,
          group=group, lane=lane, count=len(want), ids=digest('\n'.join(sorted(want)).encode()),
          workers=3 if lane == 'main' else 2), 'header/sha/runner mismatch')
    check(rows[-1] == dict(event='finish', status='passed', count=len(rows)-2), 'incomplete or failed')
    attempts = defaultdict(list)
    for row in rows[1:-1]:
        k = row['id']
        check(k in want and row['event'] == 'test' and row['project'] == want[k][1], 'unexpected test')
        check(type(row['retry']) is int and row['retry'] == len(attempts[k]) <= (2 if lane == 'main' else 0),
              'duplicate or invalid attempt')
        check(type(row['ms']) is int and row['ms'] >= 0, 'bad time')
        attempts[k].append(row)
    check(set(attempts) == set(want), 'missing case')
    for k, seq in attempts.items():
        end = seq[-1]
        if k in p['skips']:
            check(len(seq) == 1 and end['status'] == 'skipped' and end['expected'] == 'skipped'
                  and end['annotations'] == p['skips'][k], 'skip drift')
        else:
            check(end['status'] == end['expected'] == 'passed' and not end['annotations'], 'result drift')
            check(all(x['status'] in ('timedOut', 'failed') and x['expected'] == 'passed' for x in seq[:-1]),
                  'invalid retry')
        if want[k][0] == 'economic-lab.spec.ts':
            check(len(seq) == 1 and end['status'] == 'passed', 'target not direct')
        if k in p['network']:
            net = end['network']
            check(net and set(net) == {'before','after','ok','sha'} and net['before'] == 0
                  and all(type(net[n]) is int for n in ('before','after','ok'))
                  and 0 < net['ok'] == net['after'] and re.fullmatch('[0-9a-f]{64}', net['sha']),
                  'settings proof missing or inconsistent')
        else:
            check(end['network'] is None, 'misplaced settings proof')
    return attempts



def verify_html(directory, results, group):
    """Verify Playwright's report as a second source, including the original three attachments."""
    import base64
    import io
    from zipfile import ZipFile
    index = directory / 'html' / 'index.html'
    check(index.is_file(), 'missing HTML')
    blobs = [index, index.with_name('report.js'), index.parent/'data/report.js']
    match = next((m for f in blobs if f.is_file() and
                  (m := re.search(rb'data:application/zip;base64,([a-zA-Z0-9+/=]+)',f.read_bytes()))), None)
    check(match, 'HTML data')
    p, _ = plan()
    seen = set()
    with ZipFile(io.BytesIO(base64.b64decode(match[1],validate=True))) as archive:
        check(len(archive.namelist()) == len(set(archive.namelist()))
              and sum(x.file_size for x in archive.infolist()) <= 300_000_000 and archive.testzip() is None,
              'corrupt report')
        for file in read(archive.read('report.json'))['files']:
            details = read(archive.read(file['fileId']+'.json'))['tests']
            check([t['testId'] for t in details] == [t['testId'] for t in file['tests']], 'summary drift')
            for case in details:
                k = case['testId']
                check(k in results and k not in seen and p['ids'][k] == [file['fileName'],case['projectName']],
                      'HTML identity')
                seen.add(k)
                actual = case['results']
                check([(r['retry'],r['status']) for r in actual] ==
                      [(r['retry'],r['status']) for r in results[k]], 'HTML result drift')
                if k in p['network']:
                    attachments = [a for a in actual[0]['attachments'] if a['name']=='settings-network']
                    check(len(attachments)==1 and attachments[0]['contentType']=='application/json','settings artifact')
                    raw = attachments[0]['body'].encode('utf8')
                    summary = results[k][0]['network']
                    check(len(raw) <= 65536 and digest(raw)==summary['sha'], 'settings digest')
                    visits = read(raw)
                    check(isinstance(visits,list) and len(visits)==summary['after'], 'settings count')
                    for x in visits:
                        check(x['phase']=='activation' and x['origin']=='https://localhost:3000'
                              and x['path']=='/parametres' and x['failed'] is False and
                              type(x['status']) is int and 200 <= x['status'] < 300, 'settings activation')
    check(seen == set(selection(p,group,'main')), 'incomplete HTML')


def report_hashes(folder):
    check((folder/'html/index.html').is_file(), 'no HTML report')
    records = {}
    for f in inventory(folder):
        check(0 < f.stat().st_size < 200_000_000, 'artifact size')
        records[f.relative_to(folder).as_posix()] = digest(f.read_bytes())
    return records


def aggregate(folder, sha, run, status):
    check(status == 'success' and re.fullmatch('[0-9a-f]{40}', sha) and re.fullmatch('[0-9]+-1', run),
          'failed, cancelled, missing or replayed jobs')
    p, _ = plan()
    names = [f'pilot-{sha}-{run}-{g}-ledger' for g in (1, 2)]
    check(sorted(f.name for f in folder.iterdir()) == sorted(names + [n[:-6]+'report' for n in names]), 'artifact set')
    seen = {}
    total = 0
    for group, name in enumerate(names, 1):
        directory = folder / name
        lanes = LANES if group == 1 else LANES[:1]
        check(sorted(x.name for x in directory.iterdir()) == sorted([l + '.jsonl' for l in lanes]+['report.json']), 'ledger set')
        report = folder / (name[:-6]+'report')
        total += budget(directory, report)
        check(total <= MAX_PAYLOAD, 'combined payload limit')
        verify_receipt(group, directory, report)
        for lane in lanes:
            item = directory / (lane+'.jsonl')
            check(item.is_file() and not item.is_symlink() and 0 < item.stat().st_size < 4_000_000, 'ledger size')
            raw = item.read_bytes()
            check(raw.endswith(b'\n'), 'partial journal')
            added = validate([read(x) for x in raw.splitlines()], group, lane, sha, run)
            check(not seen.keys() & added.keys(), 'duplicate partition')
            if lane == 'main':
                verify_html(report,added,group)
            seen.update(added)
    check(seen.keys() == p['ids'].keys(), 'wrong global inventory')
    focus = {k: v[0]['project'] for k, v in seen.items() if p['ids'][k][0] == 'economic-lab.spec.ts'}
    check(Counter(focus.values()) == {pr:4 for pr in PROJECTS}, 'missing focus')
    return {'payload_bytes':total, 'sha':sha, 'run':run, 'critical':1572, 'fixed':9, 'skips':len(p['skips']), 'direct_focus':focus,
            'settings':{k:seen[k][0]['network'] for k in p['network']},
            'retry_ids':sorted(k for k,v in seen.items() if len(v)>1)}


if __name__ == '__main__':
    mode = sys.argv[1]
    if mode == 'aggregate':
        with phase('aggregate'):
            print(json.dumps(aggregate(Path(sys.argv[2]), os.environ['PILOT_SHA'], os.environ['PILOT_RUN'],
                                       os.environ['GROUP_STATUS']), sort_keys=True))
    elif mode in ('promote', 'rescue'):
        with phase(mode):
            promote(int(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]),
                    Path(sys.argv[5]) if mode == 'rescue' else None)
    else:
        check(mode in ('list', 'run'), 'bad command')
        run(int(sys.argv[2]), mode == 'list', Path(sys.argv[3]).resolve())
