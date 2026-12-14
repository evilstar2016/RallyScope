from ingest import *
import numpy as np
def audio(p):
 m=read(p/'meta.json')
 if not m['sample']:return dict(wave=[],peaks=[])
 a=np.frombuffer(sp.check_output(['ffmpeg','-v','error','-i',m['src'],'-vn','-ac','1','-ar','16000','-f','f32le','-']),np.float32)
 n=160
 levels=np.sqrt(np.mean(a[:len(a)//n*n].reshape(-1,n)**2,axis=1)+1.e-11)
 peaks=np.flatnonzero((levels==np.lib.stride_tricks.sliding_window_view(np.pad(levels,5),11).max(1))&(levels>np.percentile(levels,75)))
 wave=levels[:len(levels)//5*5].reshape(-1,5).max(1)
 out=[]
 for i in peaks:
  if i<10:continue
  xx=a[i*n-160:i*n+480]
  spectrum=abs(np.fft.rfft(xx*np.hanning(len(xx))))
  freq=int(np.argmax(spectrum)*16000/len(xx));ratio=spectrum.max()/(spectrum.mean()+1e-8)
  rise=levels[i]/np.median(levels[i-9:i-2])
  if rise<2:continue
  out.append([round(i/100+m['audioOffset'],4),round(float(20*np.log10(levels[i])),1),round(float(rise),1),freq,round(float(ratio),1),'尖音候选' if freq>1300 and ratio>15 else '瞬态'])
 return dict(peaks=out,wave=(255*np.sqrt(wave/wave.max())).astype(int).tolist())
if __name__=='__main__':
 p=Path(sys.argv[1]);res=audio(p);save(p/'audio.json',res)
 print(len(res['peaks']));print(*[a for a in res['peaks'] if 35<a[0]<52],sep='\n')
