import { writeFileSync } from 'node:fs';
import { page } from './shell.mjs';

const STAMP = 'v1 · 2026-09-18 · 状态：初稿（待确认）· 设计源：assets/src/build.mjs（随仓）';

const tabs = (items) =>
  `<div class="tabs">${items
    .map((t) => `<div class="tab${t.on ? ' on' : ''}">${t.label}</div>`)
    .join('')}</div>`;

const nav = (items) =>
  items
    .map(
      (n) =>
        `<div class="nav${n.on ? ' on' : ''}${n.dim ? ' dim' : ''}${n.strike ? ' strike' : ''}"><i class="ico"></i><span>${n.label}</span>${n.pill ?? ''}</div>`,
    )
    .join('');

const card = (b, s) => `<div class="card"><b>${b}</b><small>${s}</small></div>`;

/* ---------- UX-01 插件页 ---------- */
const pluginsBefore = `<div class="frame">${tabs([
  { label: '插件', on: true },
  { label: '外部 Agent' },
  { label: '连接器' },
  { label: 'MCP' },
])}<div class="body"><div class="grid">
${card('内核级插件', '待批准 1 项')}${card('能力块', '13 项，缺省全开')}${card('模型绑定', '每块能力各自指定')}
</div></div></div>`;

const pluginsAfter = `<div class="frame">${tabs([
  { label: '插件', on: true },
  { label: '技能 <span class="pill new">迁入</span>' },
  { label: '连接器' },
  { label: 'MCP' },
])}<div class="body"><div class="grid">
${card('内核级插件', '待批准 1 项')}${card('能力块', '13 项，缺省全开')}${card('模型绑定', '每块能力各自指定')}
</div>
<p class="note">「外部 Agent」页签迁出到「智能体」页；「技能」页签自「专家与技能」页迁入，位置紧随「插件」。</p>
</div></div>`;

const ux01 = `<p class="caption">屏 UX-01：「插件」页页签构成。左＝改前，右＝改后。</p>
<div class="row"><div class="col"><p class="caption">改前</p>${pluginsBefore}</div>
<div class="arrow">→</div>
<div class="col"><p class="caption">改后</p>${pluginsAfter}</div></div>`;

/* ---------- UX-02 智能体页 ---------- */
const agentsPane = `<div class="frame" style="display:flex">
<div class="sb">
  <div class="brand">智能体</div>
  ${nav([
    { label: 'Agent', on: true },
    { label: 'Agent 小队' },
    { label: '外部 Agent', pill: '<span class="pill new">迁入</span>' },
  ])}
  <div class="navlabel">运行环境</div>
  ${nav([{ label: '本机发现' }])}
  <div class="navlabel" style="opacity:.6">已移除</div>
  ${nav([
    { label: '项目群聊', strike: true, dim: true },
    {
      label: '远程连接',
      strike: true,
      dim: true,
      pill: '<span class="pill">并入「外部 Agent」</span>',
    },
  ])}
</div>
<div style="flex:1;padding:14px">
  <p class="caption">已安装的 Agent <span class="pill new">自「专家与技能」页迁入</span></p>
  <div class="grid" style="grid-template-columns:repeat(3,1fr);margin-bottom:14px">
    <div class="card"><b>像素君</b><small>界面设计师 · 帮你把想法画成界面<br><span class="tag">设计</span><span class="tag">原型</span></small></div>
    <div class="card"><b>数析师</b><small>数据分析师 · 把表格读成结论<br><span class="tag">分析</span></small></div>
    <div class="card"><b>校稿君</b><small>文字校对 · 逐句核事实与口径<br><span class="tag">写作</span></small></div>
  </div>
  <div class="head"><div><h2>本工作区的 Agent</h2><p>创建可复用的工作角色，并为每个角色选择本机或远程运行环境。</p></div>
  <div class="acts"><span class="btn">扫描本机</span><span class="btn pri">添加 Agent</span></div></div>
  <div class="teamrow"><span class="av"></span><div class="txt"><strong>主协调 Agent</strong>
    <div class="sub">Topos 内置 · 任务拆解、调度与汇总</div></div><span class="pill">内置 Agent</span></div>
  <div class="teamrow"><span class="av"></span><div class="txt"><strong>代码复核</strong>
    <div class="sub">本机 · Claude Code · 只读复核改动</div></div><span class="pill">自定义 Agent</span>
    <span class="more" title="编辑 Agent / 删除 Agent">⋯</span></div>
  <p class="note">上下两节是两类东西：上面是装进来的成品（点一张卡即开一件新任务，带能力介绍、擅长领域与「试试这样问我」），
  下面是这个工作区自己配的角色（可改运行环境、可删）。卡片右端的「⋯」是编辑入口；内置 Agent 不可编辑，因此不摆这一枚。</p>
</div></div>`;

const ux02 = `<p class="caption">屏 UX-02：「智能体」页三块内容与两个主按钮（改后）。划掉的两项是本次移除或并入的。</p>${agentsPane}`;

