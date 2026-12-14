from ingest import *
from people import cv,np
from bisect import bisect_left
from collections import Counter
def warp(c):
 return cv.getPerspectiveTransform(np.float32(c),np.float32([[0,0],[10.97,0],[10.97,23.77],[0,23.77]]))
def xy(M,x,y):
 a,b,d=M@[x,y,1]
 return [round(float(a/d),2),round(float(b/d),2)] if abs(d)>1e-6 else [-99,-99]
def calibrate(a):
 h,w=a.shape[:2];s=w/960
 img=cv.resize(a,(960,round(h/s)))
 b,g,r=cv.split(img.astype('int16')); mask=((b-g>5)&(b-r>15)&(g>65)).astype('uint8')
 mask=cv.morphologyEx(mask,cv.MORPH_CLOSE,np.ones((5,14),np.uint8))
 cs,_=cv.findContours(mask,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)
 if not cs:return
 hull=cv.convexHull(max(cs,key=cv.contourArea))
 c=cv.approxPolyDP(hull,cv.arcLength(hull,True)*.013,True).reshape(-1,2)
 if len(c)!=4 or cv.contourArea(c)<img.shape[0]*960*.04:return
 c=sorted(c.tolist(),key=lambda x:x[1]);c=sorted(c[:2])+sorted(c[2:],reverse=True)
 if c[1][0]-c[0][0]<60 or c[2][0]-c[3][0]<100:return
 return (np.array(c)*s).round().astype(int).tolist()
def scenes(p,m):
 out=[];q=[];last=None;changes=[]
 for f in sorted(p.glob('view*.jpg'),key=lambda f:int(f.stem[4:])):
  i=int(f.stem[4:]);a=cv.imread(str(f));c=calibrate(a)
  g=cv.cvtColor(cv.resize(a,(640,360)),cv.COLOR_BGR2GRAY)
  if last is not None and cv.absdiff(g,last).mean()>17:changes.append(i)
  last=g;q.append([int(g.mean()),round(cv.Laplacian(g,cv.CV_32F).var().item(),1)])
  if c is None:continue
  out.append([i,c])
 save(p/'geometry.json',dict(candidates=out,quality=q,cuts=changes))
 if not out:return []
 segments=[]
 for i,c in out:
  if not segments or np.abs(np.array(c)-np.median(segments[-1][1],axis=0)).max()>m['w']*.06:segments.append([i,[]])
  segments[-1][1].append(c)
 res=[[i,np.median(cs,axis=0).round().astype(int).tolist()] for i,cs in segments if len(cs)>1 or len(out)<4]
 if res:res[0][0]=0
 return res
def identify(p,m,ts):
 rows=sorted(r for f in p.glob('people*.json') for r in read(f))
 votes=[];buckets=[];w=m['w'];h=m['h']
 for j,boxes in rows:
  a=[]
  for x,y,d,b,s,B,G,R in boxes:
   if d>h*.52 or y<h*.36:continue
   cat=1 if min(B,G,R)>113 else (3 if R-G>34 and R-B>23 and R>45 else 0)
   near=(y>h*.52 or d>h*.115)
   a.append([cat,near,x,y,d,s])
   if cat==3 or cat==1:votes.append((ts[j],int((cat==3)!=near)))
  buckets.append((j,a))
 # A coloured partner provides evidence for which side each black shirt occupies.
 tracks=[[] for _ in range(4)]; voteTimes=[r[0] for r in votes];sides=[]
 for j,a in buckets:
  t=ts[j];b=votes[bisect_left(voteTimes,t-9):bisect_left(voteTimes,t+9)]
  swap=sum(v for _,v in b)>len(b)/2
  if not sides or sides[-1][1]!=swap:sides.append([j,swap])
  used=set()
  for cat,near,x,y,d,s in sorted(a,key=lambda r:-r[-1]):
   k=cat or (2 if near!=swap else 0)
   if k in used:continue
   if cat and (k==3)!=(near!=swap) and len(b)>10:continue
   if tracks[k] and t-ts[tracks[k][-1][0]]<.45 and abs(x-tracks[k][-1][1])>w*.15:continue
   tracks[k].append([j,x,y,d,s]);used.add(k)
 return tracks,sides
def ball(p,m,ts):
 scale=m['w']/1920
 # Link compact chroma peaks with a short constant-velocity predictor.
 active=[];paths=[]
 for file in sorted(p.glob('f[0-9]*.txt'),key=lambda f:int(f.stem[1:])):
  for j,line in enumerate(file.read_text().splitlines(),int(file.stem[1:])):
   vals=list(map(int,line.split()))
   candidates=[(x,y,s) for x,y,s in zip(vals[::3],vals[1::3],vals[2::3]) if s>=85 and y>m['h']*.04]
   active=[a for a in active if ts[j]-ts[a[-1][0]]<.108]
   options=[]
   for k,a in enumerate(active):
    i,x,y,_=a[-1]; dt=(ts[j]-ts[i])*60
    f,u,v,_=a[max(0,len(a)-4)];ratio=min(2.2,(ts[j]-ts[i])/max(.01,ts[i]-ts[f]))
    for l,(xx,yy,s) in enumerate(candidates):
     dist=math.hypot(xx-x,yy-y)/scale
     if dist>max(10,48*dt):continue
     err=math.hypot(xx-x-(x-u)*ratio,yy-y-(y-v)*ratio)/scale
     if len(a)>1 and err>9+dt*5:continue
     options.append((err+dt*2-min(6,len(a)),k,l))
   used=set();assigned=set()
   for _,k,l in sorted(options):
    if k not in assigned and l not in used:
     active[k].append([j,*candidates[l]]);assigned.add(k);used.add(l)
   for l,r in enumerate(candidates):
    if l not in used:
     a=[[j,*r]];active.append(a);paths.append(a)
 filtered=[]
 for a in paths:
  if len(a)<5:continue
  ii,x,y,s=zip(*a)
  if max(s)<145 or (max(x)-min(x)+max(y)-min(y))<28*scale:continue
  if np.mean(s)<133 and (max(s)<174 or len(a)<9):continue
  if len(a)<9 and np.mean(s)<165:continue
  if max(y)-min(y)<18*scale and np.mean(s)<207:continue
  if np.median(y)>m['h']*.61 and max(y)-min(y)<35*scale and np.mean(s)<215:continue
  filtered.append(a)
 # Keep stronger observation in case of competing tracks.
 best={}
 for a in filtered:
  weight=np.mean([v[3] for v in a])+min(len(a),35)
  for row in a:
   if row[0] not in best or best[row[0]][0]<weight:best[row[0]]=weight,row
 return [best[k][1] for k in sorted(best)]
if __name__=='__main__':
 p=Path(sys.argv[1]);m=read(p/'meta.json');ts=timeline(p)
 tr,s=identify(p,m,ts);print([len(a) for a in tr],s)
 a=ball(p,m,ts);save(p/'ball.json',a);print('ball',len(a))
 print(scenes(p,m)[:5])
