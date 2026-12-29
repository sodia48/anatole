"""Offline protocol tests. No browser, network or provider calls."""
from pathlib import Path
import copy
import json
import tempfile
import unittest
from unittest.mock import patch
import pilot as p

SHA, RUN = 'f'*40, '20261229-1'
PLAN, HASH = p.plan()


def fixture(group, lane):
    ids = p.selection(PLAN, group, lane)
    rows = [dict(event='start', group=group, lane=lane, sha=SHA, run=RUN, plan=HASH,
                 count=len(ids), ids=p.digest('\n'.join(sorted(ids)).encode()), workers=3 if lane=='main' else 2)]
    for k, (_, project) in ids.items():
        status = 'skipped' if k in PLAN['skips'] else 'passed'
        rows.append(dict(event='test', id=k, project=project, status=status, expected=status, retry=0,
                         annotations=PLAN['skips'].get(k, []), ms=1, network=(
                             dict(before=0, after=1, ok=1, sha='e'*64) if k in PLAN['network'] else None)))
    rows.append(dict(event='finish', status='passed', count=len(ids)))
    return rows


def dump(dest, rows):
    dest.write_text(''.join(json.dumps(x)+'\n' for x in rows), encoding='utf8')



def fake_report(directory, group, data, *, corrupt=False):
    from zipfile import ZipFile
    import io,base64
    html=directory/'html'
    html.mkdir(exist_ok=True,parents=True)
    files = {}
    for row in data[1:-1]:
        k = row['id']
        name,project = PLAN['ids'][k]
        a = []
        if row['network']:
            body = json.dumps([dict(phase='activation',origin='https://localhost:3000',
                                   path='/parametres',status=200,failed=False)])
            row['network']['sha'] = p.digest(body.encode())
            a.append(dict(name='settings-network',contentType='application/json',body='[]' if corrupt else body))
        files.setdefault(name,[]).append(dict(testId=k, projectName=project,results=[dict(
            retry=row['retry'],status=row['status'],attachments=a)]))
    buf=io.BytesIO()
    with ZipFile(buf,'w') as z:
        meta=[]
        for i,(name,tests) in enumerate(files.items()):
            z.writestr(str(i)+'.json',json.dumps(dict(tests=tests)))
            meta.append(dict(fileId=str(i),fileName=name,tests=[dict(testId=t['testId']) for t in tests]))
        z.writestr('report.json',json.dumps(dict(files=meta)))
    (html/'index.html').write_bytes(b'data:application/zip;base64,'+base64.b64encode(buf.getvalue()))
    return json.dumps(p.report_hashes(directory))


