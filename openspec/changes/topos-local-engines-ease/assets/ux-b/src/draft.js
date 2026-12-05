/* eslint-disable */
/*
 * 切片 B UX 初稿：每屏由 ?screen= 选择；?scheme=light|dark；?motion=reduce。
 * 状态判据只有一处：下面的 STATES 表（state + 附加的登录过程）→ 图形、状态词、说明、动作。
 * 所有文字后标注 copy.md 的编号；「沿用」表示已上线/已批准的文字。
 */
const q = new URLSearchParams(location.search);
document.documentElement.dataset.scheme = q.get('scheme') ?? 'light';
if (q.get('motion') === 'reduce') document.documentElement.dataset.motion = 'reduce';
const SCREEN = q.get('screen') ?? 's1-first';
const NARROW = q.get('narrow') === '1';
const VARIANT = `${q.get('scheme') ?? 'light'}${NARROW ? '·窄窗' : '·宽窗'}${q.get('motion') === 'reduce' ? '·减少动态效果' : ''}`;

const ENGINES = {
  codex: {
    name: 'Codex',
    version: '0.171.0',
    path: '~/.nvm/versions/node/v24/bin/codex',
    login: 'codex login',
  },
  claude: {
    name: 'Claude Code',
    version: '2.1.335',
    path: '~/.local/bin/claude',
    login: 'claude auth login',
  },
};

/* 图形：三种形状对应三类偏离缺省的状态；「可用」是缺省，不摆图形。 */
const G = {
  attention:
    '<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  error:
    '<svg viewBox="0 0 14 14"><path d="M7 1.6 13 12.4H1Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M7 5.6v3.2M7 10.3v.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  progress:
    '<svg class="g-anim spinner" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.6"/><path d="M7 2a5 5 0 0 1 5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
    '<svg class="g-static" viewBox="0 0 14 14"><path d="M3.5 1.8h7M3.5 12.2h7M4.3 1.8c0 3 5.4 3.4 5.4 5.2S4.3 9.2 4.3 12.2M9.7 1.8c0 3-5.4 3.4-5.4 5.2s5.4 2.2 5.4 5.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
};
const a = (id) => `<span class="anno">${id}</span>`;
const esc = (s) => s;

/*
 * 状态全集（穷举，不留暗档）。key = 展示态；state/cause 是落盘的检查结论，login 是行内登录过程。
 * 每一格只有一处定义：tone（图形）、word（状态词）、message、reason、actions。
 */
