#!/usr/bin/env python3
"""Complete Zoomable highways from Census TIGER PRISECROADS without changing existing geometry.
Usage: roads_complete.py <data/us dir> [tiger dir]
Adds every primary/secondary Census road not already drawn: scenic and directional mainline
sections, lettered and concurrent routes, branches, named parkways and other secondary roads.
"""
import os,sys,json,glob,re,io,zipfile,math,collections,time
import numpy as np
import shapely,shapefile
from shapely.geometry import shape,LineString,MultiLineString
from shapely.ops import linemerge
from shapely import STRtree,clip_by_rect

FIPS_ST={"01":"AL","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"}
BRANCH=re.compile(r"\b(Bus|Business|Alt|Alternate|Byp|Bypass|By Pass|Spr|Spur|Conn|Cnnctr|Connector|Loop|Trk|Truck|Temp|Lp|Con|Hov|Express Lane|Link|Frontage|Old|Hst|Historic)\b",re.I)
DIR=r"(?:N|S|E|W|NE|NW|SE|SW)"

def parts(g):
 if g is None or g.is_empty:return []
 if g.geom_type=="LineString":return [g]
 if hasattr(g,"geoms"):return [p for q in g.geoms for p in parts(q)]
 return []

def classify(rt,mt,name):
 """Return (class, feature ref, shield key or None, rank, priority)."""
 n=" ".join((name or "").split())
 historical=bool(re.search(r"\b(Old|Hst|Historic)\b",n,re.I))
 branch=bool(BRANCH.search(n))
 if not historical and rt in ("I","U","S"):
  if rt=="I":
   m=re.match(r"^(?:"+DIR+r"\s+)?I-?\s*(\d{1,3})(?!\d)",n,re.I)
   if m:
    num=m.group(1)
    if not branch:return ("i","I-"+num,"I-"+num,1.0,0)
  elif rt=="U":
   m=re.match(r"^(?:"+DIR+r"\s+)?US\s*(?:Hwy|Rte|Highway|Route)\s*(\d{1,3})(?!\d)",n,re.I)
   if m and not branch:
    num=m.group(1)
    return ("u","US "+num,"US-"+num,1.0 if int(num)<100 else 7.0,1)
  else:
   m=re.match(r"^(?:"+DIR+r"\s+)?(?:State|St|SR|Hwy)\s*(?:Hwy|Rte|Route|Highway|Rd|Road)?\s*(?:M\s*)?(\d{1,4})(?!\d)",n,re.I)
   if m and not branch:
    num=m.group(1)
    return ("s","S "+num,"S-"+num,7.0,3)
 named=n or "Unnamed road"
 if mt=="S1100":
  return ("u","P "+named,None,7.0,2)
 # Other secondary roads appear closer in, like Washington secondary roads, to keep regional views readable.
 return ("s","S "+named,None,9.0,4)

def read_state(fp):
 z=zipfile.ZipFile(fp)
 nm=lambda e:next(n for n in z.namelist() if n.lower().endswith(e))
 return shapefile.Reader(shp=io.BytesIO(z.read(nm(".shp"))),shx=io.BytesIO(z.read(nm(".shx"))),dbf=io.BytesIO(z.read(nm(".dbf"))),encoding="latin1")

def dump(p,d):
 with open(p,"w") as f:json.dump(d,f,separators=(",",":"))

def uncovered(line,trees,tol=.0015):
 """Portions of a line farther than tol from existing roads; retain short joins at both ends."""
 if line.length==0:return []
 near=[]
 for tree in trees:
  if tree is None:continue
  for j in tree.query(line,predicate="dwithin",distance=tol):
   near.append(tree.geometries[int(j)])
 if not near:return [line]
 n=max(2,int(math.ceil(line.length/.002)))
 ds=np.linspace(0,line.length,n+1)
 pts=shapely.line_interpolate_point(line,ds)
 nt=STRtree(near)
 cov=np.zeros(n+1,dtype=bool)
 pairs=nt.query(pts,predicate="dwithin",distance=tol)
 cov[pairs[0]]=True
 if cov.all():return []
 if not cov.any():return [line]
 out=[];i=0
 while i<=n:
  if cov[i]:
   i+=1;continue
  j=i
  while j+1<=n and not cov[j+1]:j+=1
  # Overlap the adjoining road slightly so rounded coordinates never leave a visible gap.
  lo=max(0,i-1);hi=min(n,j+1)
  while lo>0 and ds[i]-ds[lo]<.003:lo-=1
  while hi<n and ds[hi]-ds[j]<.003:hi+=1
  a=ds[lo];b=ds[hi]
  # ignore tiny remnants caused by simplification along an otherwise drawn road
  if (j-i+1)*line.length/(n+1)>=.001:
   seg=shapely.ops.substring(line,a,b)
   out.extend(parts(seg))
  i=j+1
 return out

