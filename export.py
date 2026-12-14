from match import *
import av
from fractions import Fraction
def segments(d,mode,pid=0,ids=None):
 rs=d['rallies']
 if mode=='full':return []
 if mode=='filter':a=[(max(0,z['time']-.85),z['end']+.48) for z in d['shots'] if z['id'] in ids]
 else:
  if mode in ['best','player','follow']:
   def merit(r):
    hits=[z for z in d['shots'] if z['rally']==r['id'] and (mode=='best' or z['player']==pid)]
    return sum(1+(.5 if h['audio'] else 0)+(.65 if '截击' in h['tags'] or '高压' in h['tags'] else 0) for h in hits)
   rs=sorted((r for r in rs if merit(r)>0),key=merit,reverse=True)[:(7 if mode=='best' else 5)]
  a=[(r['start'],r['end']) for r in rs]
 merged=[]
 for l,h in sorted(a):
  if merged and l<=merged[-1][1]+.22:merged[-1][1]=max(merged[-1][1],h)
  else:merged.append([l,h])
 return merged
def overlay(frame,j,ts,balls,rr,ss,m):
 r=atTime(rr,ts[j],'start','end');z=atTime(ss,ts[j],'time','end') if r else None
 if not r:return
 w,h=frame.width,frame.height;scale=w/m['w']
 a=bisect_left(balls,[bisect_left(ts,max(ts[j]-.62,z['time'] if z else r['start']))]);b=bisect_left(balls,[j+1])
 path=balls[a:b]
 if not path or ts[j]-ts[path[-1][0]]>.09:path=[]
 for ch,p in enumerate(frame.planes):
  buf=np.frombuffer(p,dtype=np.uint8).reshape(p.height,p.line_size)[:,:p.width]
  sc=scale*p.width/w
  def pt(x,y):return round(x*sc),round(y*sc)
  def thick(t):return max(1,round(t*p.width/1920))
  lime=(220,34,135)[ch];dark=(32,136,121)[ch];white=(231,128,128)[ch]
  for prev,cur in zip(path,path[1:]):
   i,x,y,_=prev;k,X,Y,_=cur;dt=ts[k]-ts[i]
   if dt>.094 or math.hypot(x-X,y-Y)>m['w']*(.006+dt*1.34):continue
   if k>i+1:X=(x+X)*.5;Y=(y+Y)*.5
   width=thick(1.5+5*max(0,1-(ts[j]-ts[k])/.62))
   cv.line(buf,pt(x,y),pt(X,Y),dark,width+thick(2),cv.LINE_AA)
   cv.line(buf,pt(x,y),pt(X,Y),lime,width,cv.LINE_AA)
  if path:cv.circle(buf,pt(*path[-1][1:3]),thick(6),lime,-1,cv.LINE_AA)
  if z:
   for dot in [z,z.get('bounce')]:
    if dot and dot.get('pixel') and 0<=ts[j]-dot['time']<.32:
     cv.circle(buf,pt(*dot['pixel']),thick(9+84*(ts[j]-dot['time'])),white if dot==z else lime,thick(2.8),cv.LINE_AA)
  f=p.width/1920
  cv.rectangle(buf,(round(44*f),round(42*f)),(round(384*f),round(98*f)),dark,-1)
  cv.rectangle(buf,(round(44*f),round(42*f)),(round(51*f),round(98*f)),lime,-1)
  cv.putText(buf,'RALLY   %02d    /    %02d'%(r['number'],z['number'] if z else 0),(round(67*f),round(80*f)),cv.FONT_HERSHEY_DUPLEX,.86*f,white,thick(2),cv.LINE_AA)
def atTime(items,t,start,end):
 i=bisect_right(items,t,key=lambda r:r[start])-1
 if i>=0 and items[i][end]>t:return items[i]
