// 技能页改版 UX 初稿生成器（S-SKILL-1 v1）。
// 用法：node build-drafts.mjs  ——在本目录生成 *.html 并用无头 Chrome 渲染为 *.png。
// 配色只引用真实的 tokens.css，零颜色字面量；亮暗两档靠 <html data-scheme>。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const TOKENS = '../../../../packages/topos-app/src/shared/theme/tokens.css';
const SKILL_ASSETS = join(here, '../../../../packages/topos-skills/assets/skills');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const I = {
  dots: '<circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
  box: '<path d="M2 5l6-3 6 3v6l-6 3-6-3z"/><path d="M2 5l6 3 6-3M8 8v6"/>',
  user: '<circle cx="8" cy="5.2" r="2.6"/><path d="M3 14c0-3 2.2-4.6 5-4.6s5 1.600 5 4.600"/>',
  folder: '<path d="M2 4.500h4l1.500 1.500H14v6.500H2z"/>',
  ban: '<circle cx="8" cy="8" r="5.800"/><path d="M3.900 12.100L12.100 3.900"/>',
  trash: '<path d="M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.6 8.500h5.800l.6-8.500"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  check: '<circle cx="8" cy="8" r="5.800"/><path d="M5.300 8.200l2 2 3.400-3.800"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  chat: '<path d="M2.500 3.500h11v7h-5l-3 2.500v-2.500h-3z"/>',
};
const svg = (name, size = 14) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name]}</svg>`;

// 技能自带图标（_icon.svg）一律用自带图标；没有才用首字母色块（按名称哈希取色）。
function iconOf(name) {
  const file = join(SKILL_ASSETS, name, '_icon.svg');
  return existsSync(file)
    ? `data:image/svg+xml;base64,${readFileSync(file).toString('base64')}`
    : null;
}
const avatar = (name, tone) => {
  const icon = iconOf(name);
  return icon
    ? `<img class="av av-img" src="${icon}" alt="" aria-hidden="true">`
    : `<div class="av" style="--t:var(--tone-${tone})" aria-hidden="true">${name[0].toUpperCase()}</div>`;
};
// 技能：mock 数据。tone = hash(name) mod 8，实现时由同一个纯函数算出，此处手填以保证初稿稳定。
const SKILLS = [
  ['create-topos-plugin', '内置', '按插件规范创建、校验并打包一个新的插件。', 'blue'],
  ['humanizer', '内置', '改写文本，去掉明显的机器生成痕迹，使行文更自然。', 'violet'],
  ['minimax-docx', '内置', '创建、读取与编辑 Word 文档，保留样式与批注。', 'teal'],
  ['minimax-pdf', '内置', '读取、合并、拆分与填写 PDF 文件。', 'amber'],
  ['minimax-xlsx', '内置', '创建、分析、编辑与校验 Excel 和 CSV 表格。', 'green'],
  ['multi-search-engine', '内置', '同时调用多个搜索引擎，支持高级检索语法与时间筛选。', 'rose'],
  ['web-access', '内置', '处理全部联网操作：搜索、网页抓取与登录后的页面操作。', 'cyan'],
  ['web-scraper', '内置', '多策略抓取网页正文，自动去除导航与广告等无关内容。', 'indigo'],
  ['release-notes', '用户级', '按团队模板整理版本发布说明，并附上变更分类。', 'violet'],
  ['weekly-report', '用户级', '汇总本周工作项与对话，生成面向管理层的周报草稿。', 'teal'],
];
const ORIGIN_ICON = { 内置: 'box', 用户级: 'user', 工作区: 'folder' };

function card(s, o = {}) {
  const [name, origin, desc, tone] = s;
  const cls = [
    'card',
    o.disabled ? 'is-off' : '',
    o.hover ? 'is-hover' : '',
    o.focus ? 'is-focus' : '',
  ].join(' ');
  return `<article class="${cls}" role="listitem">
  ${avatar(name, tone)}
  <div class="tx"><b>${name}</b><span class="ds">${desc}</span>
    <span class="meta"><span class="src">${svg(ORIGIN_ICON[origin], 13)}${origin}</span>${o.disabled ? `<span class="off-tag">${svg('ban', 13)}已停用</span>` : ''}</span></div>
  <button class="more" aria-label="更多操作：${name}">${svg('dots', 16)}</button>
  ${o.menu ? menu(origin, o.disabled) : ''}
