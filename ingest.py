import json,subprocess as sp,os,sys,time,math
from pathlib import Path
ROOT=Path(__file__).resolve().parent
def save(p,d):
 tmp=p.with_suffix('.tmp'+str(os.getpid())+str(time.time_ns()))
 tmp.write_text(json.dumps(d,ensure_ascii=False,separators=(',',':'),allow_nan=False))
 tmp.replace(p)
def read(p):return json.loads(p.read_text())
def init(p,video):
 p.mkdir(exist_ok=True,parents=True)
 v=str(Path(video).resolve())
 m=json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',v]))
 vs=next(s for s in m['streams'] if s['codec_type']=='video' and not s['disposition']['attached_pic'])
 au=next((s for s in m['streams'] if s['codec_type']=='audio'),{})
 start=float(m['format'].get('start_time',0))
 rot=next((s['rotation'] for s in vs.get('side_data_list',[]) if 'rotation' in s),0)
 w,h=vs['width'],vs['height']
 if rot%180:w,h=h,w
 W=min(w//2*2,1920);H=round(h*W/w/2)*2
 meta=dict(src=v,name=Path(v).name,width=w,height=h,w=W,h=H,duration=float(m['format']['duration']),codec=vs['codec_name'],fps=vs['avg_frame_rate'],rotation=rot,sample=au.get('sample_rate'),audioOffset=round(float(au.get('start_time',start))-start,6),start=start)
 save(p/'probe.json',m);save(p/'meta.json',meta)
 return meta
def timeline(p):
 f=p/'pts.json'
 if not f.exists():
  m=read(p/'meta.json')
  a=sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','packet=pts_time,flags','-of','csv=p=0',m['src']]).decode().splitlines()
  ts=sorted(round(float(t.split(',')[0])-m['start'],6) for t in a if t and 'D' not in t and t[0] in '-0123456789')
  save(f,ts)
 return read(f)
def scan(p,update=print):
 m=read(p/'meta.json'); ts=timeline(p); w,h=m['w'],m['h']
 n=len(ts);step=1800
 base=next((i for i in range(0,n,step) if not (p/f'f{i}.txt').exists()),n)
 if base==n:return
 args=['ffmpeg','-v','error','-xerror','-i',m['src'],'-map','0:v:0','-vf',f'trim=start_frame={base},scale={w}:{h}:flags=fast_bilinear','-pix_fmt','yuv420p','-enc_time_base','1:60000','-fps_mode','passthrough','-f','rawvideo','-']
 a=sp.Popen(args,stdout=sp.PIPE); b=sp.Popen([str(ROOT/'detect'),str(w),str(h)],stdin=a.stdout,stdout=sp.PIPE);a.stdout.close()
 try:
  for i in range(base,n,step):
   lines=[]
   for j in range(i,min(i+step,n)):
    line=b.stdout.readline()
    if not line:raise RuntimeError(f'解码中断 {j}/{n}')
    lines.append(line)
    if j%300==0:update(j/n)
   tmp=p/'segment.part';tmp.write_bytes(b''.join(lines));tmp.replace(p/f'f{i}.txt')
  if b.stdout.readline() or b.wait() or a.wait():raise RuntimeError('帧数或解码不一致')
  update(1)
 finally:
  for proc in (a,b):
   if proc.poll() is None:proc.terminate()
   proc.wait()
if __name__=='__main__':
 p=Path(sys.argv[1]);init(p,sys.argv[2]);scan(p)
