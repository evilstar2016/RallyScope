from events import *
import csv
import speed
def build(p):
 m=read(p/'meta.json');ts=timeline(p)
 tracks,sides=identify(p,m,ts);courts=scenes(p,m)
 if (p/'calibration.json').exists():courts=read(p/'calibration.json')
 if not (p/'audio.json').exists():save(p/'audio.json',audio(p))
 sound=read(p/'audio.json')
 pts=ball(p,m,ts);save(p/'ball.json',pts)
 hits,land,spans=fuse(p,m,ts,tracks,courts,pts,sound['peaks'])
 rallies=[];shots=[];fps=len(ts)/m['duration']
 mat=[[j,warp(c)] for j,c in courts]
 for a,b,n in spans:
  rows=[r for r in pts[bisect_left(pts,[bisect_left(ts,a-.45)]):bisect_left(pts,[bisect_left(ts,b+.3)])]]
  if not rows:continue
  # Require a sustained flight away from shoe and carried-ball height.
  high=[r for r in rows if r[2]<m['h']*.43 and r[3]>145]
  if len(high)<fps*.1 or len(rows)<.36*(b-a)*fps:continue
  hh=[r for r in hits if a-.38<=ts[r[1]]<=b-.12]
  ll=[r for r in land if a-.1<=ts[r[1]]<=b+.23]
  # Detect a serve from the descending toss and sharp launch above shoulder height.
  serve=None
  for k,(j,x,y,s) in enumerate(rows):
   if ts[j]>a+2.2:break
   if k<4 or k+5>=len(rows):continue
   before,after=rows[k-4],rows[k+5]
   if ts[after[0]]-ts[before[0]]>.26 or before[2]>y-5 or abs(before[1]-x)>18 or abs(after[1]-x)<10:continue
   if min(r[2] for r in rows[:k])>y-.048*m['h']:continue
   if not any(abs(r[1]-x)<.035*m['w'] and r[2]<y-.047*m['h'] for r in rows[:k]):continue
   for pid,tr in enumerate(tracks):
    player=at(tr,j,.55*fps)
    if not player:continue
    _,X,Y,H,_=player
    if (abs(X-x)<H*.77 and 1.01<(Y-y)/H<1.96 and (Y<m['h']*.50 or Y>m['h']*.62)):
     snd=next((r for r in sound['peaks'] if -.02<r[0]-ts[j]<.14 and r[-1]=='瞬态'),None)
     serve=(10,j,x,y,pid,[X,Y,H],round((x-X)/H,2),round((Y-y)/H,2),snd);break
   if serve:break
  if serve:hh=[serve]+[r for r in hh if ts[r[1]]>ts[serve[1]]+.54]
  elif (not hh or ts[hh[0][1]]>a+.92) and ll and a<ts[ll[0][1]]<a+2.4:
   # A track can start at the racket without a detectable incoming ball.
   for j,x,y,s in rows:
    if ts[j]>a+.1:break
    people=[(math.dist((x,y),(r[1],r[2]-r[3]*.55))/r[3],pid,r) for pid,tr in enumerate(tracks) if (r:=at(tr,j,.38*fps))]
    if not people:continue
    cost,pid,(_,X,Y,H,_)=min(people)
    if cost<.72 and (Y-y)>.22*H and abs(ts[j]-ts[ll[0][1]])>.42:
     hh.insert(0,(4,j,x,y,pid,[X,Y,H],round((x-X)/H,2),round((Y-y)/H,2),None));break
  if not hh or (len(hh)==1 and not ll and not serve and b-a<1.8):continue
  clean=[]
  for r in hh:
   sc,j,x,y,pid,(X,Y,H),dx,dy,snd=r
   if not serve==r and not snd and sc<6 and r!=hh[0]:continue
   if clean and (pid//2==clean[-1][4]//2) and ts[j]-ts[clean[-1][1]]<1.45:
    if sc>clean[-1][0] and clean[-1]!=serve:clean[-1]=r
    continue
   clean.append(r)
  if not clean:continue
  rid='r'+str(clean[0][1]);start=max(0,min(a,ts[clean[0][1]])-1.15);end=min(m['duration'],b+1.02)
  if rallies and start<rallies[-1]['end']:start=rallies[-1]['end']=round((start+rallies[-1]['end'])/2,4)
  rallies.append(dict(id=rid,start=round(start,4),end=round(end,4),active=[round(a,4),round(b,4)],source='算法推断'))
  for i,r in enumerate(clean):
   sc,j,x,y,pid,(X,Y,H),dx,dy,snd=r;t=ts[j];tags=[]
   if r==serve:tags=['发球']
   else:
    if i==1 and serve and pid//2!=serve[4]//2:tags.append('接发球')
    if dy>1.06:tags.append('高压')
    else:
     if abs(dx)>.23:tags.append('正手' if (dx>0)==(Y>m['h']*.52) else '反手')
     if mat and i and 7<xy(select(mat,j),X,Y)[1]<16 and not any(ts[clean[i-1][1]]<ts[z[1]]<t for z in ll):tags.append('截击')
   nxt=ts[clean[i+1][1]] if i+1<len(clean) else end
   bounce=None
   for _,k,u,v,sound2 in ll:
    if t+.24<ts[k]<min(t+2.65,nxt-.1):
     bounce=dict(frame=k,pixel=[u,v],time=ts[k],audio=sound2,source='轨迹转折');break
   if any(z[2]<.23*m['h'] for z in rows if t<ts[z[0]]<nxt) and r!=serve:tags.append('挑高球')
   shots.append(dict(id='s'+str(j),rally=rid,frame=j,time=t,player=pid,pixel=[x,y],foot=[X,Y],tags=tags or ['未知'],bounce=bounce,audio=snd,speed=None,source='算法推断',confidence='中' if snd and sc>=8 else '低',evidence=round(sc,2)))
 count=round(np.percentile([len(a) for f in p.glob('people*.json') for j,a in read(f)],90)) if tracks and any(tracks) else 0
 labels=read(p/'auto.json')['names'] if (p/'auto.json').exists() else ['远端 A','远端 B','近端 A','近端 B']
 data=dict(courts=courts,rallies=rallies,shots=shots,names=labels,format='疑似双打' if count>=4 else '疑似单打' if count==2 else '待复核',sides=sides,frames=len(ts))
 save(p/'tracks.json',tracks);save(p/'auto.json',data);return materialize(p)
def materialize(p):
 d=read(p/'auto.json');ts=timeline(p);tr=read(p/'tracks.json')
 for e in read(p/'edits.json') if (p/'edits.json').exists() else []:
  kind=e['kind'];v=e['value']
  if kind=='court':d['courts']=[r for r in d['courts'] if r[0]!=v[0]]+[v];d['courts'].sort()
  elif kind=='names':d['names']=v
  elif kind=='swap':
   a,b,j,k=v
   tr[a],tr[b]=[sorted([r for r in tr[x] if not j<=r[0]<=k]+[r for r in tr[y] if j<=r[0]<=k]) for x,y in [(a,b),(b,a)]]
   for shot in d['shots']:
    if j<=shot['frame']<=k and shot['player'] in (a,b):shot['player']=a+b-shot['player']
  elif kind in ('shots','rallies'):
   d[kind]=[r for r in d[kind] if r['id']!=v['id']]
   if not v.get('delete'):d[kind].append({**v,'source':'人工修正'})
 d['shots'].sort(key=lambda r:r['frame']);d['rallies'].sort(key=lambda r:r['start'])
 mats=[[j,warp(c)] for j,c in d['courts']]
 for a in tr:
  for row in a:
   if mats:row.extend(xy(select(mats,row[0]),*row[1:3]))
 save(p/'positions.json',tr)
 for i,r in enumerate(d['rallies']):
  r['number']=i+1;hh=[z for z in d['shots'] if z['rally']==r['id']];r['count']=len(hh)
  for n,z in enumerate(hh):
   j=z['frame'];z.update(number=n+1,time=ts[j],direction='未知',depth='未知',result=z.get('manualResult','待复核'),position=None)
   z['end']=ts[hh[n+1]['frame']] if n+1<len(hh) else r['end']
   pl=at(tr[z['player']],j,round(len(ts)/max(1,ts[-1])*.5))
   if pl:z['foot']=pl[1:3]
   if not mats:continue
   M=select(mats,j)
   if z.get('foot'):z['position']=xy(M,*z['foot'])
   b=z.get('bounce')
   if not b:continue
   M=select(mats,b['frame']);x,y=b['pixel'];u,v=xy(M,x,y)
   b['court']=[u,v];b['time']=ts[b['frame']]
   b['uncertainty']=[round(max(abs(xy(M,x+sx,y+sy)[i]-l) for sx in [-5,5] for sy in [-5,5]),2) for i,l in enumerate((u,v))]
   if not z['position']:continue
   X,Y=z['position']
   if (v-11.885)*(Y-11.885)>=0:continue
   z['direction']='斜线' if (u-5.485)*(X-5.485)<0 and abs(u-X)>2 else '直线' if abs(u-X)<1.8 else '未知'
   z['depth']='深球' if min(v,23.77-v)<5.485 else '浅球'
   # A sensitivity envelope is not a line call.
   if not z.get('manualResult'):
    ex,ey=b['uncertainty']
    if ex<u<10.97-ex and ey<v<23.77-ey:z['result']='疑似界内'
    elif u<-ex or u>10.97+ex or v<-ey or v>23.77+ey:z['result']='疑似出界'
 geom=read(p/'geometry.json') if (p/'geometry.json').exists() else {}
 speed.attach(d,ts,tr,read(p/'ball.json'),read(p/'meta.json'),geom.get('cuts',[]))
 speed.write_csv(p,d)
 save(p/'match.json',d)
 with open(p/'stats.csv','w',encoding='utf-8-sig',newline='') as f:
  c=csv.writer(f);c.writerow(['球员','候选拍数','参与回合','有落点','类型未知','正手','反手','发球','接发球','截击','高压','挑高球','斜线','直线','方向未知','深球','浅球','深度未知','有球速估算','球速未知','平均水平球速估算 km/h','最高单拍水平均速估算 km/h'])
  for k,name in enumerate(d['names']+['全场']):
   a=[r for r in d['shots'] if k==4 or r['player']==k]
   c.writerow([name,len(a),len(set(r['rally'] for r in a)),sum(bool(r.get('bounce')) for r in a),*[sum(t in r['tags'] for r in a) for t in ['未知','正手','反手','发球','接发球','截击','高压','挑高球']],*[sum(r[l]==t for r in a) for l,types in [('direction',['斜线','直线','未知']),('depth',['深球','浅球','未知'])] for t in types],*speed.summary(a)])
 return d
if __name__=='__main__':
 p=Path(sys.argv[1]);d=build(p);print(len(d['rallies']),len(d['shots']),d['sides']);print((p/'stats.csv').read_text())
