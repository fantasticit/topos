"""
C8-6 成员历史卡的逐像素对照（design §23.23）：回放里封存历史卡的过程步骤块（render-c8-member-history.mjs
截的 ux-c8-member-history-impl-*.png）与 C6 S-APP-19 现状基线（ux-c6-member-cards-baseline-*.png）里每一张
成员卡的导轨，逐行（24px 一行，±3px 内找对齐）比对。需要 Pillow 与 numpy：
  python3 compare-c8-member-history.py
步骤块的位置（BOX）是实现页里 [data-presentation-block="steps"] 的边框，宽度取与基线导轨相同的那一段。
"""
import json,sys
from PIL import Image
import numpy as np
def load(f): return np.asarray(Image.open(f).convert('RGB')).astype(int)
# 基线里三条导轨的左上角（与 compare-c8-member-trail.py 找到的同一组位置）。
BASE_AT = {False: [(207,230),(207,393),(207,695)], True: [(102,226),(102,460),(102,967)]}
BOX = {False: [[219,182,854,71],[219,295,854,24],[219,527,854,24]], True: [[114,178,216,143],[114,362,216,48],[114,744,216,24]]}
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
    base=load(f'ux-c6-member-cards-baseline-{tag}.png'); impl=load(f'ux-c8-member-history-impl-{tag}.png')
    gb=base.mean(axis=2); gi=impl.mean(axis=2)
    lines=[]
    for box, anchor in zip(BOX[narrow], BASE_AT[narrow]):
        x,y,w,h=box
        ox,oy=anchor[0]-x, anchor[1]-y
        for ly in range(y, y+h, 24):
            lh=min(24, y+h-ly)
            t=gi[ly:ly+lh, x:x+w]
            s,bx,by=search(gb,t,x+ox,ly+oy,3)
            b=base[by:by+lh,bx:bx+w]; i=impl[ly:ly+lh,x:x+w]
            # 历史卡画在转录底上、成员卡画在卡面上：两边各减去自己的底色，只比字迹（墨色）。
            def ink(a):
                flat=a.reshape(-1,3); vals,counts=np.unique(flat,axis=0,return_counts=True); bg=vals[counts.argmax()]
                return np.abs(a-bg)
            d=np.abs(ink(b)-ink(i)).max(axis=2)
            lines.append({'implY':ly,'baseAt':[int(bx),int(by)],'pixels':int(w*lh),'over16':int((d>16).sum()),'over64':int((d>64).sum()),'max':int(d.max())})
    tot=sum(l['pixels'] for l in lines)
    out[tag]={'lines':lines,'pixels':tot,'over16':sum(l['over16'] for l in lines),'over64':sum(l['over64'] for l in lines),'max':max(l['max'] for l in lines)}
for k,v in out.items():
    print(k, 'pixels',v['pixels'],'>16',v['over16'],'>64',v['over64'],'max',v['max'])
    for l in v['lines']: print('   ',l)
