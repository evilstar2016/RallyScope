from tracking import *
from audio import audio
from bisect import bisect_right
def at(track,j,limit=32):
 k=bisect_left(track,[j]);a=min(track[max(0,k-1):k+1],key=lambda r:abs(r[0]-j),default=None)
 if a and abs(a[0]-j)<=limit:return a
def select(a,j):
 return a[max(0,bisect_right(a,[j,math.inf],key=lambda r:[r[0],0])-1)][1]
def fuse(p,m,ts,tracks,courts,ball,peaks):
 scale=m['w']/1920; fps=len(ts)/m['duration'];times=np.array([ts[j] for j,*_ in ball]);sounds=[r[0] for r in peaks]
 frames=np.array(ball,dtype=float)
 if not ball:return [],[],[]
 near=lambda t:bisect_left(times,t)
 mats=[[i,warp(c)] for i,c in courts]
 candidates=[];bounces=[];flights=[]
 for idx,(j,x,y,s) in enumerate(ball):
  t=ts[j];M=select(mats,j) if mats else None
  prev=near(t-.12);nxt=near(t+.12)-1
  if nxt<=idx+1:continue
  def speed(i):
   dt=(times[i]-t)*scale*60
   return ((frames[i,1]-x)/dt,(frames[i,2]-y)/dt)
  u,v=speed(nxt);a,b=speed(prev) if prev!=idx else (0,0)
  power=math.hypot(u,v)
  if s>146 and power>3 and power<44 and times[nxt]-t>.07:flights.append(t)
  if power>46 or power<1.35 or times[nxt]-t<.068:continue
  has=idx-prev>=2 and t-times[prev]>.065 and math.hypot(a,b)<48
  delta=math.hypot(a-u,b-v) if has else 0
  snds=peaks[bisect_left(sounds,t-.04):bisect_left(sounds,t+.15)]
  snd=max((z for z in snds if z[-1]=='瞬态'),key=lambda z:z[1]+min(z[2],10)-abs(z[0]-t-.055)*85,default=None)
  loc=xy(M,x,y) if M is not None else None
  top=max(z[2] for z in ball[prev:nxt+1])
  if has and b>1.15 and v<-.75 and y>=top-2*scale and abs(a-u)<max(3.3,abs(b-v)*.48) and (loc is None or -4<loc[1]<28):
   bounces.append((float(b-v)-.7*(top-y)/scale,j,x,y,snd));continue
  if (has and delta<2.8 and not snd) or (not has and not snd and idx and t-times[idx-1]<.22):continue
  if loc and loc[1]>25 and not snd:continue
  neighbors=[]
  for pid,track in enumerate(tracks):
   r=at(track,j,.48*fps)
   if not r:continue
   k,X,Y,H,prob=r;dx=(x-X)/H;dy=(Y-y)/H
   cost=math.hypot(dx,(dy-.56)*.85)+abs(j-k)/fps*.42
   if s>=225 and H<m['h']*.09:cost+=.53
   if power>11 and H<m['h']*.12:cost+=.6
   if s<190 and H>m['h']*.11 and y<m['h']*.45:cost+=.55
   if abs(dx)<1.02 and .11<dy<1.88:neighbors.append((cost,pid,X,Y,H,dx,dy))
  if not neighbors:continue
  cost,pid,X,Y,H,dx,dy=min(neighbors)
  if dy<.21 and (v>=0 or abs(u-a)<3):continue
  if has and b>1 and v<-.5 and abs(a-u)<max(3,abs(b-v)*.4) and dy<.38:continue
  # Reject points that do not launch an observable flight.
  window=frames[idx:near(t+.47)]
  if len(window)<5:continue
  extent=np.linalg.norm(window[:,1:3]-[x,y],axis=1)/scale
  if np.percentile(extent,85)<42:continue
  if not snd and (has and (delta<4 or abs(a-u)<2.6 and v>0) or power<2.6):continue
  if not has and power<2.2:continue
  if has and delta<2.3 and (not snd or snd[2]<3.2):continue
  if not has and idx and t-times[idx-1]<.07 and not snd:continue
  if s<108 and not snd:continue
  score=(min(18,delta) if has else 4)+min(7,power)*.34-cost*3
  if snd:score+=min(snd[2],7)*.65+3-abs(snd[0]-t-(.083 if Y<m['h']*.52 else .025))*52
  if not has and (not idx or t-times[idx-1]>.18):score+=2
  if score>3.5:candidates.append((round(float(score),2),j,x,y,pid,[X,Y,H],round(float(dx),2),round(float(dy),2),snd))
 def unique(rows,gap):
  out=[]
  for r in sorted(rows,reverse=True):
   if all(abs(ts[z[1]]-ts[r[1]])>gap for z in out):out.append(r)
  return sorted(out,key=lambda r:r[1])
 land=unique(bounces,.4)
 hits=unique([r for r in candidates if not any(abs(ts[r[1]]-ts[k])<.18 for _,k,*_ in land) and (r[-1] or r[0]>=5 or r[-2]>1)],.60)
 spans=[]
 for t in flights:
  if not spans or t-spans[-1][1]>1.45:spans.append([t,t,1])
  else:spans[-1][1]=t;spans[-1][2]+=1
 spans=[a for a in spans if a[2]>max(7,fps*.35) and a[1]-a[0]>.68]
 save(p/'signals.json',dict(hits=hits,bounces=land,spans=spans))
 return hits,land,spans
if __name__=='__main__':
 p=Path(sys.argv[1]);m=read(p/'meta.json');ts=timeline(p);tr,sides=identify(p,m,ts)
 cour=read(p/'calibration.json') if (p/'calibration.json').exists() else scenes(p,m)
 hits,land,spans=fuse(p,m,ts,tr,cour,read(p/'ball.json'),read(p/'audio.json')['peaks'])
 for a,b,n in spans:
  if a>200:break
  print(round(a,1),round(b,1),'H',[(round(ts[j],2),pid,c,dy,'+' if snd else '-') for c,j,x,y,pid,pos,dx,dy,snd in hits if a-.4<ts[j]<b+.3],'B',[(round(ts[j],2),x,y) for _,j,x,y,_ in land if a<ts[j]<b+.2])