def render(p,mode,update=print,pid=0,ids=None,hw=True,limit=None,output_dir=None):
 m=read(p/'meta.json');d=read(p/'match.json');ts=timeline(p);balls=read(p/'ball.json')
 tr=read(p/'positions.json')[pid]
 cuts=segments(d,mode,pid,ids) if mode!='full' else [[0,m['duration']]]
 if limit:cuts=limit
 if not cuts:raise ValueError('没有匹配的片段')
 out=output_dir or p/'exports';out.mkdir(exist_ok=True)
 path=out/((mode+str(pid) if mode in ['player','follow'] else mode)+'.mp4')
 tmp=out/(path.stem+'.partial.mp4')
 parts=[(bisect_left(ts,l),bisect_left(ts,h))for l,h in cuts]
 duration=sum(h-l for l,h in cuts); w,h=m['w'],m['h']
 if mode=='follow':w,h=w*2//6*2,h*2//6*2
 rot=m['rotation'];fps=Fraction(m['fps']).limit_denominator(1001)
 if fps<1 or fps>240:fps=Fraction(30)
 clock=Fraction(1,60000);total=0;last=-1;cx=None
 with av.open(m['src']) as inp,av.open(str(tmp),'w') as v:
  stream=inp.streams.video[0];stream.thread_type='AUTO'
  enc=v.add_stream('h264_videotoolbox' if hw else 'libx264',rate=fps)
  enc.width=w;enc.height=h;enc.pix_fmt='yuv420p';enc.time_base=clock;enc.codec_context.time_base=clock
  enc.bit_rate=7200000 if w>=1600 else 4400000
  if not hw:enc.options={'preset':'ultrafast','crf':'22'}
  for start,stop in parts:
   if start>=stop:continue
   if start>0:inp.seek(int((ts[start]+m['start'])*1000000))
   seen=0;cx=None
   for frame in inp.decode(stream):
    t=float(frame.time)-m['start'];j=bisect_left(ts,t-.00001)
    if j<start:continue
    if j>=stop:break
    if abs(ts[j]-t)>.001:raise RuntimeError('源时间戳与解码帧不匹配')
    if rot or mode=='follow':
     img=frame.to_ndarray(format='bgr24')
     if rot:img=np.ascontiguousarray(np.rot90(img,int(rot/90)))
     if mode=='follow':
      img=cv.resize(img,(m['w'],m['h']))
      pl=at(tr,j,float(fps)*.8)
      target=np.array([pl[1],pl[2]-.5*pl[3]]) if pl else np.array([m['w']*.5,m['h']*.5])
      cx=target if cx is None else cx+(target-cx)*min(1,3/float(fps))
      x,y=np.clip(cx-[w/2,h/2],0,[m['w']-w,m['h']-h]).astype(int)
      img=img[y:y+h,x:x+w]
     frame=av.VideoFrame.from_ndarray(img,format='bgr24')
    frame=frame.reformat(width=w,height=h,format='yuv420p')
    if mode=='full':overlay(frame,j,ts,balls,d['rallies'],d['shots'],m)
    frame.time_base=clock;frame.pts=max(last+1,round((total+ts[j]-ts[start])*60000));last=frame.pts;frame.pict_type=0
    for packet in enc.encode(frame):v.mux(packet)
    seen+=1
    if seen%240==0:update(round((total+ts[j]-ts[start])/duration,5))
   if seen!=stop-start:raise RuntimeError(f'解码帧不足 {seen}/{stop-start}')
   total+=(ts[stop] if stop<len(ts) else m['duration'])-ts[start]
  for packet in enc.encode(None):v.mux(packet)
 cmd=['ffmpeg','-y','-v','error','-i',str(tmp)]
 target=out/(path.stem+'.mux.mp4')
 if m['sample']:
  pcm=sp.check_output(['ffmpeg','-v','error','-i',m['src'],'-vn','-ac','1','-ar','48000','-f','s16le','-'])
  shift=round(48000*m['audioOffset'])*2;pcm=bytes(max(0,shift))+pcm[max(0,-shift):]
  chunks=b''.join(pcm[2*round(48000*ts[a]):2*round(48000*(ts[b] if b<len(ts) else m['duration']))] for a,b in parts if a<b)
  sp.run(cmd+['-f','s16le','-ar','48000','-ac','1','-i','-','-c:v','copy','-c:a','aac','-b:a','128k','-movflags','+faststart',str(target)],input=chunks,check=True)
  target.replace(path);tmp.unlink()
 else:tmp.replace(path)
 save(path.with_suffix('.json'),dict(cuts=cuts,frames=sum(b-a for a,b in parts),duration=total,source=m['name'],edits=(p/'edits.json').stat().st_mtime if (p/'edits.json').exists() else 0))
 update(1)
 return path.name
if __name__=='__main__':
 p=Path(sys.argv[1])
 for mode in sys.argv[2:]:
  print(mode,render(p,mode,hw='SW' not in os.environ,limit=[[38,48]] if 'TEST' in os.environ else None))
