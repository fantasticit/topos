/* eslint-disable */
/*
 * 切片 C UX 初稿：每屏由 ?screen= 选择；?scheme=light|dark；?narrow=1。
 * C3 状态判据只有一处：下面的 QUOTA_VIEW 表（effectiveQuota 的输出 state → 组头右侧那一格）。
 * C4 恢复行文字只有一处：LIMIT_VIEW。
 * 文字后的虚线小标签是 copy.md 的编号；「沿用」= 已上线/已批准的文字；「样本」= 示例数据，不进产品。
 */
const q = new URLSearchParams(location.search);
document.documentElement.dataset.scheme = q.get('scheme') ?? 'light';
const SCREEN = q.get('screen') ?? 'c3-states';
const NARROW = q.get('narrow') === '1';
if (NARROW) document.body.classList.add('narrow');
if (q.get('clean') === '1') document.body.classList.add('clean');
const VARIANT = `${q.get('scheme') === 'dark' ? '暗色' : '亮色'}·${NARROW ? '窄窗 720px' : '宽窗 1280px'}`;
const a = (id) => `<span class="anno">${id}</span>`;
const caption = (id, title) =>
  `<div class="caption"><b>${id}</b><span>${title}</span><span>${VARIANT}</span><span>v1 · 2026-12-04 · 初稿，待用户批准</span></div>`;

const WARN =
  '<svg viewBox="0 0 14 14"><path d="M7 1.6 13 12.4H1Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M7 5.6v3.2M7 10.3v.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ERR =
  '<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

/* ── C3：组头右侧那一格。穷举 effectiveQuota 的全部输出 + 「没有快照」，不留暗档。 ── */
const QUOTA_VIEW = {
  // available：数字 + 条；有 resetsAt 才追加 N09（缺省不摆）
  available: (s, mark) =>
    `<span class="meter" ${mark ? 'data-draft' : ''}><span class="meterText">周额度剩余 ${s.percent}%${a('N07 沿用')}${
      s.reset ? ` · ${s.reset}后重置${a('N09')}` : ''
    }</span><span class="bar"><span class="barFill" style="width:${s.percent}%"></span></span></span>`,
  unavailable: (_, mark) =>
    `<span class="meterNote" ${mark ? 'data-draft' : ''}>暂时无法读取额度${a('N11')}</span>`,
  stale: (_, mark) =>
    `<span class="meterNote" ${mark ? 'data-draft' : ''}>额度尚未更新${a('N12')}</span>`,
  'not-subscription': (_, mark) =>
    `<span class="meterNote" ${mark ? 'data-draft' : ''}>当前登录方式不提供订阅额度${a('N13')}</span>`,
  none: () => '',
};
/* 现状：SourceQuotaMeter 只认 available，其余 return null。N09 未落地。 */
const QUOTA_NOW = {
  available: (s) =>
    `<span class="meter"><span class="meterText">周额度剩余 ${s.percent}%</span><span class="bar"><span class="barFill" style="width:${s.percent}%"></span></span></span>`,
  unavailable: () => '',
  stale: () => '',
  'not-subscription': () => '',
  none: () => '',
};

const SOURCES = {
  openai: { title: 'OpenAI', icon: 'codex', models: [['GPT-5.1 Codex', '400K · 思考']] },
  anthropic: { title: 'Anthropic', icon: 'claude', models: [['Claude Sonnet 4.5', '200K · 思考']] },
};

function section(sourceKey, quotaHtml, opts = {}) {
  const s = SOURCES[sourceKey];
  const rows = s.models
    .map(
      ([n, cap], i) =>
        `<div class="row ${opts.selected && i === 0 ? 'sel' : ''}"><span><span>${n}</span><small>${cap}</small></span>${
          opts.selected && i === 0 ? '✓' : ''
        }</div>`,
    )
    .join('');
  return `<section><h3><img src="${window.BRAND[s.icon]}" alt=""><span class="sourceTitle">${s.title}</span>${quotaHtml}</h3>${rows}</section>`;
}
const slim = (inner) => `<div class="panel slim"><div class="list">${inner}</div></div>`;