/* ---------- UX-03 小队卡片两态 ---------- */
const ux03 = `<p class="caption">屏 UX-03：「Agent 小队」列表——可编辑与不可编辑两种卡片。</p>
<div class="frame"><div class="body">
<div class="head"><div><h2>Agent 小队</h2><p>把可复用的 Agent 组成固定小队，并指定唯一的主协调 Agent。</p></div>
<div class="acts"><span class="btn pri">组建 Agent 小队</span></div></div>

<div class="teamrow"><span class="av"></span><div class="txt">
  <strong>发布评审小队</strong> <span class="pill">工作区</span>
  <div class="sub">4 名成员 · 上线前把关改动范围与回归面</div></div>
  <span class="avs"><span></span><span></span><span></span></span>
  <span class="more" title="编辑小队 / 删除小队">⋯</span></div>

<div class="teamrow"><span class="av"></span><div class="txt">
  <strong>软件公司</strong> <span class="pill">随应用提供</span>
  <div class="sub">6 名成员 · 需求、实现、测试一条龙</div></div>
  <span class="avs"><span></span><span></span><span></span></span></div>

<p class="note">判据只有一处：小队来自当前工作区（<code>TEAM.md</code> 可写）才摆「⋯」。
随应用提供的那一档标「随应用提供」且不摆「⋯」——摆一个点了必然失败的菜单比不摆更糟。
两种卡片的区别不只靠颜色：一处是文字标记，一处是操作入口在不在场。</p>
<p class="note">空态：一个小队都没有时只摆一句「还没有 Agent 小队。组建后即可在任务中召集它。」与主按钮。</p>
</div></div>`;

/* ---------- UX-04 小队编辑表单 ---------- */
const ux04 = `<p class="caption">屏 UX-04：「组建 / 编辑 Agent 小队」表单——新增两格展示面，外加一格占位。</p>
<div class="frame"><div class="body">
<div class="head"><div><h2>编辑 Agent 小队</h2><p>选择协调者和执行成员。具体依赖仍由每次任务的调度计划决定。</p></div>
<div class="acts"><span class="btn">取消</span><span class="btn pri">保存更改</span></div></div>
<div class="row">
<div class="col">
  <label class="f"><span class="k">名称</span><div class="inp">发布评审小队</div></label>
  <label class="f"><span class="k">能力介绍 <span class="pill new">新增</span></span>
    <div class="inp ta">上线前把关改动范围与回归面，给出可执行的放行或拦截结论。</div></label>
  <label class="f"><span class="k">擅长领域 <span class="pill new">新增</span></span>
    <div class="inp"><span class="tag">代码复核</span><span class="tag">发布</span><span class="tag">回归</span>＋</div></label>
  <label class="f"><span class="k">试试这样问我 <span class="pill">待接入</span></span>
    <div class="slot">该格等 <code>TEAM.md</code> 文法补上 <code>quickPrompts</code> 后接入，本次留位不落地。</div></label>
</div>
<div class="col">
  <label class="f"><span class="k">协作目标</span><div class="inp ta">每次发布前复核改动清单并给出结论。</div></label>
  <label class="f"><span class="k">默认工作区</span><div class="inp">topos（不可改）</div></label>
  <div class="teamrow"><span class="av"></span><div class="txt"><strong>主协调 Agent</strong>
    <div class="sub">协调者 · 不可移除</div></div></div>
  <div class="teamrow"><span class="av"></span><div class="txt"><strong>代码复核</strong>
    <div class="sub">执行成员</div></div><span class="more">×</span></div>
</div></div>
<p class="note">「能力介绍」与「擅长领域」是展示面：它们决定这个小队在目录卡片与召唤选择器里怎么被读到，
留空时回退到「协作目标」，界面上无痕。校验：名称、协作目标、主协调 Agent 三项缺一不保存，就地说清缺什么。</p>
</div></div>`;

/* ---------- UX-05 侧栏 ---------- */
const sb = (
  items,
) => `<div class="frame" style="width:200px"><div class="sb" style="width:100%;border:0">
<div class="brand">Topos</div>${nav(items)}</div></div>`;

const ux05 = `<p class="caption">屏 UX-05：一级导航（侧栏）改动前后。</p>
<div class="row" style="align-items:flex-start">
<div><p class="caption">改前</p>${sb([
  { label: '插件' },
  { label: '专家与技能' },
  { label: '我的文件' },
  { label: '智能体' },
  { label: '知识库' },
  { label: '定时任务' },
])}</div>
<div class="arrow" style="padding-top:110px">→</div>
<div><p class="caption">改后</p>${sb([
  { label: '插件', pill: '<span class="pill new">＋技能</span>' },
  { label: '专家与技能', strike: true, dim: true },
  { label: '我的文件' },
  { label: '智能体', pill: '<span class="pill new">＋外部 Agent</span>' },
  { label: '知识库' },
  { label: '定时任务' },
])}</div>
<div class="col"><p class="caption">说明</p>
<p class="note">「专家与技能」入口整个消失：它的三块内容分别落到「插件」（技能）与「智能体」（Agent、Agent 小队）。
旧路由 <code>expert-skills</code> / <code>workflows</code> 不留死链——它们改落到「插件」页。</p>
<p class="note">面向用户的称呼统一：「专家」→「Agent」、「专家团」→「Agent 小队」。
内部标识（事件与召唤文法里的 <code>expert</code> / <code>team</code>）一个字不动，
历史会话重放因此不受影响。</p>
</div></div>`;

const screens = [
  ['ux-01-plugins-tabs', '插件页：技能迁入、外部 Agent 迁出', ux01],
  ['ux-02-agents-page', '智能体页：Agent / Agent 小队 / 外部 Agent', ux02],
  ['ux-03-team-cards', 'Agent 小队列表：可编辑与不可编辑', ux03],
  ['ux-04-team-editor', '组建 / 编辑 Agent 小队表单', ux04],
  ['ux-05-sidebar', '一级导航改动前后', ux05],
];

for (const [id, title, body] of screens) {
  writeFileSync(`${id}.html`, page(`${id.toUpperCase()} ${title}`, body, STAMP));
}
process.stdout.write(`written ${screens.length}\n`);
