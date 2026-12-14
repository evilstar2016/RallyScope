from export import *
from speed_video import burn, fastest
from tempfile import TemporaryDirectory
from flask import Flask,send_file,request,abort,jsonify
import people,threading,uuid,traceback,platform,re,shutil
app=Flask(__name__)
app.config.update(TRUSTED_HOSTS=['127.0.0.1','localhost'])
DATA=ROOT/'projects';DATA.mkdir(exist_ok=True)
jobs={};mutex=threading.RLock()
def project(key):
 if not re.fullmatch('[a-zA-Z0-9_-]+',key) or not (DATA/key/'meta.json').exists():abort(404)
 return DATA/key
@app.before_request
def local():
 if request.method!='GET' and request.method!='HEAD' and request.headers.get('X-Rally')!='local':abort(403)
@app.after_request
def headers(response):
 response.headers['Cache-Control']='no-store'
 response.headers['X-Frame-Options']='DENY'
 response.headers['X-Content-Type-Options']='nosniff'
 return response
@app.get('/')
def home():return app.send_static_file('index.html')
def status(p):
 m=read(p/'meta.json')
 files={f.name:dict(size=f.stat().st_size,stale=(p/'edits.json').exists() and (p/'edits.json').stat().st_mtime>f.stat().st_mtime) for f in (p/'exports').glob('*.mp4') if f.name.count('.')==1}
 return dict(id=p.name,meta=m,ready=(p/'match.json').exists() and (p/'play.mp4').exists(),files=files,job=jobs.get(p.name),edits=len(read(p/'edits.json')) if (p/'edits.json').exists() else 0)
@app.get('/api')
def projects():
 return jsonify([status(f.parent) for f in sorted(DATA.glob('*/meta.json'),key=lambda f:-f.stat().st_mtime)])
@app.post('/import')
def upload():
 name=Path(request.args.get('name','')).name
 ext=Path(name).suffix.lower()
 if ext not in ('.mov','.mp4','.m4v','.mkv','.avi','.webm'):abort(400,'请选择视频')
 p=DATA/uuid.uuid4().hex[:12];p.mkdir()
 src=p/('original'+ext)
 with src.open('wb') as f:shutil.copyfileobj(request.stream,f,1024*1024)
 try:
  m=init(p,src);m['name']=name;save(p/'meta.json',m)
 except Exception:
  src.unlink();abort(400,'无法读取视频')
 return status(p)
@app.get('/api/<key>/<file>')
def file(key,file):
 p=project(key)
 if file in ('play.mp4','match.json','audio.json','stats.csv','speeds.csv','pts.json','positions.json','ball.json','geometry.json'):f=p/file
 elif re.fullmatch(r'(full|speed|fastest|compact|best|player[0-3]|follow[0-3]|filter)\.mp4',file):f=p/'exports'/file
 else:abort(404)
 if not f.exists():abort(404)
 return send_file(f,conditional=True)
def proxy(p,cb):
 if (p/'play.mp4').exists():return
 m=read(p/'meta.json')
 for hw in ([True,False] if platform.system()=='Darwin' else [False]):
  cmd=['ffmpeg','-v','error','-y','-i',m['src'],'-vf','scale=min(1280\\,iw):-2','-pix_fmt','yuv420p','-fps_mode','passthrough','-enc_time_base','1:60000','-c:v']+(['h264_videotoolbox','-b:v','4400k'] if hw else ['libx264','-preset','veryfast','-crf','21'])+['-g','60','-c:a','aac','-movflags','+faststart','-progress','pipe:1',str(p/'temp.mp4')]
  with sp.Popen(cmd,stdout=sp.PIPE,text=True) as proc:
   for line in proc.stdout:
    if line.startswith('out_time_us=') and line[12:].strip().isdigit():cb(int(line[12:])/1000000/m['duration'])
  if not proc.returncode:(p/'temp.mp4').replace(p/'play.mp4');return
 raise RuntimeError('播放转码失败')
def task(p,opts,job):
 def stage(label,base=0,portion=1):
  def update(fraction):
   job.update(label=label,progress=round(min(.999,base+portion*fraction),4))
   while job['paused']:time.sleep(.2)
  update(0);return update
 try:
  mode=opts.get('mode','analyze')
  if mode=='analyze':
   stage('读取时间戳');timeline(p)
   scan(p,stage('逐帧寻找网球',.01,.29))
   people.run(p,stage('识别球员与场地',.3,.43))
   proxy(p,stage('准备播放副本',.73,.21))
   stage('合并声画证据与回合',.94);build(p)
  elif mode=='fastest':
   job['file']=fastest(p,stage('生成球速精选'))
  elif mode=='speed':
   data=read(p/'match.json')
   if not any(z.get('speed') is not None for z in data['shots']):
    raise ValueError('没有符合测速条件的击球')
   base=p/'exports'
   stamp=(p/'edits.json').stat().st_mtime if (p/'edits.json').exists() else 0
   if (base/'full.mp4').exists() and (base/'full.json').exists() and read(base/'full.json').get('edits')==stamp:
    job['file']=burn(p,stage('叠加水平球速'))
   else:
    # Never overwrite an existing trajectory export just to render speeds.
    with TemporaryDirectory(dir=p) as scratch:
     cb=stage('生成轨迹底片',0,.68)
     try:render(p,'full',cb,hw=platform.system()=='Darwin',output_dir=Path(scratch))
     except av.error.FFmpegError:render(p,'full',cb,hw=False,output_dir=Path(scratch))
     job['file']=burn(p,stage('叠加水平球速',.68,.32),scratch)
  else:
   cb=stage('编码中')
   args=p,mode,cb,int(opts.get('player',0)),opts.get('ids',[])
   try:job['file']=render(*args,hw=platform.system()=='Darwin')
   except av.error.FFmpegError:job['file']=render(*args,hw=False)
  job.update(label='完成',progress=1)
 except Exception as e:
  traceback.print_exc();job.update(error=str(e),label='处理失败')
 finally:job['running']=False
@app.post('/api/<key>/run')
def runjob(key):
 p=project(key);opts=request.json
 if opts.get('mode','analyze') not in ['analyze','best','full','speed','fastest','compact','player','follow','filter']:abort(400)
 with mutex:
  if jobs.get(key,{}).get('running'):abort(409)
  j=jobs[key]=dict(label='准备',running=True,paused=False,progress=0,mode=opts.get('mode','analyze'))
  threading.Thread(target=task,args=(p,opts,j),daemon=True).start()
 return status(p)
@app.post('/api/<key>/pause')
def pause(key):
 p=project(key);j=jobs[key];j['paused']=not j['paused'];return status(p)
@app.post('/api/<key>/edit')
def edit(key):
 p=project(key);e=request.json
 with mutex:
  if jobs.get(key,{}).get('running'):abort(409)
  f=p/'edits.json';old=read(f) if f.exists() else []
  if e['kind']=='undo':new=old[:-1]
  else:new=old+[e]
  try:
   save(f,new);d=materialize(p)
  except Exception:
   save(f,old);materialize(p);raise
 return jsonify(d)
if __name__=='__main__':app.run(port=int(os.getenv('PORT','7834')),host='127.0.0.1',threaded=True,use_reloader=False)
