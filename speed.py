"""Single-camera estimate of mean horizontal ball speed, never racket-exit speed."""
from bisect import bisect_left
import math
import numpy as np
from tracking import warp

def camera(corners, width, height):
    # Square pixels, zero skew and centred principal point. Geometry on the
    # ground fixes two columns. The third is the vertical vanishing direction.
    G = np.linalg.inv(warp(corners))
    G /= G[2, 2]
    C = np.eye(3)
    C[:2, 2] = [width/2, height/2]
    A = np.linalg.solve(C, G)
    denominator = A[2,1]**2 - A[2,0]**2
    if abs(denominator) < 1e-9:
        return
    f2 = (A[:2,0] @ A[:2,0] - A[:2,1] @ A[:2,1])/denominator
    if not (width*.32)**2 < f2 < (width*3.0)**2:
        return
    C[0,0] = C[1,1] = math.sqrt(f2)
    A = np.linalg.solve(C, G)
    norm = np.linalg.norm(A[:,0])
    if abs(A[:,0] @ A[:,1])/norm**2 > .055:
        return
    vertical = -C @ np.cross(A[:,0], A[:,1])/norm
    P = np.column_stack((G[:,:2], vertical, G[:,2]))
    center = np.linalg.solve(P[:,:3], -P[:,3])
    if not .65 < center[2] < 15 or not np.isfinite(P).all():
        return
    return P

def intersect(P, px, axis, value):
    # Intersect camera ray with a plane of known Y (contact) or Z (bounce).
    ray = P[:2] - np.outer(px, P[2])
    a = np.vstack([ray[:,:3], np.eye(3)[axis]])
    return np.linalg.solve(a, np.r_[-ray[:,3], value])

def check_flight(P, start, end, seconds, obs, times):
    # Fit on alternating frames; score only held-out pixels. The curvature
    # and deceleration are nuisance parameters, not estimated spin/height.
    u = ((times-times[0])/seconds)[None,:,None]
    drag, curve = np.meshgrid([0,.10,.20,.30,.40],np.arange(2.,9.1,.5))
    xyz = start + (end-start) * (u + drag.reshape(-1,1,1)*u*(1-u))
    xyz[:,:,2] = (start[2]*(1-u)+end[2]*u+curve.reshape(-1,1,1)*seconds**2*u*(1-u))[:,:,0]
    projected = xyz @ P[:,:3].T + P[:,3]
    residual = np.linalg.norm(projected[:,:,:2]/projected[:,:,2:3]-obs,axis=2)
    best = np.argmin(np.median(residual[:,::2],axis=1))
    return np.percentile(residual[best,1::2], [50,90])

