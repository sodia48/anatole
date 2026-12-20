"""Review two downloaded RNCan OGL workbooks before replacing the versioned snapshot.
Usage: python scripts/pm_projects.py file-fr.xlsx file-en.xlsx (offline, openpyxl)
"""
import json
import sys
from pathlib import Path

import openpyxl


def read(path):
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        rows = book.active.values
        header = next(rows)
        if header[4] != 'P/T' or '2025' not in header[19] or 'CAD' not in header[22]:
            raise ValueError('Review new inventory schema')
        data = {}
        for r in rows:
            k = str(r[0])
            if not k.isdigit() or k in data or not r[1]:
                raise ValueError(f'Invalid inventory ID {k}')
            data[k] = r
        return data
    finally:
        book.close()


def build(fr, en):
    if fr.keys() != en.keys() or len(en) < 400:
        raise ValueError('Incomplete inventory')
    for k, r in sorted(en.items()):
        f = fr[k]
        region = r[4].upper()
        if r[22] != f[22] or not isinstance(r[22], (int,float)) or r[22] < 0:
            raise ValueError('Review project cost ' + k)
        yield [k, {'YK':'YT', 'MULTI':'Multi'}.get(region,region), r[2], r[22],
               [f[1],f[19],f[24],f[5]], [r[1],r[19],r[24],r[5]]]


if __name__ == '__main__':
    target = Path(__file__).resolve().parents[1] / 'apps/api/app/data/pm_projects.json'
    items = list(build(read(sys.argv[1]), read(sys.argv[2])))
    temp = target.with_suffix('.part')
    temp.write_text('[\n'+',\n'.join(json.dumps(x,ensure_ascii=False,allow_nan=False) for x in items)+'\n]\n',
                    encoding='utf8',newline='\n')
    temp.replace(target)
    print(len(items))