const STATES = {
  detecting: { tone: 'progress', word: ['正在检测', 'T29'], actions: [] },
  'not-installed': {
    tone: 'attention',
    word: ['未找到程序', '沿用'],
    message: (e) => `未在这台电脑上找到 ${e.name}。安装完成后，点击「重新检测」。${a('T5')}`,
    link: ['查看安装说明', 'T6'],
    actions: [['重新检测', '沿用']],
  },
  'grant-missing': {
    tone: 'attention',
    word: ['需要程序授权', '沿用'],
    message: (e) => `已在这台电脑上找到 ${e.name}。授权后即可使用本机账号。${a('T3')}`,
    actions: [['使用本机账号', 'T2', 'primary']],
  },
  'not-authenticated': {
    tone: 'attention',
    word: ['尚未登录', '沿用'],
    message: (e) => `${e.name} 尚未登录。点击「登录」，在浏览器中完成登录后即可使用。${a('T7')}`,
    actions: [
      ['登录', 'T8', 'primary'],
      ['重新检测', '沿用'],
    ],
  },
  'login-waiting': {
    tone: 'progress',
    word: ['正在等待登录', 'T30'],
    message: () => `已在浏览器中打开登录页面。完成登录后，此处会自动更新。${a('T9')}`,
    actions: [['取消', 'T31']],
  },
  'login-timeout': {
    tone: 'attention',
    word: ['尚未登录', '沿用'],
    message: () => `登录超时：5 分钟内未在浏览器中完成登录。请再次点击「登录」。${a('T11')}`,
    actions: [
      ['登录', 'T8', 'primary'],
      ['重新检测', '沿用'],
    ],
  },
  'login-failed': {
    tone: 'error',
    word: ['尚未登录', '沿用'],
    message: (e) =>
      `登录未完成。请再次点击「登录」；如仍失败，可在终端运行 <code>${e.login}</code> 后点击「重新检测」。${a('T12')}`,
    reason: (e) =>
      `<span class="src">${e.name} 返回：</span><code>OAuth error: access_denied</code>${a('原文，不翻译')}`,
    actions: [
      ['登录', 'T8', 'primary'],
      ['重新检测', '沿用'],
    ],
  },
  ready: {
    tone: null,
    sub: (e) => `使用本机账号 · ${e.version}${a('T4')}`,
    actions: [
      ['重新检测', '沿用'],
      ['撤销授权', 'T16', 'text'],
    ],
  },
  'program-changed': {
    tone: 'attention',
    word: ['需要程序授权', '沿用'],
    message: (e) => `${e.name} 的安装位置已变化，需要重新授权后才能使用。${a('T13')}`,
    actions: [['重新授权本机程序', 'T14 沿用', 'primary']],
  },
  'check-failed': {
    tone: 'error',
    word: ['检查失败', '沿用'],
    message: (e) =>
      `检查 ${e.name} 失败。请点击「重新检测」；如仍失败，请在「设置 → 关于 → 日志位置」中查看后台服务日志。${a('T15')}`,
    reason: () => `<span class="src">原因：</span>本机程序启动失败。${a('detail 沿用')}`,
    actions: [['重新检测', '沿用']],
  },
  incompatible: {
    tone: 'error',
    word: ['版本不兼容', '沿用'],
    message: (e) =>
      `当前版本的 ${e.name} 缺少梅莉需要的功能。请更新后点击「重新检测」。${a('T32')}`,
    reason: (e) =>
      `<span class="src">${e.name} 返回：</span><code>unrecognized subcommand 'app-server'</code>${a('原文')}`,
    link: ['查看安装说明', 'T6'],
    actions: [['重新检测', '沿用']],
  },
  'auth-unknown': {
    tone: 'attention',
    word: ['认证状态未知', '沿用'],
    message: (e) =>
      `无法确认 ${e.name} 的登录状态。请点击「重新检测」；如仍无法确认，请点击「登录」重新登录。${a('T27')}`,
    reason: () => `<span class="src">原因：</span>认证检查未返回结果。${a('detail 待改 T33')}`,
    actions: [
      ['重新检测', '沿用'],
      ['登录', 'T8'],
    ],
  },
};

function button([label, id, kind], extra = '') {
  const cls = ['btn', kind, extra].filter(Boolean).join(' ');
  return `<span class="${cls}">${label}</span>${id ? a(id) : ''}`;
}

function row(engineId, stateKey, opts = {}) {
  const e = ENGINES[engineId];
  const s = STATES[stateKey];
  const status = s.tone
    ? `<span class="state" data-tone="${s.tone}"><span class="glyph" aria-hidden="true">${G[s.tone]}</span>${s.word[0]}</span>${a(s.word[1])}`
    : '';
  const meta = s.tone ? `<div class="meta">${status}</div>` : `<div class="meta">${s.sub(e)}</div>`;
  const msg = s.message ? `<div class="message">${s.message(e)}</div>` : '';
  const reason = s.reason ? `<div class="reason">${s.reason(e)}</div>` : '';
  const link = s.link
    ? `<div class="reason"><span class="link">${s.link[0]}</span>${a(s.link[1])}</div>`
    : '';
  const acts = s.actions
    .map((one, i) => button(one, i === 0 && opts.focus ? 'focus' : ''))
    .join('');
  return `<div class="row" data-state="${stateKey}">
    <span class="icon"><img src="${window.BRAND[engineId]}" width="20" height="20" alt=""></span>
    <div class="main"><div class="name">${e.name}</div>${meta}${msg}${reason}${link}</div>
    <div class="actions">${acts}</div></div>`;
}

const caption = (id, title, extra = '') =>
  `<div class="caption"><b>${id}</b><span>${title}</span><span>${VARIANT}</span><span>v1 · 2026-12-04 · 初稿，待用户批准</span>${extra}</div>`;

