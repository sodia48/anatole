"""Exercise the actual pilot report gate locally, using synthetic Playwright records."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
import zipfile
import envelope as e
import pilot
from test_pilot import fixture, fake_report, dump, SHA, RUN

success = ['success'] * 5


def assemble(root, g):
    proof=root/'proof'
    ledger,report=proof/'ledger',proof/'report'
    ledger.mkdir(parents=True)
    rows=fixture(g,'main')
    fake_report(report,g,rows)
    dump(ledger/'main.jsonl',rows)
    if g==1:
        dump(ledger/'fixed.jsonl',fixture(1,'fixed'))
        (report/'fixed-income').mkdir()
        (report/'fixed-income/.last-run.json').write_text('{"status":"passed","failedTests":[]}')
        (report/'fixed-income/fixture.bin').write_bytes(b'fixed')
    pilot.finalize(g,ledger,report)
    return proof


def fixture_pair(root):
    received=root/'received'
    received.mkdir()
    hashes=[]
    for g in [1,2]:
        home=root/str(g)
        stage=assemble(home,g)
        checksum=e.seal(stage,home/'handoff',SHA,RUN,g)
        f=home/'handoff'/(e.identity(SHA,RUN,g)+'.zip')
        assert checksum==hashlib.sha256(f.read_bytes()).hexdigest()
        shutil.copyfile(f,received/f.name)
        hashes.append(checksum)
    return received,hashes


class Envelope(unittest.TestCase):
    def test_roundtrip_and_failures(self):
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            root=Path(tmp)
            received,hashes=fixture_pair(root)
            def gate(status=success,expected=hashes):
                return e.verdict(received,SHA,RUN,status,expected)
            ok=gate()
            self.assertEqual((ok['critical'],ok['fixed'],ok['skips'],len(ok['direct_focus']),len(ok['settings'])),(1572,9,89,12,3))
            self.assertEqual(ok['zip_sha256'],hashes)
            self.assertEqual(ok['zip_bytes'],sum(f.stat().st_size for f in received.iterdir()))
            for idx in range(5):
                for result in ('','failure','cancelled','skipped'):
                    with self.assertRaises(ValueError):gate(success[:idx]+[result]+success[idx+1:])
            for values in ([],hashes[:1],hashes[::-1],hashes[:1]*2,[hashes[0],'0'*64]):
                with self.assertRaises(ValueError):gate(expected=values)
            for sha,run in [('b'*40,RUN),(SHA,'123-2'),(SHA,'123-1')]:
                with self.assertRaises(ValueError):e.verdict(received,sha,run,success,hashes)
            a=received/(e.identity(SHA,RUN,1)+'.zip')
            backup=a.read_bytes()
            rogue=received/'rogue.zip'
            rogue.write_bytes(backup)
            with self.assertRaises(ValueError):gate()
            rogue.unlink()
            a.unlink()
            with self.assertRaises(ValueError):gate()
            a.write_bytes(backup+b'X')
            with self.assertRaises(ValueError):gate()
            with zipfile.ZipFile(a,'w') as z:
                z.writestr('../invalid',b'bad')
            with self.assertRaises(ValueError):gate(expected=[e.measure(a),hashes[1]])
            self.assertFalse((received/'invalid').exists())

    def test_no_unsealed_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            stage=assemble(root,1)
            (stage/'report/fixed-income/late').write_bytes(b'after')
            with self.assertRaises(ValueError):e.seal(stage,root/'handoff',SHA,RUN,1)
            self.assertFalse((root/'handoff').exists())

    def test_paths(self):
        for name in ('../private','report/../escape','ledger//x','report/C:foo','/ledger/x','report/s\\x','report/'+'x'*1024):
            with self.assertRaises(ValueError):e.path_parts(name)

    def test_actual_size_boundary(self):
        # The size gate runs on a closed file before any upload. No large allocation.
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/'edge.zip'
            self.assertEqual(e.LIMIT,134217728)
            with f.open('wb') as fd:fd.truncate(e.LIMIT)
            self.assertEqual(len(e.measure(f)),64)
            with f.open('ab') as fd:fd.write(b'!')
            with self.assertRaises(ValueError):e.measure(f)
            self.assertEqual(f.stat().st_size,e.LIMIT+1)


if __name__=='__main__':
    unittest.main(verbosity=2)