def calculate(z, P, ts, track, observations, scale):
    b = z.get('bounce')
    if not b:
        return '没有首落点'
    i, j = z['frame'], b['frame']
    if not z.get('pixel') or not 0 <= i < j < len(ts) or ts[j] >= z['end']:
        return '击球或落点时间无效'
    dt = ts[j]-ts[i]
    if not .30 <= dt <= 2.6:
        return '飞行时间异常'
    k = bisect_left(track, [i])
    person = min(track[max(0,k-1):k+1],key=lambda p:abs(ts[p[0]]-ts[i]),default=None)
    if person is None or abs(ts[person[0]]-ts[i])>.19:
        return '击球附近缺少球员定位'
    first = bisect_left(observations,[i])
    rows = observations[first:bisect_left(observations,[j+1])]
    if len(rows)<12 or len(rows)<(j-i+1)*.8:
        return '轨迹覆盖不足'
    times = np.array([ts[r[0]] for r in rows])
    if rows[0][0]!=i or rows[-1][0]!=j or np.diff(times).max()>.09:
        return '轨迹有缺口'
    obs = np.array([r[1:3] for r in rows])
    if np.linalg.norm(obs[-1]-b['pixel'])>8*scale or np.linalg.norm(obs[0]-z['pixel'])>6*scale:
        return '端点偏离观测'
    after = observations[ first+len(rows): first+len(rows)+8 ]
    if not any(.035<=ts[r[0]]-ts[j]<=.14 and r[2]<b['pixel'][1]-3*scale and
               abs(r[1]-b['pixel'][0])<120*scale for r in after):
        return '反弹后观测不足'
    foot = intersect(P,person[1:3],2,0)
    start = intersect(P,z['pixel'],1,foot[1])
    end = intersect(P,b['pixel'],2,.034)
    if not (-4<foot[1]<27.77 and .12<start[2]<3.5 and abs(start[0]-foot[0])<1.8):
        return '击球位置不确定'
    if not (-3<end[0]<14 and -3<end[1]<26.77 and (start[1]-11.885)*(end[1]-11.885)<0):
        return '落点或半场关系异常'
    distance = math.dist(start[:2],end[:2])
    if distance < 7:
        return '水平位移过短'
    med, p90 = check_flight(P,start,end,dt,obs,times)
    if med>10*scale or p90>22*scale:
        return '轨迹与标定不符'
    # Pixel and depth perturbations only, not a statistical confidence interval.
    offsets = np.array([[-1,-1],[-1,1],[1,-1],[1,1]])
    depths = [intersect(P,person[1:3]+off,2,0)[1] for off in offsets*5*scale]
    starts = [intersect(P,z['pixel']+off,1,y)[:2] for y in (min(depths)-1,max(depths)+1) for off in offsets*3*scale]
    ends = [intersect(P,b['pixel']+off,2,.034)[:2] for off in offsets*5*scale]
    lengths = np.linalg.norm(np.array(starts)[:,None,:]-ends,axis=2)
    delta = 2*float(np.median(np.diff(ts[i:j+1])))
    low = lengths.min()*3.6/(dt+delta)
    high = lengths.max()*3.6/(dt-delta)
    speed = distance*3.6/dt
    if not 0<low<speed<high or max(speed-low, high-speed)>.30*speed:
        return '估算范围过宽'
    z['speed'] = round(speed,1)
    z['speedInfo'] = dict(source='单机位估算',range=[math.floor(low),math.ceil(high)],
                          seconds=round(dt,6),horizontalMetres=round(distance,3),
                          observed=len(rows),frames=j-i+1,medianErrorPx=round(float(med),2),
                          p90ErrorPx=round(float(p90),2))
    return None

def attach(d,ts,tr,observations,meta,cuts=()):
    cameras = {}
    for j,corners in d['courts']:
        try:
            cameras[j] = camera(corners,meta['w'],meta['h'])
        except (np.linalg.LinAlgError,ValueError):
            cameras[j] = None
    for z in d['shots']:
        z['speed'] = None
        z.pop('speedInfo',None)
        i = z['frame']
        j = (z.get('bounce') or {}).get('frame',i)
        P = cameras.get(max((k for k in cameras if k<=i),default=None))
        if P is None:
            reason = '相机标定不足'
        elif any(i<k<=j for k in (*cameras,*cuts)):
            reason = '飞行期间机位变化'
        else:
            try:
                reason = calculate(z,P,ts,tr[z['player']],observations,meta['w']/1920)
            except (np.linalg.LinAlgError,ValueError,OverflowError,ZeroDivisionError):
                reason = '几何条件不足'
        if reason:
            z['speedInfo'] = dict(reason=reason)
    d['speedMethod'] = '击球至首落点的平均水平速度估算（km/h）'

def summary(shots):
    values = [z["speed"] for z in shots if z.get("speed") is not None]
    return [len(values), len(shots)-len(values),
            round(sum(values)/len(values),1) if values else None,
            max(values,default=None)]


def write_csv(p, d):
    import csv
    path = p/'speeds.csv'
    temp = path.with_suffix('.part')
    with temp.open('w', encoding='utf-8-sig', newline='') as f:
        out = csv.writer(f)
        out.writerow(['回合','拍','球员','标签','击球秒','落地秒','估算平均水平球速 km/h',
                      '敏感下界 km/h','敏感上界 km/h','水平位移 m','时间 s',
                      '观测帧','区间帧','检验帧中位误差 px','未估算原因'])
        rounds = {r['id']:r['number'] for r in d['rallies']}
        for z in d['shots']:
            info = z['speedInfo']
            out.writerow([rounds.get(z['rally']),z['number'],d['names'][z['player']],
                          ' / '.join(z['tags']),z['time'],(z.get('bounce') or {}).get('time'),
                          z['speed'],*info.get('range',[None,None]),
                          *[info.get(k) for k in ['horizontalMetres','seconds','observed',
                                                   'frames','medianErrorPx','reason']]])
    temp.replace(path)
