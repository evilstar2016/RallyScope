from ingest import *
import cv2 as cv,numpy as np
cv.setNumThreads(2)
def detect(net,img):
 h,w=img.shape[:2]
 net.setInput(cv.dnn.blobFromImage(img,1/255,(640,640),swapRB=True))
 r=net.forward()[0]; score=r[:,4]*r[:,5]; r=r[score>.16];score=score[score>.16]
 boxes=r[:,:4].copy();boxes[:,:2]-=boxes[:,2:]*.5
 result=[]
 for i in np.array(cv.dnn.NMSBoxes(boxes.tolist(),score.tolist(),.16,.42)).flatten():
  x,y,b,d=np.rint(boxes[i]*[w/640,h/640,w/640,h/640]).astype(int)
  if d<.039*h or y+d<h*.32 or b>d*1.55:continue
  pixel=img[max(0,y+d//5):y+d//2,max(0,x+b//4):x+3*b//4]
  if not pixel.size:continue
  color=np.median(pixel,axis=(0,1))
  result.append([int(x+b//2),int(y+d),int(d),int(b),round(float(score[i]),2),*map(int,color)])
 return result
def run(p,update=print):
 m=read(p/'meta.json');ts=timeline(p);w,h=m['w'],m['h']; step=max(1,round(len(ts)/m['duration']/5)); batch=step*160
 net=cv.dnn.readNet(str(ROOT/'person.onnx'))
 first=next((i for i in range(0,len(ts),batch) if not (p/f'people{i}.json').exists()),len(ts))
 if first==len(ts):return
 size=w*h*3
 cmd=['ffmpeg','-v','error','-threads','4','-i',m['src'],'-vf',f"trim=start_frame={first},select=not(mod(n\\,{step})),scale={w}:{h}",'-pix_fmt','bgr24','-enc_time_base','1:60000','-fps_mode','passthrough','-f','rawvideo','-']
 with sp.Popen(cmd,stdout=sp.PIPE) as proc:
  try:
   for i in range(first,len(ts),batch):
    rows=[]
    for j in range(i,min(i+batch,len(ts)),step):
     a=np.frombuffer(proc.stdout.read(size),np.uint8).reshape(h,w,3)
     if (j-i)%(step*20)==0:
      cv.imwrite(str(p/f'view{j}.jpg'),a,[cv.IMWRITE_JPEG_QUALITY,86]);update(j/len(ts))
     rows.append([j,detect(net,a)])
    save(p/f'people{i}.json',rows)
   if proc.wait():raise RuntimeError('人物解码错误')
  finally:
   if proc.poll() is None:proc.terminate()
if __name__=='__main__':run(Path(sys.argv[1]))