function shell({ title, desc, body, back }) {
  const nav = [
    ['偏好设置', ['通用', '个性化']],
    ['模型', ['模型供应商', '使用情况', '模型组']],
    ['任务与系统', ['键盘快捷键', '权限与执行', '安全中心', '插件']],
    ['支持', ['帮助', '诊断', '关于']],
  ];
  const navHtml = nav
    .map(
      ([g, items]) =>
        `<div class="group">${g}</div>` +
        items
          .map(
            (i) =>
              `<div class="item"${i === '模型供应商' ? ' aria-current="page"' : ''}>${i}</div>`,
          )
          .join(''),
    )
    .join('');
  return `<div class="shell"><aside class="sidebar"><div class="topbar"><span class="back">‹ 设置</span><div class="search">搜索设置</div></div>
    <nav class="nav">${navHtml}</nav></aside>
    <section class="body"><header class="header"><div class="track">${back ? `<div class="back-link">‹ 返回模型供应商${a('平台既有')}</div>` : ''}<h1>${title}</h1><p>${desc}</p></div></header>
    <div class="content"><div class="track">${body}</div></div></section></div>`;
}

const existing = `<div class="existing">现有「模型供应商」内容（供应商列表与详情，本稿不改动，此处缩略）<div class="bar l"></div><div class="bar m"></div><div class="bar s"></div><div class="bar l"></div><div class="bar m"></div></div>`;

function section(rows, { note } = {}) {
  return `<h2 class="section-title">本机编程助手${a('平台既有：model 组插件格的节标题')}</h2>
  <p class="lede" data-draft>以您在本机登录的账号执行任务，用量计入该账号。${a('T1')}</p>
  <div class="card">${rows}</div>${note ? `<p class="note">${note}</p>` : ''}`;
}

