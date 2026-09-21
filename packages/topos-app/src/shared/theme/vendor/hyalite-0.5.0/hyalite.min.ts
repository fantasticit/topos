/* eslint-disable */
// @ts-nocheck -- 冻结的第三方 JavaScript 快照；类型契约由 glass-runtime.ts 维护。
export {};
/*! Hyalite v0.5.0 | MIT License | Copyright (c) 2026 VII-Cae | https://github.com/VII-Cae/hyalite--liquid-glass *//*!
 * hyalite v0.5.0 — real refraction "liquid glass" for the web.
 * https://github.com/VII-Cae/hyalite--liquid-glass · MIT © 2026 VII-Cae
 *
 * How it works
 *   The element is treated as a slab of glass with a bevelled edge. For its exact size and corner
 *   radii we compute a displacement map (R = x offset, G = y offset, B = a signed edge profile),
 *   feed it to an SVG filter, and let the browser bend whatever is *behind* the element through
 *   `backdrop-filter: url(#…)`. The centre stays clear; the edge pulls the world inward, darkens
 *   where it magnifies, and catches a line of light along the rim. Only Chromium runs SVG backdrop
 *   filters; everywhere else the CSS fallback in `var(--hyalite, blur(6px))` takes over — and the
 *   rim, which is CSS, still shows up.
 *
 * Usage
 *   CSS:  .glass {
 *           backdrop-filter: var(--hyalite, blur(6px));
 *           -webkit-backdrop-filter: var(--hyalite, blur(6px));
 *           box-shadow: var(--hyalite-edge, none);      ← the sharp rim, see `edge`
 *         }
 *   JS:   const w = Hyalite.watch(document.body, '.glass', { bevel: 24, thickness: 40 });  w.stop()
 *         Hyalite.attach(el, opts) / Hyalite.detach(el) / Hyalite.refresh(el)
 *         Hyalite.setOpts({ blur: 1 })      // retune everything, returns a Promise (a newer call cancels an older one)
 *         Hyalite.info()                    // geometry, both map URLs, and the sampled edge profile of the last build
 *         Hyalite.supported()               // true only where SVG backdrop filters really render (Chromium)
 *         Hyalite.force(true|false|null)    // override that verdict; null goes back to sniffing
 *
 * Options (all clamped to sane ranges)
 *   bevel        width of the bent zone along the edge, px. Clamped to half the short side — *not*
 *                to the corner radius any more, so a circle can bend all the way to its centre
 *   thickness    glass thickness, px — drives how far the edge pulls the backdrop inward
 *   slope        cap on how fast the displacement decays, px/px. At 1 the sampling point stands
 *                still (infinite stretch); above it the field *folds* — the same backdrop shows up
 *                twice and the rim fills with the liquid swirls Apple's glass has. Folding also
 *                rules out the two-pass anti-staircase (see `smooth`), so it wants blur and
 *                dispersion to cover for it, and a bevel narrow enough to keep the mess contained
 *   shape        'circle' | 'squircle' | 'lip' — the bevel's cross-section. squircle meets the slab
 *                more gently than a quarter circle; lip is raised at the rim and dipped behind it,
 *                which reverses the tilt in the middle and adds a second pair of light/dark bands
 *   blur         frost in the centre, px (feGaussianBlur stdDeviation)
 *   dispersion   chromatic aberration in *pixels* of channel separation — a material constant of the
 *                glass, unrelated to how strong the lens is. `0` is a single pass and cheaper
 *   shade        how much the edge darkens, 0–2. Two things at once, in the ratio they were tuned:
 *                the caustic (the edge magnifies the backdrop, so its energy is spread thin) and
 *                the Fresnel transmission loss. `0` leaves the refraction unshaded
 *   rim          how much light the edge sends back, 0–4. A wide Fresnel sheen plus a tight
 *                specular line, again in a fixed ratio. This is *inside* the filter — for the
 *                pixel-sharp outer line see `edge`
 *   edgeW        px — how far in the shading and the sheen reach. Absolute on purpose: the bright
 *                line and the dark hairline under it are a pixel or two of real glass whatever the
 *                bevel is, and scaling them with the bevel turns a wide rim into a grey band
 *   sat          saturation inside the bevel ring, 0–3. Folding plus dispersion muddies the colour
 *                along the rim; below 1 cleans it up. The centre is never touched. 1 = off (and the
 *                seven filter nodes it costs are skipped)
 *   edge         strength of the CSS rim written to `--hyalite-edge`, 0–2. Inset shadows on the
 *                element itself, so they stay crisp where a filter-drawn line would not — and they
 *                work in browsers that get no refraction at all. `0` writes `none`
 *   light        light direction in degrees: 0 = straight above, positive = clockwise
 *   smooth       px — blur that hides Chromium's nearest-neighbour staircase along the rim (rule 4).
 *                Only the bevel ring sees it, never the centre. Ignored when the field folds
 *                (`slope` > 1), where no two-pass split exists. `0` = one pass, no hiding
 *   materialize  ms — on attach, ramp displacement, shade and rim from 0 (Apple's "materialize")
 *   settle       ms — coalesce resizes: rebuild once, `settle` ms after the last size change. Until
 *                then the browser stretches the current map over the new box (the filter region
 *                follows the element), so the glass never drops out. 0 = live: the first change of a
 *                burst rebuilds before that frame paints, then at most one rebuild per 90 ms while
 *                the size keeps moving, and a last one once it stops. Live is right for anything that
 *                grows in steps (a chat bubble); `settle` is for a box someone is dragging
 *   self         true when the element uses `filter:` on itself instead of `backdrop-filter`
 *                (displacement only: no blur, no dispersion, no shading — see notes)
 *   onBuild(info) called after every *map* build (a filter rebuilt from a cached map does not build one)
 *
 * Rules learned the hard way (each one leaves a visible artifact if broken)
 *   1. Past a decay slope of 1 the displacement folds. Until 0.4.0 that was forbidden; it is now an
 *      option, because folding is where the liquid look comes from. It is still a cliff: the folded
 *      zone has infinite stretch, so keep it inside a narrow bevel and cover it.
 *   2. Direction is taken from a larger rounded rect (radius + bevel), so the turn from "pull down"
 *      to "pull right" is spread along a longer arc — otherwise corners look like a ridge. That
 *      widened radius is capped at *half the short side*: past it makeSDF's rounded-rect formula
 *      stops holding (W/2 − R goes negative) and the gradient flips sign across the axes. A circle
 *      sits exactly at the limit — before 0.3.1 it rendered with a cross-shaped seam.
 *   3. Geometry scales, optics does not. The bevel and the displacement are proportions of the
 *      element; the dispersion, the bright line and the dark band under it are fixed pixel counts.
 *      Mixing the two is what turns a thick lens into a radial rainbow and a wide rim into grey mud.
 *   4. Chromium samples the bent picture nearest-neighbour: Skia's displacement effect is pinned to
 *      kNearest (skbug.com/40045448), so a 6.7× stretch at the rim copies every source pixel into a
 *      6.7px block and any hard edge behind the glass turns into stairs. Where the field does not
 *      fold it is split into two displacement passes of equal stretch that compose *exactly* to the
 *      one-pass field (the inner table is the inverse of the outer one, not a halving), with a
 *      `smooth`-px blur between them masked to the bevel ring. The centre is untouched.
 *   5. The filter chain interpolates in sRGB, so a linear-light ratio has to be re-encoded before it
 *      is multiplied in. Skipping that (^1/2.2) turns a caustic gain of 0.15 into a near-black
 *      outline instead of a shade.
 *   6. Never leave the glass on a resize. Until 0.4.0 the filter region was pinned to the size the
 *      map was built for, so the moment a chat bubble grew a line Chromium painted it unfiltered,
 *      and the "settle" mode papered over that with a plain blur plus a ramp back — which is a
 *      lens → frost → lens flicker at every pause in a streaming reply. The region is now the
 *      element's own box (objectBoundingBox), so between rebuilds the old map is merely stretched,
 *      and the rebuild itself is a single-frame swap: a freshly built filter renders correctly on
 *      its first frame, verified frame by frame.
 *   7. Pin the blurred backdrop opaque before the dispersion sum. The backdrop a reference filter
 *      receives ends at the element's box, so the blur fades the outermost rows to partial alpha,
 *      and summing three premultiplied channel passes there clamps the alpha while tripling the
 *      colour — a white hairline along the rim on the frames where the rim still samples its own
 *      boundary (the start of a materialize ramp). One feColorMatrix that sets alpha to 1 keeps the
 *      blurred colour and drops the fade; not applied in `self` mode, where the source is meant to
 *      be translucent.
 *
 * Caching, in two levels
 *   A *map* depends on geometry + bevel + thickness + slope + shape + shade + rim + edgeW + light;
 *   a *filter* adds blur, dispersion, smooth and self. A map build always produces both PNGs (outer
 *   and inner), so `smooth` can be toggled without a rebuild. So `setOpts({ blur })` rebuilds a
 *   handful of DOM nodes and reuses every map. Map sizes are bucketed (≤ 2 % per side; elements up
 *   to QZ_MIN px stay exact) so a column of chat bubbles a few pixels apart shares one map. The
 *   radii are deliberately *not* rescaled to match — that would put the element's own width back
 *   into the key and defeat the bucket; feImage squeezes the map by up to 2 % instead, which pulls
 *   the outline in by under half a pixel at ordinary radii. Maps whose last user went away stay
 *   warm (MAX_IDLE_MAPS of them), then go oldest-first.
 *
 * Notes
 *   · The materialize ramp runs on a private clone of the shared filter, so animating one element
 *     never touches another.
 *   · `self` mode exists because the 3-pass dispersion sum is only valid for opaque sources.
 *     On a translucent layer alpha is added three times and clamped, which darkens the colour.
 *   · `--hyalite` and `--hyalite-edge` are inherited custom properties: consume them only on the
 *     attached element.
 *   · Maps for large elements are downsampled (MAX_MAP_PX); the field is smooth, feImage stretches
 *     it back without visible loss. With four equal corners only one quadrant is computed and the
 *     other three are mirrored — the lit half of the edge profile is not symmetric, but recovering
 *     it costs one dot product.
 *   · Sizes come from offsetWidth/Height (layout box, transform-proof). Corner radii follow the CSS
 *     overlap rule — one shared shrink factor, not a per-corner clamp — so a 320×40 card with
 *     `border-radius: 24px 24px 0 0` really gets 24px corners. Elliptical radii use their horizontal
 *     value; % radii resolve against the shorter side.
 *   · Nothing is written to `--hyalite` when unsupported, so the CSS fallback wins. Firefox renders
 *     the element unfiltered for SVG backdrop filters; Safari keeps the blur only (a WebKit
 *     implementation is in review). When it ships, `Hyalite.force(true)` or
 *     `<html data-hyalite="force">` turns the engine on without editing this file.
 *   · Respects prefers-reduced-motion (no ramps).
 *   · feImage uses a data: URL — a strict CSP needs `img-src data:`.
 */(function(ht){"use strict";if(ht.Hyalite)return;const B="--hyalite",ut="--hyalite-edge",dt=1.5,D={bevel:37,thickness:59,slope:2.7,shape:"squircle",blur:1,dispersion:1.6,shade:.46,rim:1.76,edgeW:8,sat:.86,edge:.32,light:-140,smooth:1,materialize:0,settle:0,self:!1},ft={bevel:[1,400],thickness:[0,400],slope:[.2,4],blur:[0,64],dispersion:[0,8],shade:[0,2],rim:[0,4],edgeW:[.5,64],sat:[0,3],edge:[0,2],light:[-180,180],smooth:[0,4],materialize:[0,1e4],settle:[0,1e4]},Et=["circle","squircle","lip"],Bt=.5/.46,Dt=.4/1.76,Tt=44,Pt=.3,qt=.3,Ot=90,Lt=32e4,mt=1.02,jt=64,Nt=Math.log(mt),Vt=24;let G=null,Mt=0,gt=0,W=null;const T=new Map,z=new Map,P=new Map,C=new Map,I=new Set,Wt=e=>{const t=e*Math.PI/180;return[Math.sin(t),-Math.cos(t)]},yt=e=>e<=jt?e:Math.max(e,Math.ceil(Math.pow(mt,Math.ceil(Math.log(e)/Nt-1e-9))));function nt(e){const t=Object.assign({},e);for(const r in ft)if(r in t){const n=+t[r],o=ft[r];t[r]=Number.isFinite(n)?Math.min(o[1],Math.max(o[0],n)):D[r]}return"self"in t&&(t.self=!!t.self),"shape"in t&&Et.indexOf(t.shape)<0&&(t.shape=D.shape),t}function xt(){return G||(G=document.createElementNS("http://www.w3.org/2000/svg","svg"),G.setAttribute("aria-hidden","true"),G.style.cssText="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none",document.body.appendChild(G),G)}function Ct(e,t,r){const n=e/2,o=t/2;return(s,a)=>{const i=s-n,c=a-o,h=i<0?c<0?r[0]:r[3]:c<0?r[1]:r[2],k=Math.abs(i)-(e/2-h),M=Math.abs(c)-(t/2-h),f=Math.max(k,0),x=Math.max(M,0);return Math.min(Math.max(k,M),0)+Math.hypot(f,x)-h}}const rt=e=>Math.sqrt(Math.max(0,1-(1-e)*(1-e))),zt=e=>Math.pow(Math.max(0,1-Math.pow(1-e,4)),.25);function Ut(e){return e!=="lip"?e==="squircle"?zt:rt:t=>rt(t)+Pt*Math.pow(Math.sin(Math.PI*t),2)*Math.cos(Math.PI*t)}function bt(e){e=Math.abs(e);const t=Math.sin(e)/dt;if(t>=1)return 1;if(e<1e-4)return .04;const r=Math.asin(t),n=Math.sin(e-r)/Math.sin(e+r),o=Math.tan(e-r)/Math.tan(e+r);return Math.min(1,(n*n+o*o)/2)}function wt(e,t,r,n){const o=Math.min(1,Math.max(0,e/t)),s=.001,a=Math.min(1,o+s),i=Math.max(0,o-s),c=Math.atan((n(a)-n(i))/(a-i)),h=Math.sign(c)*Math.asin(Math.min(1,Math.sin(Math.abs(c))/dt));return{disp:(r+t*rt(o))*Math.tan(c-h),alpha:c}}function Ht(e,t,r,n){const o=Math.max(1,Math.min(n.bevel,Math.floor(Math.min(e,t)/2)-1)),s=Ut(n.shape),a=.25,i=Math.ceil(o/a),c=new Float64Array(i+1);c[i]=0;for(let l=i-1;l>=0;l--)c[l]=Math.min(wt(l*a,o,n.thickness,s).disp,c[l+1]+n.slope*a);const h=Math.max(...Array.from(c,Math.abs),1e-6),k=(l,d)=>{const m=Math.min(i-1e-6,Math.max(0,d)/a),g=Math.floor(m),b=m-g;return l[g]*(1-b)+l[g+1]*b},M=l=>k(c,l),f=new Float64Array(i+1),x=new Float64Array(i+1);for(let l=0;l<=i;l++){const d=l*a,m=wt(d,o,n.thickness,s),g=Math.max(.02,1+(c[Math.min(i,l+1)]-c[l])/a),b=Math.pow(g,1/2.2);x[l]=b;const u=Math.exp(-2.5*d/n.edgeW),w=Math.max(0,Math.sin(m.alpha));f[l]=(bt(m.alpha)*n.rim*Dt+Math.pow(w,Tt)*n.rim-((1-b)*n.shade+bt(m.alpha)*n.shade*Bt))*u}const y=l=>k(f,l),A=n.slope<=1;let O=0;for(let l=0;l<i;l++)O=Math.max(O,(c[l]-c[l+1])/a);const L=A&&O>1e-6?(1-Math.sqrt(1-O))/O:.5,j=new Float64Array(i+1);if(A)for(let l=0;l<=i;l++){const d=l*a;let m=0,g=d<=L*h?0:o;for(let b=0;b<24&&g>m;b++){const u=(m+g)/2;u+L*M(u)<d?m=u:g=u}j[l]=(1-L)*M(g)}const st=Math.max(j[0],1e-6),ue=l=>k(j,l),de=l=>{const d=Math.floor(Math.min(i-1e-6,Math.max(0,l)/a));return Math.min(1,(j[d]-j[d+1])/a/qt)},fe=Ct(e,t,r),me=Math.min(e,t)/2-.5,K=Ct(e,t,r.map(l=>Math.min(l+o,me))),J=Math.min(1,Math.sqrt(Lt/(e*t))),$=Math.max(2,Math.round(e*J)),F=Math.max(2,Math.round(t*J)),N=document.createElement("canvas");N.width=$,N.height=F;const Q=N.getContext("2d"),Ft=Q.createImageData($,F),X=Ft.data,Rt=Q.createImageData($,F),Y=Rt.data,E=.5,Gt=Wt(n.light);let Z=0,_=0,lt=0,V=0;const tt=(l,d,m,g,b)=>{const u=(d*$+l)*4;X[u]=Math.round(128+m*Z/h*127),X[u+1]=Math.round(128+g*Z/h*127),X[u+2]=Math.round(Math.max(0,Math.min(255,128+b*127))),X[u+3]=255,Y[u]=Math.round(128+m*_/st*127),Y[u+1]=Math.round(128+g*_/st*127),Y[u+2]=Math.round(255*lt),Y[u+3]=255},et=(l,d)=>{if(V<=0)return V;const m=l*Gt[0]+d*Gt[1];return V*(Math.max(0,m)*.78+Math.max(0,-m)*.3)},ct=r[0]===r[1]&&r[1]===r[2]&&r[2]===r[3],Me=ct?Math.ceil($/2):$,ge=ct?Math.ceil(F/2):F;for(let l=0;l<ge;l++)for(let d=0;d<Me;d++){const m=(d+.5)/J,g=(l+.5)/J,b=-fe(m,g);let u=0,w=0;if(Z=0,_=0,lt=0,V=0,b<o){const v=Math.max(0,b);Z=M(v),_=A?ue(v):0,lt=A?de(v):0,V=y(v),u=(K(m+E,g)-K(m-E,g))/(2*E),w=(K(m,g+E)-K(m,g-E))/(2*E);const R=Math.hypot(u,w)||1;u/=R,w/=R}if(tt(d,l,-u,-w,et(u,w)),ct){const v=$-1-d,R=F-1-l;v!==d&&tt(v,l,u,-w,et(-u,w)),R!==l&&tt(d,R,-u,w,et(u,-w)),v!==d&&R!==l&&tt(v,R,u,w,et(-u,-w))}}Q.putImageData(Ft,0,0);const It=N.toDataURL("image/png");let pt="";return A&&(Q.putImageData(Rt,0,0),pt=N.toDataURL("image/png")),W={maxDisplacement:h,bevel:o,mapSize:[$,F],radii:r.slice(),map:It,mapInner:pt,split:L,twoPass:A,folds:n.slope>1,profile:{step:a,m:Array.from(c),edge:Array.from(f),gain:Array.from(x)}},{url:It,maxd:h,inner:{url:pt,maxd:st},split:L,twoPass:A}}const Kt="http://www.w3.org/2000/svg";function p(e,t){const r=document.createElementNS(Kt,e);for(const n in t)r.setAttribute(n,t[n]);return r}const Jt={R:"1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0",G:"0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0",B:"0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"};function Qt(e,t,r){const n=p("filter",{id:e,filterUnits:"objectBoundingBox",primitiveUnits:"userSpaceOnUse",x:0,y:0,width:1,height:1,"color-interpolation-filters":"sRGB"}),o=(f,x)=>{const y=p("feImage",{preserveAspectRatio:"none",result:x});return y.setAttribute("href",f),y.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",f),y};n.appendChild(o(t.url,"map"));const s=2*t.maxd;if(r.self)return n.appendChild(p("feDisplacementMap",{in:"SourceGraphic",in2:"map",scale:s.toFixed(2),xChannelSelector:"R",yChannelSelector:"G"})),n;n.appendChild(p("feGaussianBlur",{in:"SourceGraphic",stdDeviation:r.blur,result:"softA"})),n.appendChild(p("feColorMatrix",{in:"softA",type:"matrix",values:"1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1",result:"soft"}));let a="soft",i=s;if(t.twoPass&&r.smooth>0){n.appendChild(o(t.inner.url,"inner")),n.appendChild(p("feDisplacementMap",{in:"soft",in2:"inner",scale:(2*t.inner.maxd).toFixed(2),xChannelSelector:"R",yChannelSelector:"G",result:"bent"})),n.appendChild(p("feGaussianBlur",{in:"bent",stdDeviation:r.smooth,result:"bentSoft"})),n.appendChild(p("feColorMatrix",{in:"inner",type:"matrix",values:"0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0",result:"ring"}));const f=p("feComponentTransfer",{in:"ring",result:"ringInv"});f.appendChild(p("feFuncA",{type:"table",tableValues:"1 0"})),n.appendChild(f),n.appendChild(p("feComposite",{in:"bentSoft",in2:"ring",operator:"in",result:"ringIn"})),n.appendChild(p("feComposite",{in:"bent",in2:"ringInv",operator:"in",result:"ringOut"})),n.appendChild(p("feComposite",{in:"ringIn",in2:"ringOut",operator:"arithmetic",k1:0,k2:1,k3:1,k4:0,result:"mid"})),a="mid",i=s*t.split}if(r.dispersion>0){const f=2*r.dispersion,x={R:i-f,G:i,B:i+f};for(const y of["R","G","B"])n.appendChild(p("feDisplacementMap",{in:a,in2:"map",scale:x[y].toFixed(2),xChannelSelector:"R",yChannelSelector:"G",result:"d"+y})),n.appendChild(p("feColorMatrix",{in:"d"+y,type:"matrix",values:Jt[y],result:"c"+y}));n.appendChild(p("feComposite",{in:"cR",in2:"cG",operator:"arithmetic",k1:0,k2:1,k3:1,k4:0,result:"cRG"})),n.appendChild(p("feComposite",{in:"cRG",in2:"cB",operator:"arithmetic",k1:0,k2:1,k3:1,k4:0,result:"glass"}))}else n.appendChild(p("feDisplacementMap",{in:a,in2:"map",scale:i.toFixed(2),xChannelSelector:"R",yChannelSelector:"G",result:"glass"}));n.appendChild(p("feColorMatrix",{in:"map",type:"matrix",values:"0 0 1 0 0  0 0 1 0 0  0 0 1 0 0  0 0 0 0 1",result:"edgeRGB"}));const c=p("feComponentTransfer",{in:"edgeRGB",result:"shadeLayer"});for(const f of["R","G","B"])c.appendChild(p("feFunc"+f,{type:"table",tableValues:"0 1 1"}));n.appendChild(c),n.appendChild(p("feBlend",{in:"glass",in2:"shadeLayer",mode:"multiply",result:"shaded"}));let h="shaded";if(r.sat!==1){for(const[x,y]of[["R","1 0 0 0 0"],["G","0 1 0 0 0"]]){n.appendChild(p("feColorMatrix",{in:"map",type:"matrix",values:`0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  ${y}`,result:"rg"+x}));const A=p("feComponentTransfer",{in:"rg"+x,result:"ring"+x});A.appendChild(p("feFuncA",{type:"table",tableValues:"1 0 1"})),n.appendChild(A)}n.appendChild(p("feComposite",{in:"ringR",in2:"ringG",operator:"arithmetic",k1:0,k2:1,k3:1,k4:0,result:"ring"})),n.appendChild(p("feColorMatrix",{in:"shaded",type:"saturate",values:r.sat,result:"satd"}));const f=p("feComponentTransfer",{in:"ring",result:"ringInv"});f.appendChild(p("feFuncA",{type:"table",tableValues:"1 0"})),n.appendChild(f),n.appendChild(p("feComposite",{in:"satd",in2:"ring",operator:"in",result:"satIn"})),n.appendChild(p("feComposite",{in:"shaded",in2:"ringInv",operator:"in",result:"satOut"})),n.appendChild(p("feComposite",{in:"satIn",in2:"satOut",operator:"arithmetic",k1:0,k2:1,k3:1,k4:0,result:"glassSat"})),h="glassSat"}n.appendChild(p("feColorMatrix",{in:"map",type:"matrix",values:"0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0",result:"litA"}));const k=p("feComponentTransfer",{in:"litA",result:"litHalf"});k.appendChild(p("feFuncA",{type:"table",tableValues:"0 0 1"})),n.appendChild(k);const M=p("feComponentTransfer",{in:"litHalf",result:"litLayer"});return M.appendChild(p("feFuncA",{type:"linear",slope:1,intercept:0})),n.appendChild(M),n.appendChild(p("feComposite",{in:"litLayer",in2:h,operator:"over"})),n}function Xt(e){const t=e.edge;if(t<=0)return"none";const r=e.light*Math.PI/180,n=Math.sin(r).toFixed(2),o=(-Math.cos(r)).toFixed(2);return[`inset 0 0 0 .5px rgba(255,255,255,${(.72*t).toFixed(3)})`,`inset ${n}px ${o}px 0 .5px rgba(255,255,255,${(.55*t).toFixed(3)})`,`inset 0 0 0 1.5px rgba(0,0,0,${(.16*t).toFixed(3)})`,`inset 0 0 6px 2px rgba(255,255,255,${(.07*t).toFixed(3)})`].join(",")}function Yt(e,t,r){const n=getComputedStyle(e),o=i=>{const c=String(i).trim().split(/\s+/)[0]||"0",h=parseFloat(c);return Number.isFinite(h)?Math.max(0,c.endsWith("%")?h/100*Math.min(t,r):h):0},s=[n.borderTopLeftRadius,n.borderTopRightRadius,n.borderBottomRightRadius,n.borderBottomLeftRadius].map(o);let a=1;for(const[i,c]of[[t,s[0]+s[1]],[r,s[1]+s[2]],[t,s[2]+s[3]],[r,s[3]+s[0]]])c>i&&(a=Math.min(a,i/c));return a<1?s.map(i=>i*a):s}function kt(e){let t=e.offsetWidth,r=e.offsetHeight;if(!t||!r){const n=e.getBoundingClientRect();t=n.width,r=n.height}return[Math.round(t),Math.round(r)]}function Zt(e,t,r,n){const o=yt(e),s=yt(t),a=r.map(h=>+h.toFixed(2)),i=`${o}x${s}|${a.join(",")}|${n.bevel}|${n.thickness}|${n.slope}|${n.shape}|${n.shade}|${n.rim}|${n.edgeW}|${n.light}`;let c=z.get(i);return c?P.delete(i):(c=Ht(o,s,a,n),c.refs=0,c.key=i,z.set(i,c),W.radii=r.slice(),typeof n.onBuild=="function"&&n.onBuild(W)),c.refs++,c}function _t(e){const t=z.get(e);if(!(!t||--t.refs>0)){P.set(e,t);for(const r of P.keys()){if(P.size<=Vt)break;P.delete(r),z.delete(r)}}}function te(e,t,r,n,o){let s=T.get(e);if(!s){const a="hyalite-"+ ++Mt,i=Zt(t,r,n,o);s={id:a,refs:0,el:Qt(a,i,o),mapKey:i.key},xt().appendChild(s.el),T.set(e,s)}return s.refs++,s}function at(e){const t=T.get(e);t&&--t.refs<=0&&(t.el.remove(),T.delete(e),_t(t.mapKey))}const ee=(e,t)=>e.style.setProperty(B,t.opts.self?"none":`blur(${t.opts.blur}px)`),ne=()=>{try{return matchMedia("(prefers-reduced-motion: reduce)").matches}catch{return!1}};function q(e,t){const r=C.get(e);if(!r)return;const[n,o]=kt(e);if(n<4||o<4)return;const s=Yt(e,n,o),a=r.opts,i=`${n}x${o}|${s.join(",")}|${a.bevel}|${a.thickness}|${a.slope}|${a.shape}|${a.shade}|${a.rim}|${a.edgeW}|${a.sat}|${a.blur}|${a.dispersion}|${a.light}|${a.smooth}|${a.self?"self":"back"}`;r.w=n,r.h=o;let c;i===r.key?c=T.get(i):(c=te(i,n,o,s,a),r.key&&at(r.key),r.key=i),c&&(e.style.setProperty(ut,a.self?"none":Xt(a)),t>0&&!ne()?re(e,r,c,t):e.style.setProperty(B,`url(#${c.id})`))}function re(e,t,r,n){const o=r.el.cloneNode(!0);o.id=`${r.id}-m${++Mt}`;const s=Array.from(o.querySelectorAll("feDisplacementMap")).map(M=>({n:M,s:+M.getAttribute("scale")})),a=o.querySelector('[result="litLayer"] feFuncA'),i=Array.from(o.querySelectorAll('[result="shadeLayer"] > *'));s.forEach(({n:M})=>M.setAttribute("scale","0")),a&&a.setAttribute("slope","0"),i.forEach(M=>M.setAttribute("tableValues","1 1 1")),xt().appendChild(o),e.style.setProperty(B,`url(#${o.id})`);const c=t.key;let h=-1;const k=M=>{if(C.get(e)!==t||t.key!==c){o.remove();return}h<0&&(h=M);const f=Math.min(1,(M-h)/n),x=1-Math.pow(1-f,3);s.forEach(({n:y,s:A})=>y.setAttribute("scale",(A*x).toFixed(2))),a&&a.setAttribute("slope",x.toFixed(3)),i.forEach(y=>y.setAttribute("tableValues",`${(1-x).toFixed(3)} 1 1`)),f<1?requestAnimationFrame(k):(e.style.setProperty(B,`url(#${r.id})`),o.remove())};requestAnimationFrame(k)}function ae(e){const t=C.get(e);if(!t)return;const[r,n]=kt(e);r===t.w&&n===t.h||(t.opts.settle>0?(clearTimeout(t.timer),t.timer=setTimeout(()=>{t.timer=0,q(e,0)},t.opts.settle)):At(e))}function At(e){const t=C.get(e);if(!t)return;if(t.timer){t.pending=!0;return}const r=Math.max(0,Ot-(performance.now()-(t.last||0))),n=()=>{t.timer=0,t.last=performance.now(),q(e,0),t.pending&&(t.pending=!1,At(e))};if(r===0)return n();t.timer=setTimeout(n,r)}function U(e,t,r){if(C.has(e)||!it())return;const n={key:"",opts:nt(Object.assign({},D,t||{})),ro:null,timer:0,pending:!1,last:0,w:0,h:0,watcher:r||null};C.set(e,n),q(e,n.opts.materialize),n.ro=new ResizeObserver(()=>ae(e)),n.ro.observe(e)}function H(e){const t=C.get(e);t&&(t.ro&&t.ro.disconnect(),t.timer&&clearTimeout(t.timer),t.key&&at(t.key),e.style.removeProperty(B),e.style.removeProperty(ut),C.delete(e))}function oe(e){const t=C.get(e);if(!t)return;const r=t.key;t.key="",t.w=t.h=0,q(e,0),r&&at(r),t.key||ee(e,t)}function ie(e){if(!e.isConnected)return null;for(const t of I)if(t.container.contains(e)&&e.matches(t.selector))return t;return null}function vt(e){const t=C.get(e);if(t&&!t.watcher)return;const r=ie(e);if(!r){t&&H(e);return}if(!t){U(e,r.opts,r);return}t.watcher!==r&&(H(e),U(e,r.opts,r))}function se(e,t,r){const n={container:e,selector:t,opts:nt(Object.assign({},D,r||{})),mo:null},o=s=>{const a=[];return s.nodeType!==1||(s.matches(t)&&a.push(s),a.push(...s.querySelectorAll(t))),a};return n.mo=new MutationObserver(s=>{const a=new Set;for(const i of s){if(i.type==="attributes"){a.add(i.target);continue}i.addedNodes.forEach(c=>o(c).forEach(h=>a.add(h))),i.removedNodes.forEach(c=>o(c).forEach(h=>a.add(h)))}a.forEach(vt)}),n.mo.observe(e,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["class"]}),I.add(n),e.querySelectorAll(t).forEach(s=>{C.has(s)||U(s,n.opts,n)}),{stop:()=>$t(n)}}function $t(e){I.has(e)&&(e.mo.disconnect(),I.delete(e),Array.from(C.entries()).filter(([,t])=>t.watcher===e).forEach(([t])=>{H(t),vt(t)}))}function le(){Array.from(I).forEach($t)}function ce(e){const t=nt(e||{});I.forEach(o=>Object.assign(o.opts,t));const r=Array.from(C.keys());r.forEach(o=>Object.assign(C.get(o).opts,t));const n=++gt;return new Promise(o=>{let s=0;const a=()=>{if(n!==gt)return o();const i=performance.now();for(;s<r.length&&performance.now()-i<8;)q(r[s++],0);s<r.length?requestAnimationFrame(a):o()};a()})}const pe=()=>W;let S=null,ot=null;const it=()=>{if(ot!==null)return ot;if(S!==null)return S;try{const e=document.documentElement.getAttribute("data-hyalite");if(e==="force"||e==="off")return S=e==="force";const t=CSS.supports("backdrop-filter","url(#x)")||CSS.supports("-webkit-backdrop-filter","url(#x)"),r=navigator.userAgentData,n=r&&r.brands?r.brands.some(o=>/Chromium/i.test(o.brand)):/Chrome\/\d+/.test(navigator.userAgent)&&/Google Inc/.test(navigator.vendor||"");S=!!(t&&n)}catch{S=!1}return S};function he(e){return ot=e==null?null:!!e,S=null,it()}const St={watch:se,unwatch:le,attach:U,detach:H,refresh:oe,setOpts:ce,info:pe,supported:it,force:he,DEFAULTS:D,version:"0.5.0"};ht.Hyalite=St,typeof module<"u"&&module.exports&&(module.exports=St)})(typeof window<"u"?window:globalThis);
