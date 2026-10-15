"""
C8-6 执行导轨 B1 的逐像素对照（design §23.23）：实现真身（render-c8-member-trail.mjs 截的
ux-c8-member-trail-impl-*.png）与 C6 S-APP-19 现状基线（ux-c6-member-cards-baseline-*.png）里
每一张成员卡的导轨，逐行（24px 一行，±3px 内找对齐）比对。需要 Pillow 与 numpy：
  python3 compare-c8-member-trail.py
导轨块的位置（BOX）是实现页里 [data-member-trail-rows] 的边框（宽屏 880、窄窗口 242 视口）。
"""
import json,sys
from PIL import Image
import numpy as np
def load(f): return np.asarray(Image.open(f).convert('RGB')).astype(int)
BOX = {False: [[13,71,854,71],[13,234,854,24],[13,536,854,24]], True: [[13,71,216,143],[13,305,216,48],[13,812,216,24]]}
def search(g,t,cx,cy,r):
    h,w=t.shape; best=None
    for by in range(cy-r,cy+r+1):
        for bx in range(cx-r,cx+r+1):
            if by<0 or bx<0 or by+h>g.shape[0] or bx+w>g.shape[1]: continue
            s=np.abs(g[by:by+h,bx:bx+w]-t).mean()
            if best is None or s<best[0]: best=(s,bx,by)
    return best
def globaloff(gb,gi,box):
    x,y,w,h=box; t=gi[y:y+16,x:x+w]
    best=None
    for by in range(0,gb.shape[0]-16):
        for bx in range(0,gb.shape[1]-w+1,1):
            s=np.abs(gb[by:by+16:2,bx:bx+w:4]-t[::2,::4]).mean()
            if best is None or s<best[0]: best=(s,bx,by)
    return best[1]-x, best[2]-y
out={}
for scheme in ['light','dark']:
  for narrow in [False,True]:
    tag=('narrow-' if narrow else '')+scheme
    base=load(f'ux-c6-member-cards-baseline-{tag}.png'); impl=load(f'ux-c8-member-trail-impl-{tag}.png')
    gb=base.mean(axis=2); gi=impl.mean(axis=2)
    lines=[]
    for box in BOX[narrow]:
        x,y,w,h=box
        ox,oy=globaloff(gb,gi,box)
        for ly in range(y, y+h, 24):
            lh=min(24, y+h-ly)
            t=gi[ly:ly+lh, x:x+w]
            s,bx,by=search(gb,t,x+ox,ly+oy,3)
            b=base[by:by+lh,bx:bx+w]; i=impl[ly:ly+lh,x:x+w]
            d=np.abs(b-i).max(axis=2)
            lines.append({'implY':ly,'baseAt':[int(bx),int(by)],'pixels':int(w*lh),'over16':int((d>16).sum()),'over64':int((d>64).sum()),'max':int(d.max())})
    tot=sum(l['pixels'] for l in lines)
    out[tag]={'lines':lines,'pixels':tot,'over16':sum(l['over16'] for l in lines),'over64':sum(l['over64'] for l in lines),'max':max(l['max'] for l in lines)}
for k,v in out.items():
    print(k, 'pixels',v['pixels'],'>16',v['over16'],'>64',v['over64'],'max',v['max'])
    for l in v['lines']: print('   ',l)
