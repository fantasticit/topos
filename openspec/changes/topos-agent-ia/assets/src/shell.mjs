export const CSS = `
:root{
  --background:240 6% 95%;--foreground:240 6% 11%;--muted:240 6% 91%;--accent:240 6% 11%;
  --card:0 0% 100%;--border:240 6% 88%;--subtle:240 4% 46%;--sidebar:240 6% 95%;
  --hover:hsl(0 0% 0% / .04);--active:hsl(0 0% 0% / .08);--blue:211 100% 45%;
}
html[data-scheme='dark']{
  --background:0 0% 0%;--foreground:240 6% 96%;--muted:240 6% 15%;--accent:240 6% 96%;
  --card:240 6% 11%;--border:240 6% 20%;--subtle:240 5% 62%;--sidebar:240 6% 11%;
  --hover:hsl(0 0% 100% / .06);--active:hsl(0 0% 100% / .14);--blue:211 100% 64%;
}
*{box-sizing:border-box;margin:0;padding:0}
body{background:hsl(var(--background));color:hsl(var(--foreground));
  font:13px/1.5 -apple-system,"PingFang SC","Helvetica Neue",sans-serif;padding:20px}
.caption{font-size:12px;color:hsl(var(--subtle));margin:0 0 8px}
.meta{font-size:11px;color:hsl(var(--subtle));margin-top:14px;border-top:1px solid hsl(var(--border));padding-top:8px}
h1.t{font-size:15px;font-weight:650;margin-bottom:4px}
.row{display:flex;gap:18px;align-items:flex-start}
.col{flex:1;min-width:0}
.frame{background:hsl(var(--card));border:1px solid hsl(var(--border));border-radius:10px;overflow:hidden}
.pill{display:inline-block;white-space:nowrap;font-size:10px;padding:1px 7px;border-radius:999px;border:1px solid hsl(var(--border));color:hsl(var(--subtle));vertical-align:middle}
.pill.new{border-color:hsl(var(--blue));color:hsl(var(--blue))}
.pill.gone{text-decoration:line-through;opacity:.55}
/* sidebar */
.sb{width:198px;background:hsl(var(--sidebar));border-right:1px solid hsl(var(--border));padding:10px 8px;flex:0 0 auto}
.sb .brand{font-weight:650;font-size:13px;padding:4px 8px 12px}
.sb .navlabel{font-size:10px;color:hsl(var(--subtle));padding:10px 8px 4px}
.nav{display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:7px;font-size:12px;white-space:nowrap}
.nav .ico{width:14px;height:14px;border-radius:4px;border:1.4px solid currentColor;opacity:.75;flex:0 0 auto}
.nav.on{background:hsl(var(--active));font-weight:600}
.nav.dim{opacity:.5}
.nav.strike span{text-decoration:line-through;opacity:.6}
/* tabs */
.tabs{display:flex;gap:2px;border-bottom:1px solid hsl(var(--border));padding:0 14px}
.tab{padding:9px 12px;font-size:12px;color:hsl(var(--subtle));border-bottom:2px solid transparent}
.tab.on{color:hsl(var(--foreground));font-weight:600;border-bottom-color:hsl(var(--accent))}
.body{padding:14px}
/* generic card grid */
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.card{border:1px solid hsl(var(--border));border-radius:8px;padding:10px;background:hsl(var(--card))}
.card b{display:block;font-size:12px;font-weight:600;margin-bottom:3px}
.card small{color:hsl(var(--subtle));font-size:11px;line-height:1.45;display:block}
.btn{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;padding:5px 11px;border-radius:7px;border:1px solid hsl(var(--border));background:hsl(var(--card))}
.btn.pri{background:hsl(var(--accent));color:hsl(var(--card));border-color:hsl(var(--accent));font-weight:600}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}
.head h2{font-size:15px;font-weight:650}
.head p{font-size:11.5px;color:hsl(var(--subtle));margin-top:3px}
.acts{display:flex;gap:7px;flex:0 0 auto}
.teamrow{display:flex;align-items:center;gap:10px;border:1px solid hsl(var(--border));border-radius:9px;padding:10px 11px;margin-bottom:7px}
.av{width:28px;height:28px;border-radius:8px;background:hsl(var(--muted));flex:0 0 auto}
.avs{display:flex;gap:-4px}
.avs span{width:18px;height:18px;border-radius:50%;background:hsl(var(--muted));border:1.5px solid hsl(var(--card));margin-left:-5px;display:inline-block}
.avs span:first-child{margin-left:0}
.teamrow .txt{flex:1;min-width:0}
.teamrow strong{font-size:12.5px;font-weight:600}
.teamrow .sub{font-size:11px;color:hsl(var(--subtle));margin-top:2px}
.more{width:22px;height:22px;border-radius:6px;border:1px solid hsl(var(--border));display:grid;place-items:center;font-size:12px;color:hsl(var(--subtle));flex:0 0 auto}
.slot{border:1px dashed hsl(var(--border));border-radius:7px;padding:8px 10px;color:hsl(var(--subtle));font-size:11px}
label.f{display:block;margin-bottom:10px}
label.f .k{font-size:11.5px;margin-bottom:4px;display:block}
.inp{border:1px solid hsl(var(--border));border-radius:7px;padding:6px 9px;font-size:11.5px;background:hsl(var(--card));color:hsl(var(--subtle))}
.inp.ta{height:52px}
.tag{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:5px;background:hsl(var(--muted));margin-right:5px}
.note{font-size:11px;color:hsl(var(--subtle));margin-top:6px}
.arrow{align-self:center;font-size:18px;color:hsl(var(--subtle));flex:0 0 auto;padding-top:60px}
`;

export function page(title, bodyHtml, meta) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title>
<style>${CSS}</style></head><body><h1 class="t">${title}</h1>${bodyHtml}
<div class="meta">${meta}</div></body></html>`;
}
