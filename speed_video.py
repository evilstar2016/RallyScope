"""Burn estimated speeds into a separate copy of the trajectory movie."""
from ingest import read, save
import subprocess as sp
import sys, platform
from pathlib import Path

def stamp(seconds):
    ticks=round(100*seconds)
    return f"{ticks//360000}:{ticks//6000%60:02d}:{ticks//100%60:02d}.{ticks%100:02d}"

def captions(d):
    lines = ["""[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Speed,Hiragino Sans GB,34,&H0054FADE,&H00FFFFFF,&H001D160A,&H201D160A,-1,0,0,0,100,100,0,0,3,10,0,9,48,54,50,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"""]
    for z in d['shots']:
        if z.get('speed') is None:
            continue
        text = r'{\fs26\c&HFFFFFF&}水平均速估算  {\fs40\c&H54FADE&}'+f"{z['speed']:g}"+r'{\fs26} km/h'
        lines.append(f"Dialogue: 0,{stamp(z['time'])},{stamp(z['end'])},Speed,,0,0,0,,{text}")
    return '\n'.join(lines)+'\n'

def burn(p, update=print, base=None, name="speed", selected=None):
    out=(p/'exports').resolve()
    d=read(p/'match.json')
    base=Path(base or out).resolve()
    meta=read(base/'full.json')
    out.mkdir(exist_ok=True)
    if selected is not None:
        d['shots']=selected
    (out/f'{name}.ass').write_text(captions(d))
    for hw in ([True, False] if platform.system()=='Darwin' else [False]):
        command=['ffmpeg','-nostdin','-y','-v','error']
        if hw:
            command+=['-hwaccel','videotoolbox']
        command+=['-i',str(base/'full.mp4'),'-vf',f'ass={name}.ass','-enc_time_base:v','1:60000','-fps_mode','passthrough']
        command+=(['-c:v','h264_videotoolbox','-b:v','7800k'] if hw else ['-c:v','libx264','-crf','18','-preset','veryfast'])
        command+=['-c:a','copy','-movflags','+faststart','-progress','pipe:1',f'{name}.partial.mp4']
        with sp.Popen(command,cwd=out,stdout=sp.PIPE,text=True) as proc:
            for line in proc.stdout:
                if line.startswith('frame='):
                    update(min(.999,int(line.split('=')[1])/meta['frames']))
        if not proc.returncode:
            break
    else:
        raise RuntimeError('球速版编码失败')
    (out/f'{name}.partial.mp4').replace(out/f'{name}.mp4')
    save(out/f'{name}.json',dict(meta,method=d['speedMethod'],estimates=sum(z.get('speed') is not None for z in d['shots'])))
    update(1)
    return f'{name}.mp4'

def fastest(p, update=print):
    """Keep preparation and recovery; merge overlapping windows in source order."""
    from tempfile import TemporaryDirectory
    from bisect import bisect_left
    from export import render, av
    d=read(p/'match.json')
    rows=sorted([z for z in d['shots'] if z.get('speed') is not None],
                key=lambda z:-z['speed'])[:10]
    if not rows:
        raise ValueError('没有可估算的球速')
    ts=read(p/'pts.json')
    cuts=[]
    for z in sorted(rows,key=lambda z:z['time']):
        lo=max(0,z['time']-1.05)
        hi=min(ts[-1],max(z['time']+1.65,z['bounce']['time']+1.15))
        if cuts and lo <= cuts[-1][1]+.22:
            cuts[-1][1]=max(hi,cuts[-1][1])
        else:
            cuts.append([lo,hi])
    shifted=[]
    offset=0.
    for lo,hi in cuts:
        start,stop=ts[bisect_left(ts,lo)],ts[bisect_left(ts,hi)]
        for z in rows:
            if start<=z['time']<stop:
                shifted.append(dict(z,time=z['time']-start+offset,end=min(stop,z['end'])-start+offset))
        offset+=stop-start
    with TemporaryDirectory(dir=p) as scratch:
        base=Path(scratch)
        for hw in ([True,False] if platform.system()=='Darwin' else [False]):
            try:
                render(p,'full',lambda f:update(f*.65),hw=hw,limit=cuts,output_dir=base)
                break
            except av.error.FFmpegError:
                if not hw:
                    raise
        return burn(p,lambda f:update(.65+.35*f),base,'fastest',shifted)

if __name__=='__main__':
    print(burn(Path(sys.argv[1])))
