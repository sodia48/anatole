"""Partition current Playwright discovery and verify two complete reports."""
from collections import Counter, defaultdict
from hashlib import sha256
from contextlib import contextmanager
from pathlib import Path
import shutil
import time
import json
import os
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
LANES = ('main', 'fixed')
REPORTER = './ci/e2e-coverage/ledger.cjs'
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


def inputs():
    return Path(os.environ['RUNNER_TEMP']) / 'inventory'


def derive(main, fixed, policy, head, base):
    check(all(re.fullmatch('[a-f0-9]{40}', x) for x in (head, base)), 'revision binding')
    ids = {}
    counts = Counter()
    for rows, is_fixed in ((main, False), (fixed, True)):
        check(rows and {x['project'] for x in rows} == PROJECTS, 'project coverage')
        for x in rows:
            k, f = x['id'], x['file']
            check(k and k not in ids and x['project'] in PROJECTS, 'duplicate or invalid identity')
            check(f == 'fixed-income.check.ts' if is_fixed else
                  f == Path(f).name and f != 'fixed-income.check.ts' and not f.startswith('-')
                  and not any(ord(c)<32 for c in f), 'test filename')
            ids[k] = [f, x['project']]
            if not is_fixed:
                counts[f] += 1

    check(len(fixed) == 9 and sorted(x['id'] for x in fixed) == policy['fixed'], 'fixed-income set')
    check(set(policy['skips']).issubset(ids) and not set(policy['fixed']).intersection(policy['skips']),
          'obsolete skip or fixed income skip')
    check(set(policy['unannotated']) == {k for k,v in policy['skips'].items() if v == [None]}
          and all(policy['unannotated'].values()), 'missing skip reason')
    focus = set(policy['focus'])
    network = set(policy['network'])
    check(network <= focus <= ids.keys() and not focus.intersection(policy['skips'])
          and all(ids[k][0] == 'economic-lab.spec.ts' for k in focus)
          and Counter(ids[k][1] for k in focus) == {pr:4 for pr in PROJECTS}
          and Counter(ids[k][1] for k in network) == {pr:1 for pr in PROJECTS}, 'missing economic cases')

    # Files are indivisible. Weights guide scheduling only. New files get an estimate.
    costs = {f: policy['weights'].get(f, 4000*n) for f,n in counts.items()}
    groups, work = [[], []], [0, 0]
    for f in sorted(costs, key=lambda f: (-costs[f], f)):
        i = 0 if work[0] < work[1] else 1
        groups[i].append(f)
        work[i] += costs[f]
    check(all(groups) and set(groups[0]).isdisjoint(groups[1]) and
          set(groups[0]+groups[1]) == set(counts), 'partition')
    data = dict(policy, groups=[sorted(g) for g in groups], ids=ids, fixedGroup=1, head=head, base=base)
    token = digest(json.dumps([data,main,fixed], sort_keys=True, separators=(',',':')).encode())
    return data, token


def plan():
    return derive(*(read((inputs()/f'{lane}.list').read_bytes()) for lane in ('all', 'fixed')),
                  read((HERE/'policy.json').read_bytes()), os.environ['PILOT_HEAD'], os.environ['PILOT_BASE'])


def filters(p, group):
    return [r'[/\\]' + re.escape(f) + '$' for f in p['groups'][group-1]]


def verify_selection(rows, p, group):
    found = {x['id']: [x['file'], x['project']] for x in rows}
    check(len(rows) == len(found) and found == selection(p, group, 'main'), 'Playwright list drift')


def selection(p, group, lane):
    check(group in (1, 2) and lane in LANES, 'unknown group')
    if lane == 'fixed':
        check(group == p['fixedGroup'], 'misplaced fixed income')
        return {k: p['ids'][k] for k in p['fixed']}
    return {k: v for k, v in p['ids'].items() if v[0] in p['groups'][group-1]}