def main():
 import shapely.ops
 outdir=sys.argv[1]
 tiger=sys.argv[2] if len(sys.argv)>2 else "/workspace/zoomscrub_20261210/tiger"
 t0=time.time()
 idx=json.load(open(os.path.join(outdir,"index.json")))
 TW,TH,LON0,LAT0=idx["tw"],idx["th"],idx["lon0"],idx["lat0"]
 tiles={k:json.load(open(os.path.join(outdir,f"t_{k}.json"))) for k in idx["tiles"]}
 over=json.load(open(os.path.join(outdir,"roads_over.json")))
 shield_path=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(outdir))),"shields","shields_index.json")
 shields=json.load(open(shield_path))["files"] if os.path.exists(shield_path) else {}
 existing=[LineString(r["p"]) for t in tiles.values() for r in t["r"] if len(r["p"])>=2]
 tree=STRtree(existing)
 changed=set();stats=collections.Counter();lengths=collections.Counter()

 for fp in sorted(glob.glob(os.path.join(tiger,"*.zip"))):
  st=FIPS_ST.get(os.path.basename(fp)[:2])
  if not st:continue
  groups=collections.defaultdict(list)
  for sr in read_state(fp).iterShapeRecords():
   r=sr.record
   if r["MTFCC"] not in ("S1100","S1200") or len(sr.shape.points)<2:continue
   c=classify(r["RTTYP"],r["MTFCC"],r["FULLNAME"])
   for p in parts(shape(sr.shape.__geo_interface__)):
    if p.length>0:groups[c].append(p)

  # Merge first, then process higher-priority routes before secondary named roads.
  candidates=[]
  for c,ls in groups.items():
   merged=linemerge(MultiLineString(ls)) if len(ls)>1 else ls[0]
   for p in parts(merged):candidates.append((c,p))
  candidates.sort(key=lambda x:(x[0][4],x[0][1]))

  # Vectorized prefilter: identify lines whose sampled points are all already covered.
  sample_pts=[];owners=[]
  for ci,(c,p) in enumerate(candidates):
   n=max(2,int(math.ceil(p.length/.01))+1)
   sample_pts.append(shapely.line_interpolate_point(p,np.linspace(0,p.length,n)))
   owners.extend([ci]*n)
  if not candidates:continue
  sample_pts=np.concatenate(sample_pts);owners=np.asarray(owners)
  cov=np.zeros(len(sample_pts),dtype=bool)
  pairs=tree.query(sample_pts,predicate="dwithin",distance=.0015)
  cov[pairs[0]]=True
  missing=np.zeros(len(candidates),dtype=bool)
  np.logical_or.at(missing,owners,~cov)

  additions=[]
  # Process by priority so duplicate Census records (common name + route name) are drawn once.
  for priority in range(5):
   local=STRtree([g for _,g in additions]) if additions else None
   batch=[]
   for ci,(c,p) in enumerate(candidates):
    if c[4]!=priority or not missing[ci]:continue
    for q in uncovered(p,[tree,local]):
     batch.append((c,q))
   # Deduplicate within the same priority using a grid of previously accepted segments.
   grid=collections.defaultdict(list);accepted=[]
   def cells(g):
    x0,y0,x1,y1=g.bounds
    for x in range(math.floor(x0/.1),math.floor(x1/.1)+1):
     for y in range(math.floor(y0/.1),math.floor(y1/.1)+1):
      yield x,y
   for c,q in batch:
    near=set()
    for cell in cells(q):near.update(grid.get(cell,()))
    qs=[q]
    if near:
     local2=STRtree([accepted[j] for j in near])
     qs=uncovered(q,[local2])
    for qq in qs:
     j=len(accepted);accepted.append(qq)
     for cell in cells(qq):grid[cell].append(j)
     additions.append((c,qq))

  for c,p in additions:
   cls,ref,sk,rank,_=c
   s=p.simplify(.001,preserve_topology=False)
   if s.is_empty or len(s.coords)<2:continue
   if cls=="i":
    o=p.simplify(.03,preserve_topology=False)
    if not o.is_empty and len(o.coords)>1:
     over["features"].append({"type":"Feature","properties":{"cls":"interstate","ref":ref,"rank":rank},"geometry":{"type":"LineString","coordinates":[[round(x,2),round(y,2)] for x,y in o.coords]}})
   x0,y0,x1,y1=s.bounds
   for ix in range(math.floor((x0-LON0)/TW),math.floor((x1-LON0)/TW)+1):
    for iy in range(math.floor((y0-LAT0)/TH),math.floor((y1-LAT0)/TH)+1):
     b=(LON0+ix*TW,LAT0+iy*TH,LON0+(ix+1)*TW,LAT0+(iy+1)*TH)
     clipped=s if (x0>=b[0] and x1<=b[2] and y0>=b[1] and y1<=b[3]) else clip_by_rect(s,*b)
     for q in parts(clipped):
      co=[]
      for x,y in q.coords:
       v=[round(x,4),round(y,4)]
       if not co or co[-1]!=v:co.append(v)
      if len(co)<2:continue
      k=f"{ix}_{iy}"
      t=tiles.setdefault(k,{"r":[],"s":[]})
      t["r"].append({"c":cls,"f":ref,"k":rank,"p":co});changed.add(k)
      stats[(st,cls)]+=1
      lengths[cls]+=q.length*95
      if sk and sk in shields and q.length>=.12:
       spacing={"i":.45,"u":.7,"s":.9}[cls]
       count=max(1,int(q.length//spacing))
       for j in range(count):
        pt=q.interpolate((j+.5)/count,normalized=True)
        t["s"].append([cls,sk,round(pt.x,4),round(pt.y,4)])
  print(st,"added",len(additions),"elapsed",round(time.time()-t0,1),flush=True)

 for k in sorted(changed):
  p=os.path.join(outdir,f"t_{k}.json");dump(p,tiles[k])
  idx["tiles"][k]=[len(tiles[k]["r"]),len(tiles[k]["s"]),os.path.getsize(p)]
 dump(os.path.join(outdir,"roads_over.json"),over)
 dump(os.path.join(outdir,"index.json"),idx)
 print("added km",{k:round(v) for k,v in lengths.items()},"changed tiles",len(changed))
 print("states",len(set(k[0] for k in stats)))

if __name__=="__main__":
 main()
