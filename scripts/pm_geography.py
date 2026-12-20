import json,sys
from pathlib import Path
d={}
for f in json.load(open(sys.argv[1],encoding='utf8'))['features']:
 p=f['properties']
 if 'America' not in p['CONTINENT'] or p['ISO_A2'] in ('GL','FK'):continue
 g=f['geometry']
 polys=g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
 parts=[]
 for poly in polys:
  coords=[(round((lon+170)*3),round((85-lat)*3)) for lon,lat in poly[0] if lon<0]
  coords=[a for i,a in enumerate(coords) if not i or a!=coords[i-1]]
  if len(coords)>3: parts.append('M'+' '.join(f'{x},{y}' for x,y in coords)+'Z')
 if parts:d[p['ISO_A2']]=''.join(parts)
Path('apps/api/app/data/pm_americas.json').write_text(json.dumps(d,sort_keys=True,indent=2)+'\n',encoding='utf8',newline='\n')