def invoke(group, lane, listing, output):
    dest = output / (lane + ('.list' if listing else '.jsonl'))
    env = {k:v for k,v in os.environ.items() if k not in ('PILOT_LIST', 'PILOT_LOG')}
    check(env.get('CI') == 'true' and not (env.keys() & {'PLAYWRIGHT_BASE_URL', 'PLAYWRIGHT_API_URL'}),
          'unexpected endpoint configuration')
    if lane == 'fixed':
        args = ['pnpm','exec','playwright','test','--config','tests/e2e/fixed-income.config.ts','--workers=2']
    else:
        args = ['pnpm','test:e2e']
        env['MARKET_DATA_PROVIDER'] = 'demo'
        if lane == 'main':
            args += filters(plan()[0], group)
    if listing:
        args.extend(['--list', '--reporter='+REPORTER])
        env['PILOT_LIST'] = str(dest)
    else:
        check(sys.platform == 'linux' and env.get('GITHUB_ACTIONS') == 'true' and lane in LANES, 'runner only')
        args += ['--reporter=' + ('list,' if lane == 'fixed' else 'github,html,') + REPORTER]
        env.update(PILOT_LOG=str(dest), PILOT_LANE=lane, PILOT_GROUP=str(group), PILOT_HASH=plan()[1],
                   PLAYWRIGHT_HTML_OPEN='never', PLAYWRIGHT_HTML_OUTPUT_DIR=str(output.parent/'report/html'))
    subprocess.run(args, check=True, env=env, cwd=ROOT)
    if listing:
        tests = read(dest.read_bytes())
        if lane == 'main':
            verify_selection(tests, plan()[0], group)
        print('listed', group, lane, len(tests), flush=True)


def discover():
    # Every job inventories this checkout independently. --list starts no browsers or web servers.
    folder = inputs()
    folder.mkdir()
    for lane in ('all','fixed'):
        invoke(None, lane, True, folder)
    p, fingerprint = plan()
    print('inventory', fingerprint, 'critical', len(p['ids'])-len(p['fixed']), 'fixed', len(p['fixed']),
          'skips expected', len(p['skips']), 'groups', [len(selection(p,i,'main')) for i in (1,2)], flush=True)


# Combined payload limit, including every ledger and receipt. Two disjoint
# allocations avoid a shared counter or a network call before uploading.
MAX_PAYLOAD = 2 * 128 * 1024 * 1024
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


def run(group, output):
    check(group in (1,2), 'invalid group')
    output.mkdir(parents=True)
    report = output.parent/'report'
    with phase('list-partition'):
        invoke(group, 'main', True, inputs())
    with phase('tls-build-and-main'):
        invoke(group, 'main', False, output)
    if group == 1:
        try:
            with phase('fixed-income'):
                invoke(group, 'fixed', False, output)
        finally:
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
        if k in p['focus']:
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



def html_summary(details):
    # Playwright 1.62 sorts the summary only, stably placing unexpected and flaky cases first.
    order = {'unexpected': 0, 'flaky': 1, 'expected': 2, 'skipped': 2}
    summary = []
    for case in sorted(details, key=lambda t: order[t['outcome']]):
        attempts = []
        for r in case['results']:
            files = [{k: a[k] for k in ('name', 'contentType', 'path') if k in a} for a in r['attachments']]
            attempts.append(dict(startTime=r['startTime'], workerIndex=r['workerIndex'], attachments=files))
        summary.append(dict(case, results=attempts))
    return summary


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
        meta = read(archive.read('report.json'))
        check(not meta.get('errors'), 'report errors')
        for file in meta['files']:
            details = read(archive.read(file['fileId']+'.json'))['tests']
            check(html_summary(details) == file['tests'], 'summary drift')
            for case in details:
                k = case['testId']
                check(k in results and k not in seen and p['ids'][k] == [file['fileName'],case['projectName']],
                      'HTML identity')
                seen.add(k)
                outcome = 'skipped' if k in p['skips'] else 'flaky' if len(results[k]) > 1 else 'expected'
                check(case['outcome'] == outcome, 'HTML outcome drift')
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


def valid_run(run):
    # Accept a later complete attempt, never a mixture of attempts.
    return re.fullmatch('[1-9][0-9]*-[1-9][0-9]*', run) is not None


def aggregate(folder, sha, run, status):
    check(status == 'success' and re.fullmatch('[0-9a-f]{40}', sha) and valid_run(run),
          'failed, cancelled, missing or invalid attempt')
    p, fingerprint = plan()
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
    focus = {k: v[0]['project'] for k, v in seen.items() if k in p['focus']}
    check(Counter(focus.values()) == {pr:4 for pr in PROJECTS}, 'missing focus')
    return {'plan':fingerprint, 'head':p['head'], 'base':p['base'], 'payload_bytes':total, 'sha':sha, 'run':run, 'critical':len(p['ids'])-len(p['fixed']), 'fixed':len(p['fixed']), 'skips':len(p['skips']), 'direct_focus':focus,
            'settings':{k:seen[k][0]['network'] for k in p['network']},
            'retry_ids':sorted(k for k,v in seen.items() if len(v)>1)}


if __name__ == '__main__':
    check(sys.argv[1:] in (['list'], ['run']), 'unknown command')
    with phase('discovery'):
        discover()
    if sys.argv[1] == 'run':
        run(int(os.environ['PILOT_GROUP']), Path(os.environ['RUNNER_TEMP'])/'proof/ledger')
