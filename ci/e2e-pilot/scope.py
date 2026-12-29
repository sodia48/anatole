"""Preflight all six jobs against the exact single-parent candidate."""
import json
import os
import re
import subprocess

PARENT = 'ddff786fa07c22aecec04f09d24c7462b14ccbbf'
BRANCH = 'ci/authorized-e2e-263-once'
VERCEL = ['vercel.json', 'apps/web/vercel.json']
ALLOWED = set(VERCEL + ['.github/workflows/parallel-pilot.yml'] +
              ['ci/e2e-pilot/'+n for n in ['pilot.py','run.sh','scope.py','manifest.json','ledger.cjs',
                                            'test_pilot.py','test-ledger.cjs','envelope.py','test_envelope.py']])


def check(value):
    if not value:
        raise ValueError('candidate parent, delta or event mismatch')


def compare(sha, run, ref, parents, changed, read):
    check(re.fullmatch('[0-9a-f]{40}', sha) and re.fullmatch('[1-9][0-9]*-1',run))
    check(ref == 'refs/heads/'+BRANCH and parents == [sha, PARENT])
    check(len(changed) == len(ALLOWED) and set(changed) == ALLOWED)
    for f in VERCEL:
        old = json.loads(read(PARENT, f))
        flags = old['git']['deploymentEnabled']
        check(BRANCH not in flags)
        flags[BRANCH] = False
        actual = json.loads(read(sha, f))
        check(old == actual and actual['git']['deploymentEnabled'][BRANCH] is False)


def git(*args):
    return subprocess.check_output(['git', '--no-lazy-fetch', '--no-optional-locks', *args])


if __name__ == '__main__':
    compare(os.environ['PILOT_SHA'], os.environ['PILOT_RUN'], os.environ['GITHUB_REF'],
            git('rev-list','--parents','-1','HEAD').decode().split(),
            git('diff','--no-renames','--name-only',PARENT,'HEAD','--').decode().splitlines(),
            lambda rev, f: git('show',rev+':'+f))
    print('verified isolated parent',PARENT)