</article>`;
}
function menu(origin, disabled) {
  return `<div class="menu" role="menu">
    ${disabled ? '' : `<div class="mi">${svg('chat', 14)}用此技能新建对话</div>`}
    <div class="mi">${svg(disabled ? 'check' : 'ban', 14)}${disabled ? '启用' : '停用'}</div>
    ${origin === '内置' ? '' : `<div class="sep"></div><div class="mi danger">${svg('trash', 14)}删除…</div>`}</div>`;
}

const CSS = `
*{box-sizing:border-box}
html,body{margin:0}
body{background:hsl(var(--background));color:hsl(var(--foreground));font:13px/1.5 var(--font);}
.ic{flex:none;vertical-align:-2px}
.frame{display:flex;min-height:100vh}
.side{width:196px;flex:none;padding:16px 10px;border-right:1px solid hsl(var(--border));background:hsl(var(--card));color:hsl(var(--subtle));font-size:13px}
.side i{display:block;height:28px;border-radius:8px;margin-bottom:6px;background:var(--hover-bg)}
.side i.on{background:hsl(var(--foreground)/.08)}
.main{flex:1;min-width:0;padding:var(--space-page-title-block) var(--space-page-inline) 32px}
.host{display:flex;gap:22px;border-bottom:1px solid hsl(var(--border));margin-bottom:var(--space-tab-body,16px);font-size:14px;color:hsl(var(--subtle))}
.host span{padding:0 2px 10px;margin-bottom:-1px;border-bottom:2px solid transparent}
.host .on{color:hsl(var(--foreground));font-weight:600;border-color:hsl(var(--foreground))}
.host-note{margin-left:auto;font-size:11px;padding-bottom:10px}
.tool{display:flex;align-items:center;gap:10px;margin-bottom:var(--space-tab-body,16px)}
.search{flex:1;min-width:0;display:flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:1px solid hsl(var(--border));border-radius:var(--radius-control);background:hsl(var(--card));color:hsl(var(--subtle))}
.btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:var(--radius-control);border:1px solid hsl(var(--border));background:hsl(var(--card));color:hsl(var(--foreground));font:inherit;white-space:nowrap}
.btn.pri{background:hsl(var(--accent));border-color:transparent;color:hsl(var(--background))}
.btn.dng{color:hsl(var(--danger));border-color:hsl(var(--danger)/.5)}
.sel{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:1px solid hsl(var(--border));border-radius:var(--radius-control);background:hsl(var(--card))}
.tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:0 0 var(--space-tab-body,16px);padding-bottom:2px}
.tab{flex:none;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:var(--radius-pill);border:1px solid transparent;color:hsl(var(--subtle));background:var(--hover-bg)}
.tab em{font-style:normal;font-size:12px;opacity:.85}
.tab.on{background:hsl(var(--foreground));color:hsl(var(--background));font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px}
.card{position:relative;display:grid;grid-template-columns:48px minmax(0,1fr);gap:12px;align-items:center;padding:14px 14px 14px 14px;border:1px solid hsl(var(--border));border-radius:var(--radius-card);background:hsl(var(--card))}
.card.is-hover{background:linear-gradient(var(--hover-bg),var(--hover-bg)),hsl(var(--card))}
.card.is-focus{outline:var(--focus-ring);outline-offset:2px}
.av{width:48px;height:48px;border-radius:13px;display:grid;place-items:center;font-size:20px;font-weight:650;background:hsl(var(--t)/.16);color:hsl(var(--t))}
.tx{display:grid;gap:2px;min-width:0}
.tx b{font-size:14px;line-height:1.4;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ds{color:hsl(var(--subtle));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta{display:flex;align-items:center;gap:10px;margin-top:4px;font-size:12px;color:hsl(var(--subtle))}
.src,.off-tag{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.off-tag{color:hsl(var(--foreground));font-weight:600}
.card.is-off{border-style:dashed}
.card.is-off .av{background:var(--hover-bg);color:hsl(var(--subtle))}
.more{position:absolute;bottom:8px;right:8px;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:hsl(var(--subtle));display:grid;place-items:center;padding:0}
.card.is-hover .more,.card.is-menu .more{background:var(--hover-bg);color:hsl(var(--foreground))}
.menu{position:absolute;top:calc(100% - 4px);right:8px;z-index:5;min-width:132px;padding:6px;border-radius:12px;border:1px solid hsl(var(--border));background:hsl(var(--card));box-shadow:var(--shadow-md)}
.mi{display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border-radius:8px}
.mi:first-child{background:var(--hover-bg)}
.av-img{object-fit:cover;padding:0;background:none}
.card.is-off .av-img{filter:grayscale(1);opacity:.7}
.mi.danger{color:hsl(var(--danger))}
.sep{height:1px;margin:4px 6px;background:hsl(var(--border))}
.cap{margin:0 0 10px;font-size:12px;color:hsl(var(--subtle))}
.cap b{color:hsl(var(--foreground))}
.scrim{position:absolute;inset:0;background:hsl(var(--foreground)/.38)}
.dlg{position:relative;width:min(100%,440px);padding:22px 24px 18px;border-radius:var(--radius-modal);background:hsl(var(--card));border:1px solid hsl(var(--border));box-shadow:var(--shadow-lg)}
.dlg h3{margin:0 0 8px;font-size:16px}
.dlg p{margin:0 0 8px;color:hsl(var(--subtle))}
.dlg .foot{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
.dlg .foot .l{margin-right:auto}
.dlg .hd{display:flex;gap:12px;align-items:center;margin-bottom:14px}
.dlg .body{padding:12px 14px;border-radius:12px;background:var(--hover-bg);color:hsl(var(--subtle));margin-bottom:6px}
.wrap{position:relative;padding:28px;min-height:100vh}
.row{display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start}
.row>div{position:relative}
.stage{position:relative;padding:24px;border-radius:16px;border:1px solid hsl(var(--border));background:hsl(var(--background))}
.arrow{align-self:center;color:hsl(var(--subtle));font-size:22px}
.frame3{width:300px}
.frame3 h4{margin:0 0 4px;font-size:13px}
.frame3 .m{font-size:12px;color:hsl(var(--subtle));margin:0 0 10px}
.note{margin-top:18px;padding:12px 14px;border-radius:12px;border:1px solid hsl(var(--border));background:hsl(var(--card));font-size:12px;color:hsl(var(--subtle))}
.note b{color:hsl(var(--foreground))}
`;

const tabsHtml = (active = '全部') => {
  const t = [
    ['全部', 10],
    ['内置', 8],
    ['用户级', 2],
    ['已停用', 2],
  ];
  return `<nav class="tabs" role="tablist" aria-label="技能分类">${t
    .map(
      ([n, c]) =>
        `<span class="tab${n === active ? ' on' : ''}" role="tab" aria-selected="${n === active}">${n}<em>${c}</em></span>`,
    )
    .join('')}</nav>`;
};
const toolbar = (narrow) =>
  narrow
    ? `<div class="tool"><div class="search">${svg('search', 15)}搜索技能</div><span class="btn pri">${svg('plus', 14)}安装</span></div>`
    : `<div class="tool"><div class="search">${svg('search', 15)}搜索技能名称或说明</div><span class="btn pri">${svg('plus', 14)}安装技能</span></div>`;

function page({ narrow = false, off = [], hover = -1, focus = -1, menuAt = -1 } = {}) {
  const cards = SKILLS.map((s, i) =>
    card(s, {
      disabled: off.includes(i),
      hover: i === hover || i === menuAt,
      focus: i === focus,
      menu: i === menuAt,
    }),
  ).join('');
  return `<div class="frame">${narrow ? '' : `<aside class="side"><i></i><i></i><i class="on"></i><i></i><i></i></aside>`}
<div class="main"><div class="host"><span>插件</span><span class="on">技能</span><span>连接器</span><span>MCP</span>${narrow ? '' : '<span class="host-note">宿主外壳（示意，不在本次范围）</span>'}</div>
${toolbar(narrow)}${tabsHtml('全部')}
<section class="grid" role="list" aria-label="技能目录">${cards}</section></div></div>`;
}

// 现状复刻：按 standalone.css 现有规则（高卡片、两行描述、右上角加号与红色删除）。
const BEFORE_CSS = `
.b-tool{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.b-tool .cnt{color:hsl(var(--subtle));font-size:13px}
.b-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.b-card{position:relative;min-height:148px;border:1px solid hsl(var(--border));border-radius:var(--radius-card);background:hsl(var(--card));padding:20px 58px 42px 20px;display:grid;grid-template-columns:48px minmax(0,1fr);gap:14px}
.b-av{width:48px;height:48px;border-radius:13px;display:grid;place-items:center;background:var(--hover-bg);font-weight:650}
.b-tx{display:grid;gap:10px;min-width:0}
.b-tx b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.b-ds{color:hsl(var(--subtle));line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.b-act{position:absolute;top:14px;right:14px;display:flex;gap:4px}
.b-act span{width:36px;height:36px;display:grid;place-items:center;border-radius:10px}
.b-act .del{color:hsl(var(--danger))}
.b-org{position:absolute;left:82px;bottom:16px;font-size:12px;color:hsl(var(--subtle))}
`;
function before() {
  const cards = SKILLS.slice(0, 6)
    .map(
      ([
        n,
        o,
        d,
      ]) => `<article class="b-card"><div class="b-av">${n[0].toUpperCase()}</div><div class="b-tx"><b>${n}</b><span class="b-ds">${d}</span></div>
<div class="b-act"><span>${svg('plus', 18)}</span>${o === '用户级' ? `<span class="del">${svg('trash', 17)}</span>` : ''}</div><span class="b-org">${o}</span></article>`,
    )
    .join('');
  return `<div class="b-tool"><b>技能</b><span class="cnt">已安装 10</span><span class="btn">安装技能</span><div class="search">${svg('search', 14)}搜索技能</div><span class="sel">全部来源 ${svg('down', 12)}</span></div><section class="b-grid">${cards}</section>`;
}
function after() {
  const cards = SKILLS.slice(0, 6)
    .map((s, i) => card(s, { disabled: i === 3 }))
    .join('');
  return `${toolbar(false)}${tabsHtml('全部')}<section class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">${cards}</section>`;
}

const doc = (title, scheme, body, extraCss = '') =>
  `<!doctype html>
<html lang="zh-CN" data-scheme="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="${TOKENS}"><style>${CSS}${extraCss}</style></head><body>${body}</body></html>`;

const detailDialog = (disabled) => `<div class="dlg" style="width:420px">
  <div class="hd">${avatar('minimax-docx', 'teal')}<div><b style="font-size:15px">minimax-docx</b><div class="meta" style="margin:0"><span class="src">${svg('box', 13)}内置</span>${disabled ? `<span class="off-tag">${svg('ban', 13)}已停用</span>` : ''}</div></div></div>
  <div class="body">（技能正文，Markdown 渲染，沿用现有阅读样式）</div>
  ${disabled ? '<p style="font-size:12px">已停用的技能不会出现在模型的可用清单中，也无法被引用。</p>' : ''}
  <div class="foot"><span class="btn">${svg(disabled ? 'check' : 'ban', 14)}${disabled ? '启用' : '停用'}</span>${disabled ? '' : '<span class="btn pri">使用此技能新建对话</span>'}</div></div>`;
const detailDialogUser = `<div class="dlg" style="width:420px">
  <div class="hd"><div class="av" style="--t:var(--tone-violet)">R</div><div><b style="font-size:15px">release-notes</b><div class="meta" style="margin:0"><span class="src">${svg('user', 13)}用户级</span></div></div></div>
  <div class="body">（技能正文，Markdown 渲染，沿用现有阅读样式）</div>
  <div class="foot"><span class="btn dng l">${svg('trash', 14)}删除…</span><span class="btn">${svg('ban', 14)}停用</span><span class="btn pri">使用此技能新建对话</span></div></div>`;

const confirmDlg = (title, lines) => `<div class="dlg">
  <h3>${title}</h3>${lines.map((l) => `<p>${l}</p>`).join('')}
  <div class="foot"><span class="btn" style="outline:var(--focus-ring);outline-offset:2px">取消</span><span class="btn dng">删除</span></div></div>`;

function frame3(n, title, meta, inner) {
  return `<div class="frame3"><h4>${n} ${title}</h4><p class="m">${meta}</p>${inner}</div>`;
}

const SCREENS = [
  {
    file: 'skills-v1-light',
    title: 'S1 技能页（亮）',
    scheme: 'light',
    w: 1280,
    h: 800,
    body: page({ off: [3, 7], hover: 1 }),
  },
  {
    file: 'skills-v1-dark',
    title: 'S1 技能页（暗）',
    scheme: 'dark',
    w: 1280,
    h: 800,
    body: page({ off: [3, 7], hover: 1 }),
  },
  {
    file: 'skills-v1-narrow-light',
    title: 'S2 技能页（窄窗口 390px）',
    scheme: 'light',
    w: 520,
    h: 900,
    body: page({ narrow: true, off: [3], focus: 1 }),
    css: 'body{width:390px;overflow:hidden;border-right:1px dashed hsl(var(--border))}.main{padding-left:16px;padding-right:16px}.tab{height:30px;padding:0 12px}',
  },
  {
    file: 'skills-v1-card-states',
    title: 'S3 卡片状态与更多菜单',
    scheme: 'light',
    w: 1040,
    h: 680,
    scale: 2,
    body: `<div class="wrap"><div class="row">
      <div style="width:300px"><p class="cap"><b>默认</b>（启用是缺省，不摆任何标记）</p>${card(SKILLS[4])}</div>
      <div style="width:300px"><p class="cap"><b>悬停</b>底色略加重，边框不变</p>${card(SKILLS[4], { hover: true })}</div>
      <div style="width:300px"><p class="cap"><b>键盘焦点</b>焦点环</p>${card(SKILLS[4], { focus: true })}</div>
      <div style="width:300px"><p class="cap"><b>已停用</b>虚线边框 + 文字标签 + 头像去色</p>${card(SKILLS[4], { disabled: true })}</div>
      <div style="width:300px"><p class="cap"><b>已停用 · 悬停</b></p>${card(SKILLS[4], { disabled: true, hover: true })}</div>
      <div style="width:300px"><p class="cap"><b>超长文本</b>标题与说明各一行，省略</p>${card(['an-extremely-long-skill-name-that-keeps-going-and-going', '内置', '这是一段很长很长的说明，用来验证单行省略的表现，完整内容在详情中查看。', 'amber'])}</div>
      <div style="width:300px;height:270px"><p class="cap"><b>更多菜单 · 内置</b>顶部是新建对话，只有「停用」，不摆删除</p>${card(SKILLS[4], { menu: true })}</div>
      <div style="width:300px;height:270px"><p class="cap"><b>更多菜单 · 用户级</b></p>${card(SKILLS[8], { menu: true })}</div>
      <div style="width:300px;height:270px"><p class="cap"><b>更多菜单 · 已停用的用户级</b>已停用无新建对话项</p>${card(SKILLS[9], { menu: true, disabled: true })}</div>
    </div></div>`,
  },
  {
    file: 'skills-v1-delete-confirm',
    title: 'S4 删除确认',
    scheme: 'light',
    w: 1040,
    h: 420,
    scale: 2,
    body: `<div class="wrap" style="min-height:420px"><div class="scrim" style="border-radius:0"></div><div class="row" style="position:relative;justify-content:center;gap:28px;padding-top:18px">
      ${confirmDlg('删除技能“release-notes”？', ['将永久删除该技能的全部文件，包括其中的脚本与参考资料，无法恢复。', '正在进行的对话之后再调用该技能时，会提示找不到。'])}
      ${confirmDlg('删除技能“minimax-docx”？', ['将永久删除您安装的这一份，无法恢复。', '随应用提供的同名内置版本会重新生效。'])}
    </div></div>`,
  },
  {
    file: 'skills-v1-detail-states',
    title: 'S5 详情弹窗',
    scheme: 'light',
    w: 1340,
    h: 360,
    scale: 2,
    body: `<div class="wrap" style="min-height:360px"><div class="scrim"></div><div class="row" style="position:relative;justify-content:center">${detailDialog(false)}${detailDialog(true)}${detailDialogUser}</div></div>`,
  },
  {
    file: 'skills-v1-motion',
    title: 'S6 运动三帧',
    scheme: 'light',
    w: 1100,
    h: 640,
    scale: 2,
    body: `<div class="wrap" style="min-height:640px"><div class="row" style="gap:20px">
      ${frame3('①', '点击前', '触发：无。卡片静止，更多按钮常驻低对比度。', `<div class="stage">${card(SKILLS[4])}</div>`)}
      ${frame3('②', '过渡中', '触发：点击卡片。弹窗自卡片位置淡入并由 0.96 放大到 1，向上浮起 8px，卡片全程钉在原地。展开 200ms，cubic-bezier(.2,0,0,1)；内容延迟 50ms 淡入 120ms。', `<div class="stage" style="opacity:1">${card(SKILLS[4], { hover: true })}<div style="margin-top:12px;transform:scale(.96) translateY(8px);opacity:.55;transform-origin:top left" class="dlg"><div class="hd">${avatar('minimax-xlsx', 'green')}<b>minimax-xlsx</b></div></div></div>`)}
      ${frame3('③', '详情展开', '触发：过渡结束。收起 160ms，cubic-bezier(.4,0,1,1)，回到①；焦点回到被点的卡片。', `<div class="stage">${card(SKILLS[4], { hover: true })}<div class="dlg" style="margin-top:12px;width:100%;padding:16px"><div class="hd">${avatar('minimax-xlsx', 'green')}<b>minimax-xlsx</b></div><div class="body">（技能正文）</div><div class="foot"><span class="btn">${svg('ban', 14)}停用</span><span class="btn pri">使用此技能新建对话</span></div></div></div>`)}
    </div>
    <div class="note"><b>停用 / 启用</b>：卡片原地换态，头像去色 140ms、「已停用」标签淡入 120ms（延迟 40ms）。在「已停用」页签里启用后，该卡片 180ms 高度收起并淡出，页签计数同步减一。<br>
    <b>减少动态效果</b>：不做缩放、位移与补间；弹窗直接出现；状态变化只靠静态形状区分——虚线边框、「已停用」文字与图标、页签选中为实底反色；卡片启用后在「已停用」页签里立即消失，并以顶部提示条“已启用 minimax-xlsx”确认。</div></div>`,
  },
  {
    file: 'skills-v1-before-after',
    title: 'S7 改版前后对照',
    scheme: 'light',
    w: 2060,
    h: 640,
    scale: 1,
    css: BEFORE_CSS,
    body: `<div class="wrap" style="min-height:640px"><div class="row" style="flex-wrap:nowrap">
      <div style="width:1000px"><p class="cap"><b>改版前</b>（按现有 CSS 复刻，同一份数据）：卡片高约 148px，说明两行，右上角「+」与红色删除，页内再重复一遍标题「技能」。</p>${before()}</div>
      <div style="width:1000px"><p class="cap"><b>改版后</b>：卡片高约 92px，标题与说明各一行，底部真实元信息；分类页签替代“全部来源”下拉；入口收进「更多」（顶部是新建对话），自带图标的技能用自带图标。</p>${after()}</div>
    </div></div>`,
  },
];

for (const s of SCREENS) {
  const html = doc(s.title, s.scheme, s.body, s.css ?? '');
  const htmlPath = join(here, `${s.file}.html`);
  writeFileSync(htmlPath, html);
  for (let attempt = 0; ; attempt += 1) {
    try {
      execFileSync(
        CHROME,
        [
          '--headless=new',
          '--disable-gpu',
          `--window-size=${s.w},${s.h}`,
          `--force-device-scale-factor=${s.scale ?? 1}`,
          '--hide-scrollbars',
          `--user-data-dir=/tmp/skills-draft-${s.file}`,
          `--screenshot=${join(here, `${s.file}.png`)}`,
          `file://${htmlPath}`,
        ],
        { stdio: 'ignore', timeout: 90000 },
      );
      break;
    } catch (e) {
      if (attempt >= 3) {
        throw e;
      }
    }
  }
  process.stdout.write(`rendered ${s.file}\n`);
}