/* ── C4：恢复行（插件 GrantRecoveryRow 的一个新展示态 usage-limited） ── */
const LIMIT_VIEW = {
  withTime: (name, time) =>
    `${name} 账号已达到用量上限，预计${time} 恢复。恢复前可选择其他模型。${a('L1')}`,
  noTime: (name) => `${name} 账号已达到用量上限。请等待额度恢复，或选择其他模型。${a('L2')}`,
};

function recoveryRow(summary, mark = true) {
  return `<div class="grant" ${mark ? 'data-draft' : ''}><div class="head"><span class="mark">${WARN}</span><span class="summary">${summary}</span></div>
    <div class="acts"><span class="btn">选择其他模型</span>${a('N16 沿用')}</div></div>`;
}

function turn(engine, body) {
  const e = { claude: ['claude', 'Claude Code'], codex: ['codex', 'Codex'] }[engine];
  return `<div class="umsg">检查当前项目的构建情况，并修复失败的用例。${a('样本')}</div>
    <div class="who"><img src="${window.BRAND[e[0]]}" alt="">${e[1]}${a('H01 已批')}</div>
    <div class="proc">已工作 12 秒　处理记录 ›</div>${body}`;
}
const alertBlock = (text) =>
  `<div class="alert"><span class="ic">${ERR}</span><span>${text}</span></div>`;

function dock(engine, model, rowHtml, restore = true) {
  const icon = window.BRAND[engine];
  return `<div class="dock">
    <div class="composer">
      ${restore ? `<div class="restore">↺ 恢复上次指令${a('沿用')}</div>` : ''}
      <div class="input">输入任务描述；@ 引用文件，/ 调用命令</div>
      <div class="tools"><span class="chip">＋</span><span class="chip">项目工作区</span><span class="chip"><img src="${icon}" alt="">${model}</span><span class="chip">越界询问</span><span class="send"></span></div>
      ${rowHtml}
    </div></div>`;
}