const SCREENS = {
  's1-first': () =>
    caption('B-S1a', '设置 → 模型供应商 →「本机编程助手」一节 · 首次打开，自动检测中') +
    shell({
      title: '模型供应商',
      desc: '连接模型来源，管理目录和调用配置。',
      body:
        existing +
        section(row('codex', 'detecting') + row('claude', 'detecting'), {
          note: '首次看到这一节即自动检测：已授权的引擎跑检查；未授权的只按命令名查找、不执行程序。检测中不摆任何按钮（没有可点的动作就不摆）。',
        }),
    }),
  's1-mixed': () =>
    caption('B-S1b', '检测完成 · Codex 已找到待授权 / Claude Code 未登录（两行不同状态）') +
    shell({
      title: '模型供应商',
      desc: '连接模型来源，管理目录和调用配置。',
      body:
        existing +
        section(
          row('codex', 'grant-missing', { focus: true }) + row('claude', 'not-authenticated'),
          {
            note: '键盘：Tab 依次经过各行动作；焦点环取 --focus-ring。主按钮每行至多一个。',
          },
        ),
    }),
  's1-ready': () =>
    caption('B-S1c', '目标态 · Codex 可用 / Claude Code 正在等待浏览器登录') +
    shell({
      title: '模型供应商',
      desc: '连接模型来源，管理目录和调用配置。',
      body:
        existing +
        section(row('codex', 'ready') + row('claude', 'login-waiting'), {
          note: '可用是缺省态：不摆「可用」图形与状态词，只用副行写明「使用本机账号 · 版本」。',
        }),
    }),
  's1-deeplink': () =>
    caption('B-S1d', '从恢复行或引导页深链进入：平台既有的单页形态（带「返回模型供应商」）') +
    shell({
      title: '本机编程助手',
      back: true,
      desc: `在模型列表中使用本机已安装的 Codex 与 Claude Code。${a('T21')}`,
      body: `<p class="lede" data-draft>以您在本机登录的账号执行任务，用量计入该账号。${a('T1')}</p><div class="card">${row('codex', 'program-changed')}${row('claude', 'check-failed')}</div>
      <p class="note">页头说明取插件描述（T21，说“做什么”），正文首句 T1 说“用谁的账号、计费给谁”，两句互补不重复。插件自绘的 h1「本机编程助手」删除，避免与平台节标题/页头重复。</p>`,
    }),
  's1-states': () => {
    const order = [
      'detecting',
      'not-installed',
      'grant-missing',
      'not-authenticated',
      'login-waiting',
      'login-timeout',
      'login-failed',
      'ready',
      'program-changed',
      'check-failed',
      'incompatible',
      'auth-unknown',
    ];
    const map = {
      detecting: '① 检测中',
      'not-installed': '② 未安装（not-installed）',
      'grant-missing': '③ 已找到、未授权（permission-required / grant-missing）',
      'not-authenticated': '④ 未登录（not-authenticated）',
      'login-waiting': 'B-S3 登录中（行内过程）',
      'login-timeout': 'B-S3 登录超时',
      'login-failed': 'B-S3 登录失败',
      ready: '⑤ 可用（ready）',
      'program-changed': '⑥ 安装位置变化（permission-required / program-changed）',
      'check-failed': '⑦ 检查失败（check-failed）',
      incompatible: '⑧ 版本不兼容（incompatible）',
      'auth-unknown': '⑨ 认证状态未知（auth-unknown）',
    };
    const body = order
      .map(
        (k, i) =>
          `<div class="state-label">${map[k]}</div><div class="card">${row(i % 2 ? 'claude' : 'codex', k)}</div>`,
      )
      .join('');
    return (
      caption(
        'B-S1 状态表',
        '每引擎一行的全部状态（穷举）· 图形三种：空心圈=需要您操作，三角=出错，旋转/沙漏=进行中；可用不摆图形',
      ) + `<div class="content" style="padding-top:24px"><div class="track">${body}</div></div>`
    );
  },
  's2-revoke': () =>
    caption('B-S2', '撤销授权确认（点击可用行的「撤销授权」后）') +
    `<div class="scrim"><div class="modal" role="dialog" aria-modal="true">
      <h3>撤销 Codex 的授权？${a('T26')}</h3>
      <p>撤销后，梅莉将不再运行本机 Codex，模型列表中也不再显示它的模型。您在终端中的登录不受影响，之后可随时重新授权。${a('T17')}</p>
      <div class="foot">${button(['取消', '沿用'], 'focus')}${button(['撤销授权', 'T16', 'danger'])}</div>
      <p class="note">破坏性确认：打开时焦点在「取消」，Esc 等同取消。撤销完成后该行回到 ③「需要程序授权」，焦点回到该行的「使用本机账号」。</p>
    </div></div>`,
  's3-login': () =>
    caption(
      'B-S3',
      '行内登录过程：开始 → 等待浏览器 → 成功后自动检测 → 可用；以及超时、失败两种收尾',
    ) +
    `<div class="content" style="padding-top:24px"><div class="track">
      <div class="state-label">1. 点击「登录」前</div><div class="card">${row('claude', 'not-authenticated', { focus: true })}</div>
      <div class="state-label">2. 等待浏览器（应用已代为运行登录命令，CLI 自行打开浏览器；5 分钟上限，可取消）</div><div class="card">${row('claude', 'login-waiting')}</div>
      <div class="state-label">3. 浏览器完成 → 自动重新检测</div><div class="card">${row('claude', 'detecting')}</div>
      <div class="state-label">4. 成功</div><div class="card">${row('claude', 'ready')}</div>
      <div class="state-label">取消：直接回到 1，不额外提示（推荐，见 D-B6）</div>
      <div class="state-label">超时</div><div class="card">${row('claude', 'login-timeout')}</div>
      <div class="state-label">失败（CLI 原文单列、不翻译）</div><div class="card">${row('claude', 'login-failed')}</div>
    </div></div>`,
  's4-grant': () =>
    caption(
      'B-S4',
      '平台授权弹窗（A2 已批文字 T23–T25，此处只示意「使用本机账号」触发时的样子，非本稿待批）',
    ) +
    `<div class="scrim"><div class="modal wide" role="dialog" aria-modal="true">
      <h3>授权本机程序</h3>
      <p>应用将使用以下本机程序检查状态。请核对程序路径。${a('T23 已批')}</p>
      <dl><dt>程序路径</dt><dd><code>${ENGINES.claude.path}</code></dd><dt>允许的范围</dt><dd>仅在用户目录运行；可访问网络${a('D-B3：检查+登录合并申请')}</dd></dl>
      <p>授权按程序路径记录，程序或应用更新后仍然有效。${a('T24 已批')}</p>
      <div class="foot">${button(['取消', '沿用'])}${button(['授权并检查', '沿用', 'primary'], 'focus')}</div>
      <p class="note">SHA-256 一行已按 T25 去掉。检查与登录两份请求指向同一程序，平台按路径合并为一条；“可访问网络”来自登录请求。</p>
    </div></div>`,
  's5-recovery': () => {
    const comp = (summary, detail, acts, label, old) => `<div class="variant-label">${label}</div>
      <div class="composer"><div class="input">描述您要完成的任务…</div>
      <div class="tools"><span class="chip"><img src="${window.BRAND.codex}" alt="">Codex · gpt-6.2-sol</span><span class="chip">越界询问</span><span class="send"></span></div>
      <div class="grant"><div class="head"><span class="mark">${G.attention}</span><span class="summary">${summary}${detail ? `<span class="detail">${detail}</span>` : ''}<span class="term">尚未发送任务</span>${a('沿用')}</span></div>
      <div class="acts">${acts}${old ? `<span class="disclose old">Agent 运行时设置</span>${a('删除')}` : ''}</div></div></div>`;
    const sm = (l, id, k) => `<span class="btn sm ${k ?? ''}">${l}</span>${a(id)}`;
    return (
      caption('B-S5', '输入框恢复行 · 四种情形（删除指向不存在页面的「Agent 运行时设置」）') +
      `<div class="stage">
      ${comp(`尚未授权梅莉运行本机 Codex。授权后即可使用本机账号执行任务。${a('T19')}`, '', sm('使用本机账号', 'T2 原「授权运行」'), '缺授权（grant-missing）')}
      ${comp(`Codex 的安装位置已变化，需要重新授权后才能使用。${a('T13')}`, '', sm('重新授权本机程序', '沿用') + sm('选择其他模型', '沿用'), '安装位置变化（program-changed）')}
      ${comp(`Codex 尚未登录。点击「登录」，在浏览器中完成登录后即可发送。${a('T7b')}`, '', sm('登录', 'T8') + sm('选择其他模型', '沿用'), '未登录（not-authenticated）：行内直接登录，等待态同 B-S3')}
      ${comp(`检查 Codex 失败。请点击「重新检测」，或打开设置查看原因。${a('T15b')}`, '原因：本机程序启动失败。', sm('重新检测', '沿用') + `<span class="disclose">打开本机编程助手设置</span>${a('T18')}`, '检查失败（check-failed）', true)}
      </div>`
    );
  },
  's6-onboarding': () =>
    caption(
      'B-S6',
      '首次引导 ·「配置模型」一步：平台中性的一行提及（仅当已启用插件提供了「模型」组设置时出现）',
    ) +
    `<div class="onb"><span class="btn exit">退出引导</span><div class="ocard">
      <div class="progress"><span class="dot" data-state="done">✓ 如何称呼您</span><span class="dot" data-state="done">✓ 选择工作区</span><span class="dot" data-state="current">配置模型</span></div>
      <div class="ohead"><span class="oicon">◇</span><h1>配置模型</h1><p>模型提供推理能力。密钥仅保存在本机的模型档案中，不会上传。</p>
      <div class="also" data-draft><span>已安装的插件提供了其他模型来源。${a('T20')}</span><span class="link">退出引导并前往设置</span>${a('T28')}</div></div>
      <div class="existing">现有模型中心（不变，此处缩略）<div class="bar l"></div><div class="bar m"></div><div class="bar s"></div><div class="bar l"></div></div>
      <p class="note">平台代码不出现插件名：显示与否只判“是否有已启用插件声明了 settingsGroup: model 的设置格”。点击后退出引导，打开「设置 → 模型供应商」并滚到第一个插件节。</p>
    </div></div>`,
  's7-directory': () =>
    caption('B-S7', '设置 → 插件 · 插件目录里的这一行（描述改为现在的用法）') +
    `<div class="content" style="padding-top:24px"><div class="track">
      <div class="srow"><div style="flex:1;min-width:0"><div class="t">本机编程助手</div>
      <div class="d"><span class="old">把任务交给本机已安装的其他助手执行，并保留它们的进度。</span>${a('删除')}</div>
      <div class="d">在模型列表中使用本机已安装的 Codex 与 Claude Code。${a('T21')}</div></div>${button(['设置', '沿用'])}</div>
    </div></div>`,
  motion: () => {
    const f = (t, inner, spec) =>
      `<div class="frame"><h4>${t}</h4><div class="card">${inner}</div><div class="spec">${spec}</div></div>`;
    return (
      caption(
        'B-M',
        '动效三帧 · 点击「登录」→ 等待 → 结果（标准档；减少动态效果版见同名 -reduce 图）',
      ) +
      `<div class="frames">
      ${f('帧 1 · 点击前', row('claude', 'not-authenticated', { focus: true }), '触发：点击「登录」或在按钮上按 Enter/空格。锚点：名称行（图标+名称）全程钉住。')}
      ${f('帧 2 · 过渡中（约 60ms）', row('claude', 'login-waiting').replace('class="message"', 'class="message fade"'), '状态行与说明交叉淡入 120ms（延迟 40ms，ease-out）；行高变化 200ms，cubic-bezier(.2,0,0,1)，向下长。旋转图形 900ms 一圈。')}
      ${f('帧 3 · 结果', row('claude', 'ready'), '成功后先进入「正在检测」，结论到达后同样 120ms 淡入；行高收缩 160ms，cubic-bezier(.4,0,1,1)。焦点移到该行第一个动作，不丢焦点。')}
      </div>
      <p class="note" style="margin:0 24px 24px">减少动态效果：不做淡入与行高补间，直接换内容；进行中图形不旋转，改为静态沙漏字形 + 状态词（换形是状态，旋转是运动）。读屏：状态行 role=status，aria-live=polite。</p>`
    );
  },
  flow: () => {
    const st = (items) =>
      items
        .map(
          ([n, t, k]) =>
            `<span class="step" ${k ? `data-kind="${k}"` : ''}><span class="n">${n}</span>${t}</span>`,
        )
        .join('<span class="arrow">→</span>');
    return (
      caption(
        'B-FLOW',
        '从零到第一轮的点击路径（已配 API 主模型、两款 CLI 均已安装；不含浏览器内操作）',
      ) +
      `<div class="flow">
      <div><h3>现状 · 单个引擎</h3><div class="sub">入口在「插件」里；首屏空白；授权要先点不走授权的「重新检测」</div>
      <div class="steps">${st([
        [1, '打开设置'],
        [2, '插件'],
        [3, '本机编程助手 → 设置'],
        [4, '重新检测'],
        [5, '授权运行'],
        [6, '弹窗：授权并检查'],
        [7, '打开模型下拉'],
        [8, '选引擎模型'],
        [9, '工作区同意卡'],
      ])}<span class="total">9 次；第二个引擎再 +3（4–6），合计 12</span></div></div>
      <div><h3>现状 · 未登录</h3><div class="steps">${st([
        ['∞', '自己开终端运行登录命令', 'dead'],
        ['', '回来重新检测'],
      ])}<span class="total">应用内无路可走</span></div></div>
      <div><h3>新 · 单个引擎（已在终端登录）</h3><div class="sub">入口在「模型」组；打开即自动检测</div>
      <div class="steps">${st([
        [1, '打开设置'],
        [2, '模型供应商（滚到本节）'],
        [3, '使用本机账号'],
        [4, '弹窗：授权并检查'],
        [5, '打开模型下拉'],
        [6, '选引擎模型'],
        [7, '工作区同意卡'],
      ])}<span class="total">7 次；第二个引擎再 +2，合计 9</span></div></div>
      <div><h3>新 · 未登录</h3><div class="steps">${st([
        [3, '使用本机账号'],
        [4, '弹窗：授权并检查'],
        [5, '登录'],
        ['', '浏览器完成登录', 'ext'],
        ['', '自动检测 → 可用'],
      ])}<span class="total">比已登录多 1 次点击（D-B3 合并授权时）</span></div></div>
      <div><h3>新 · 从输入框恢复行（已选过该引擎、授权失效等）</h3><div class="steps">${st([
        [1, '恢复行：使用本机账号 / 登录'],
        [2, '弹窗确认（仅授权时）'],
        [3, '发送'],
      ])}<span class="total">不离开输入框</span></div></div>
      <div><h3>升级梅莉或 CLI 自动更新之后</h3><div class="steps">${st([[0, 'A2 按入口授权后不再失效']])}<span class="total">现状每次升级每引擎重走 3 次以上</span></div></div>
      <p class="note">剩下的大头是平台授权弹窗（安全确认，不可省）与模型下拉/同意卡（不在本片范围：下拉空态提示与“新会话记住引擎”已明确不做，归 C1）。若批准 D-B4「一键授权两款」，两款合计可再降到 7。</p>
      </div>`
    );
  },
};

document.getElementById('root').innerHTML = (SCREENS[SCREEN] ?? SCREENS['s1-first'])();