class Protocol(unittest.TestCase):
    def test_sets(self):
        groups = [set(p.selection(PLAN,i,'main')) for i in range(1,3)]
        self.assertEqual([len(s) for s in groups], [711,861])
        union = set.union(*groups)
        self.assertEqual(len(union),1572)
        self.assertEqual(union | set(PLAN['fixed']),set(PLAN['ids']))
        self.assertEqual(len(PLAN['skips']),89)
        for i in [2,3]:
            with self.assertRaises(ValueError):p.selection(PLAN,i,'fixed')

    def test_complete(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for i in range(1,3):
                folder = root / f'pilot-{SHA}-{RUN}-{i}-ledger'
                folder.mkdir()
                report=root/(folder.name[:-6]+'report')
                rows=fixture(i,'main')
                fake_report(report,i,rows)
                dump(folder/'main.jsonl',rows)
                if any(x.get('network') for x in rows):
                    spot=report,folder,i
                if i == 1:
                    fixed = folder/'fixed.jsonl'
                    dump(fixed,fixture(1,'fixed'))
                    (report/'fixed-income').mkdir()
                    (report/'fixed-income/.last-run.json').write_text('{"status":"passed","failedTests":[]}')
                p.finalize(i,folder,report)
            ok = p.aggregate(root,SHA,RUN,'success')
            self.assertEqual((len(ok['direct_focus']),len(ok['settings'])),(12,3))
            for status in ('failure','skipped','cancelled',''):
                with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,status)
            with self.assertRaises(ValueError):p.aggregate(root,SHA,'123-2','success')
            first=root / f'pilot-{SHA}-{RUN}-1-report'
            late=first/'fixed-income/extra-after-receipt.txt'
            late.write_text('added after receipt')
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            late.unlink()
            for f in [first/'fixed-income/.last-run.json',fixed]:
                original_bytes=f.read_bytes()
                f.write_bytes(original_bytes+b' ')
                with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
                f.write_bytes(original_bytes)
            rep,stage,idx=spot
            html=rep/'html/index.html'
            original=html.read_bytes()
            html.write_bytes(b'bad')
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            html.unlink()
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            fake_report(rep,idx,fixture(idx,'main'),corrupt=True)
            (stage/'report.json').write_text(json.dumps(p.receipt(idx,stage,rep)))
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            fake_report(rep,idx,fixture(idx,'main'))
            (stage/'report.json').write_text(json.dumps(p.receipt(idx,stage,rep)))
            p.aggregate(root,SHA,RUN,'success')
            fixed.rename(folder/'fixed.jsonl')
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            (folder/'fixed.jsonl').rename(fixed)
            fixed.unlink()
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            dump(fixed,fixture(1,'fixed'))
            extra=root/'duplicate'
            extra.mkdir()
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')
            extra.rmdir()
            (folder/'report.json').unlink()
            (folder/'main.jsonl').unlink()
            folder.rmdir()
            with self.assertRaises(ValueError):p.aggregate(root,SHA,RUN,'success')


    def test_fixed_outputs_are_sealed_before_upload(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            source = root/'test-results/fixed-income'
            source.mkdir(parents=True)
            (source/'.last-run.json').write_text('{"status":"passed","failedTests":[]}')
            (source/'evidence').mkdir()
            (source/'evidence/part.txt').write_text('synthetic')
            stage = root/'staging'
            stage.mkdir()
            ledger, report = stage/'ledger', stage/'report'
            report.mkdir()
            calls = []
            def fake(group, lane, listing, output):
                calls.append((group,lane,listing))
                if not listing:
                    rows = fixture(group,lane)
                    if lane=='main':
                        fake_report(report,group,rows)
                    dump(output/(lane+'.jsonl'),rows)
            with patch.object(p,'invoke',fake), patch.object(p,'ROOT',root):
                p.run(1,False,ledger)
            self.assertEqual(calls,[(1,'all',True),(1,'main',True),(1,'fixed',True),
                                    (1,'main',False),(1,'fixed',False)])
            saved = (ledger/'report.json').read_bytes()
            h = p.read(saved)
            self.assertEqual(set(h['ledger']),{'main.jsonl','fixed.jsonl'})
            self.assertEqual(set(h['report']),{'html/index.html','fixed-income/.last-run.json',
                                               'fixed-income/evidence/part.txt'})
            p.verify_receipt(1,ledger,report)
            with self.assertRaises(ValueError):
                p.promote(1,stage,root/'proof',source)
            self.assertEqual(saved,(ledger/'report.json').read_bytes())
            for f in (report/'fixed-income/.last-run.json', report/'html/index.html',ledger/'fixed.jsonl',
                      ledger/'main.jsonl'):
                original = f.read_bytes()
                f.write_bytes(original+b'!')
                with self.assertRaises(ValueError):
                    p.promote(1,stage,root/'proof')
                self.assertFalse((root/'proof').exists())
                f.write_bytes(original)
            late = report/'fixed-income/post-receipt.txt'
            late.write_text('unexpected')
            with self.assertRaises(ValueError):
                p.promote(1,stage,root/'proof')
            self.assertFalse((root/'proof').exists())
            late.unlink()
            size = p.promote(1,stage,root/'proof')
            self.assertEqual(size,sum(f.stat().st_size for f in (root/'proof').rglob('*') if f.is_file()))
            self.assertEqual(saved,(root/'proof/ledger/report.json').read_bytes())
            self.assertFalse(stage.exists())

    def test_fixed_marker_required_before_receipt(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            ledger,report = root/'ledger',root/'report'
            ledger.mkdir()
            (report/'html').mkdir(parents=True)
            (report/'html/index.html').write_text('fake')
            (report/'fixed-income').mkdir()
            dump(ledger/'main.jsonl',fixture(1,'main'))
            dump(ledger/'fixed.jsonl',fixture(1,'fixed'))
            marker = report/'fixed-income/.last-run.json'
            for data in (None, {'status':'failed','failedTests':[]},
                         {'status':'passed','failedTests':['fake']}):
                if data is not None:
                    marker.write_text(json.dumps(data))
                with self.assertRaises(ValueError):
                    p.finalize(1,ledger,report)
                self.assertFalse((ledger/'report.json').exists())

    def test_failed_payload_is_limited_and_never_sealed(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            stage=root/'staging'
            ledger,report=stage/'ledger',stage/'report'
            ledger.mkdir(parents=True)
            report.mkdir()
            source=root/'unsealed'
            source.mkdir()
            (source/'trace.bin').write_bytes(b'123456')
            (ledger/'fixed.jsonl').write_bytes(b'123456')
            with patch.object(p,'GROUP_BYTES',11):
                with self.assertRaises(ValueError):
                    p.promote(1,stage,root/'proof',source)
            self.assertFalse((root/'proof').exists())
            self.assertEqual(p.promote(1,stage,root/'proof',source),12)
            self.assertFalse((root/'proof/ledger/report.json').exists())
            with self.assertRaises((ValueError,FileNotFoundError)):
                p.verify_receipt(1,root/'proof/ledger',root/'proof/report')

    def test_budget_combines_html_ledger_fixed_and_receipt(self):
        self.assertEqual(p.GROUP_BYTES*2,p.MAX_PAYLOAD)
        self.assertEqual(p.MAX_PAYLOAD,200_000_000)
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            stage=root/'staging'
            ledger,report=stage/'ledger',stage/'report'
            ledger.mkdir(parents=True)
            (report/'html').mkdir(parents=True)
            (report/'html/index.html').write_bytes(b'0123456789')
            (ledger/'main.jsonl').write_bytes(b'0123456789')
            with patch.object(p,'GROUP_BYTES',19):
                with self.assertRaises(ValueError):p.finalize(2,ledger,report)
            with patch.object(p,'GROUP_BYTES',20):
                with self.assertRaises(ValueError):p.finalize(2,ledger,report)
            self.assertFalse((ledger/'report.json').exists())
            p.finalize(2,ledger,report)
            size=p.budget(ledger,report)
            with patch.object(p,'GROUP_BYTES',size-1):
                with self.assertRaises(ValueError):p.promote(2,stage,root/'proof')
            with patch.object(p,'GROUP_FILES',2):
                with self.assertRaises(ValueError):p.promote(2,stage,root/'proof')
            self.assertFalse((root/'proof').exists())
            with patch.object(p,'GROUP_BYTES',size):
                self.assertEqual(p.promote(2,stage,root/'proof'),size)

    def test_negative(self):
        def reject(rows, group):
            with self.assertRaises(ValueError):p.validate(rows,group,'main',SHA,RUN)
        for i in range(1,3):
            original = fixture(i,'main')
            for key, value in [('sha','0'*40),('plan','9'*64),('run','0-1'),('workers',2),('group',4),('ids','')]:
                reject([{**original[0],key:value}]+original[1:],i)
            reject(original[:-1],i)
            reject(original[:-1]+[{**original[-1],'status':'failed'}],i)
            reject(original[:1]+original[2:-1]+[{**original[-1],'count':len(original)-3}],i)
            reject(original[:2]+original[1:2]+original[3:],i)
            for status in ('skipped','interrupted','timedOut','failed'):
                damaged = copy.deepcopy(original)
                next(x for x in damaged if x.get('status')=='passed')['status']=status
                reject(damaged,i)
            damaged = copy.deepcopy(original)
            next(x for x in damaged if x.get('status')=='skipped')['annotations']=['changed']
            reject(damaged,i)
            for row in original[1:-1]:
                if row['network']:
                    for network in (None,{**row['network'],'before':1},{**row['network'],'ok':0},{**row['network'],'after':2},{**row['network'],'ok':True}):
                        damaged=copy.deepcopy(original)
                        damaged[original.index(row)]['network']=network
                        reject(damaged,i)
                    seq=original[:1]+[{**row,'status':'failed'}]+original[1:-1]+[{**original[-1],'count':len(original)-1}]
                    seq[original.index(row)+1]={**row,'retry':1}
                    reject(seq,i)

    def test_unrelated_retry_is_disclosed(self):
        rows=fixture(2,'main')
        i=next(i for i,r in enumerate(rows) if r.get('status')=='passed' and PLAN['ids'][r['id']][0]!='economic-lab.spec.ts')
        rows.insert(i,{**rows[i],'status':'failed'})
        rows[i+1]['retry']=1
        rows[-1]['count']+=1
        self.assertEqual(len(p.validate(rows,2,'main',SHA,RUN)[rows[i]['id']]),2)

    def test_inconsistent_json(self):
        for payload in ('{"id":1,"id":2}', '{"ms": NaN}', '{"broken":'):
            with self.assertRaises(ValueError):p.read(payload)


if __name__=='__main__':
    unittest.main(verbosity=2)