const SCREENS = {
  /* C3 总表：每种状态 × 现状 / 新 */
  'c3-states': () => {
    const states = [
      ['available', '有效，带重置时刻', 'available · resetsAt 有', { percent: 64, reset: '3 天' }],
      ['available', '有效，提供方未给重置时刻', 'available · resetsAt 无', { percent: 64 }],
      ['unavailable', '读不到（从未读到 / 读取失败且无旧值）', 'unavailable', {}],
      ['stale', '旧值已不可信（重置时刻已过 / 读取失败只剩旧值 / 宿主断开）', 'stale', {}],
      ['not-subscription', '当前登录不是订阅（如 API 密钥）或没有周窗口', 'not-subscription', {}],
      ['none', '插件未交该来源的快照', '无快照', {}],
    ];
    const rows = states
      .map(([k, label, code, s]) => {
        const now = slim(section('openai', QUOTA_NOW[k](s)));
        const next = slim(
          section('openai', QUOTA_VIEW[k](s, k !== 'none' && !(k === 'available' && !s.reset))),
        );
        return `<div class="state">${label}<small>判据输出：${code}</small></div>
          <div><div class="vlabel cell-label">现状</div>${now}</div>
          <div><div class="vlabel cell-label">新（推荐）</div>${next}</div>`;
      })
      .join('');
    return (
      caption('C3-A · 总表', '模型菜单 · 本机编程助手来源组头右侧 · 全部状态（现状 vs 新）') +
      `<div class="grid"><div class="th">状态</div><div class="th">现状（只认 available）</div><div class="th">新（推荐）</div>${rows}</div>
       <p class="note" style="margin:0 24px 24px">判据只有一处：平台 effectiveQuota(snapshot, now) 的输出 → 本表一格。「无快照」与现状一致什么都不摆。
       非有效态不画条、不加图形与色块：状态由文字本身区分（不只靠颜色）。有效态是缺省，不另摆标记；紫色虚线框 = 本次新增/改动。</p>`
    );
  },
  /* C3 在真实位置：输入框上方展开的模型菜单 */
  'c3-menu': () => {
    const menu = `<div class="panel">
      <div class="search">搜索模型</div>
      <div class="seg"><span class="on">全部</span><span>支持思考</span><span>图像输入</span></div>
      <div class="list">
        ${section('openai', QUOTA_VIEW.available({ percent: 64, reset: '3 天' }, true), { selected: true })}
        ${section('anthropic', QUOTA_VIEW['not-subscription']({}, true))}
      </div>
      <footer>⚙ 模型设置</footer></div>`;
    return (
      caption('C3-A · 菜单', '模型菜单打开时（沿用 ComposerModel 布局；只改两个来源组头右侧）') +
      `<div class="convo"><div class="side"><div class="it">新建</div><div class="it">插件</div><div class="it">搜索</div><br><div class="it">项目工作区</div><div class="it on">检查项目构建</div></div>
      <div class="main"><div class="title">检查项目构建</div>
      <div class="tx" style="justify-content:flex-end">
        <div style="align-self:${NARROW ? 'stretch' : 'flex-end'};display:flex;justify-content:flex-end">${menu}</div>
      </div>
      ${dock('codex', 'GPT-5.1 Codex', '', false)}
      <p class="note" style="margin:0 auto 20px;width:min(760px,100% - 32px)">样本：OpenAI 来源为订阅账号（64%，3 天后重置）；Anthropic 来源以 API 密钥登录（不提供订阅额度）。
      菜单宽度沿用 min(380px, 100vw − 32px)，窄窗下宽度不变；来源名先省略，右侧额度文字不收缩。</p></div></div>`
    );
  },
  /* C4-1：一轮因用量上限失败 —— 现状 / 新·有重置时刻 / 新·无重置时刻 */
  'c4-limit': () => {
    const now = `<div class="stage"><div class="vlabel">① 现状（按代码推断，未在真实上限下录制）</div>
      <div class="tx">${turn(
        'claude',
        `<div class="answer raw">Claude AI usage limit reached|1796400000${a('样本·程序原文，作为回复正文显示')}</div>
         ${alertBlock(`运行以失败结束。${a('平台通用句，沿用')}`)}`,
      )}</div>
      ${dock('claude', 'Claude Sonnet 4.5', '')}
      <p class="note" style="margin:8px auto 0;width:min(760px,100% - 32px)">程序给的错误串（Claude 为 JSON.stringify 结果）只进了会话状态的 reason，界面不读；用户看到的是程序自己的英文原文（若程序把它作为回复发出）+ 平台通用的「运行以失败结束。」，不知道为什么、也不知道何时恢复。</p></div>`;
    const withTime = `<div class="stage"><div class="vlabel">② 新 · 有重置时刻（Claude Code，今天 15:00）</div>
      <div class="tx">${turn(
        'claude',
        `<div class="answer old">Claude AI usage limit reached|1796400000${a('不再作为回复正文显示')}</div>
         ${alertBlock(`运行以失败结束。${a('平台通用句，沿用，不改')}`)}`,
      )}</div>
      ${dock('claude', 'Claude Sonnet 4.5', recoveryRow(LIMIT_VIEW.withTime('Claude Code', '今天 15:00')))}</div>`;
    const noTime = `<div class="stage"><div class="vlabel">③ 新 · 无重置时刻（Codex）</div>
      <div class="tx">${turn('codex', alertBlock(`运行以失败结束。${a('平台通用句，沿用，不改')}`))}</div>
      ${dock('codex', 'GPT-5.1 Codex', recoveryRow(LIMIT_VIEW.noTime('Codex')))}
      <p class="note" style="margin:8px auto 0;width:min(760px,100% - 32px)">说明与动作只在输入框恢复行出现一次（转录里不再写同一句）。恢复行只在「当前所选模型属于已达上限的那个账号」时出现：
      换成其他模型即消失，换回来且仍未恢复则再出现；到达重置时刻、额度重读为有效、或该账号下一轮成功后消失。不禁用发送，不摆「尚未发送任务」标记。焦点：恢复行出现时不抢焦点；Tab 可达「选择其他模型」，焦点样式沿用按钮组件。</p></div>`;
    return (
      caption('C4-1', '本机编程助手一轮因账号用量上限失败 · 转录 + 输入框恢复行') +
      `<div class="main"><div class="stages">${now}${withTime}${noTime}</div></div>`
    );
  },
};

document.getElementById('root').innerHTML = (SCREENS[SCREEN] ?? SCREENS['c3-states'])();
