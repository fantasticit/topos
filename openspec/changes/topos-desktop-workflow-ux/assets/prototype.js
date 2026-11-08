/* eslint-env browser */
const q = (s) => document.querySelector(s);
const root = document.documentElement;
const query = new URLSearchParams(location.search);
const icons = {
  plus: 'M12 5v14M5 12h14',
  search: 'M16 16l4 4m-2-9a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  inbox: 'M4 5h16l2 10v4H2v-4L4 5Zm-2 10h6l2 2h4l2-2h6',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3Z',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  chevron: 'm9 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  panel: 'M3 5h18v14H3Zm12 0v14',
  spark: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z',
  shield: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6Zm0 5v4m0 4h.01',
  file: 'M6 3h8l4 4v14H6Zm8 0v5h4m-9 5h6m-6 4h6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  check: 'm5 12 5 5 9-10',
};
const svg = (name, cls = '') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const file = '发布前检查清单.md';
const samples = {
  review: {
    title: '发布前检查',
    state: 'waiting',
    draft: '清单里加一项回滚负责人。',
    queue: [],
    prompt: '检查发布准备情况，把上线前必须确认的事项整理成一份清单。',
  },
  notes: {
    title: '汇总发布说明',
    state: 'done',
    draft: '',
    queue: [],
    prompt: '整理本次发布说明，先确认更新内容是否齐全。',
  },
  checks: {
    title: '核对回归记录',
    state: 'failed',
    draft: '',
    queue: [],
    prompt: '核对回归记录，标记还缺验证的模块。',
  },
  weekly: {
    title: '整理周会纪要',
    workspace: '运营协作',
    state: 'waiting',
    draft: '',
    queue: [],
    prompt: '汇总本周纪要，并确认需要跟进的事项。',
  },
  blank: { title: '新建任务', state: 'empty', draft: '', queue: [], prompt: '' },
};
if (query.get('view') === 'done') {
  samples.review.state = 'done';
}
let active = ['review', 'notes', 'checks', 'blank'].includes(query.get('view'))
  ? query.get('view')
  : 'review';
let panel = null;
let panelTrigger;
let dialogTrigger;
let navTrigger;
let scale = 15;
const work = () => samples[active];
const titleOf = () => work().title;
const workspaceOf = (task) => task.workspace ?? '产品发布';
const filenameOf = () => (active === 'weekly' ? '周会跟进清单.md' : file);
const waiting = () => Object.entries(samples).filter(([, t]) => t.state === 'waiting');
const busy = () => ['waiting', 'running'].includes(work().state);
const say = (message) => {
  q('#live').textContent = message;
};
const brand = () =>
  document.querySelectorAll('[data-brand]').forEach((el) => {
    const dark = root.dataset.scheme === 'dark' ? '-dark' : '';
    el.src = `../../../../packages/topos-app/src/assets/xiaoda-${el.dataset.brand}${dark}.png`;
  });
function theme(value) {
  root.dataset.scheme = value;
  brand();
}
function renderList() {
  q('#count').textContent = waiting().length || '';
  const renderTask = ([id, t]) => {
    const label = {
      waiting: '待审批',
      running: '执行中',
      failed: '失败',
      stopped: '已停止',
      denied: '已拒绝',
    }[t.state];
    return `<button class="task" data-act="task" data-id="${id}" aria-current="${id === active}"><span>${esc(t.title)}</span>${label ? `<small>${label}</small>` : ''}</button>`;
  };
  const grouped = Object.groupBy(
    Object.entries(samples).filter(([id, t]) => id !== 'blank' || t.state !== 'empty'),
    ([, t]) => workspaceOf(t),
  );
  q('#tasks').innerHTML = Object.entries(grouped)
    .map(
      ([name, entries]) =>
        `<section><div class="workspace-title">${svg('folder')}${name}</div>${entries.map(renderTask).join('')}</section>`,
    )
    .join('');
}
const agent = () =>
  '<div class="agent"><img alt="" src="../../../../packages/topos-app/src/assets/xiaoda-mark.png" data-brand="mark">小搭</div>';
const evidence = (title, text) =>
  `<details name="proof"><summary>${svg('chevron', 'closed')}${svg('down', 'opened')}${title}</summary><p class="evidence">${text}</p></details>`;
function process(state) {
  if (active === 'weekly') {
    return '<div class="process"><p>已核对会议纪要与跟进记录。</p></div>';
  }
  return `<div class="process" aria-label="执行过程"><p class="process-head">${state === 'running' ? '正在整理交付文件' : '已检查 3 项资料'}</p>
    ${evidence('核对发布计划与回滚说明', '发布窗口已确认，回滚负责人尚未填写。')}
    ${evidence('检查回归记录', '核心路径已验证，兼容性验证仍待复核。')}</div>`;
}
function approval() {
  return `<section class="request" id="request" aria-labelledby="request-title">
    <div class="request-status"><span class="warn">${svg('shield')}</span>等待审批</div>
    <h2 id="request-title" tabindex="-1">允许创建检查清单？</h2>
    <p><code>交付物/${filenameOf()}</code></p>
    <p class="muted">在「${workspaceOf(work())}」工作区创建此文件。仅限本次操作。</p>
    <div class="actions"><button class="secondary" data-act="deny">拒绝本次</button><button class="primary" data-act="allow">允许本次</button></div>
  </section>`;
}
function response() {
  const s = work().state;
  if (s === 'waiting') {
    return `${process(s)}<p class="reply">${active === 'weekly' ? '已核对会议记录。创建跟进清单需要你的批准。' : '已找到两项上线前需要确认的事项。创建清单需要你的批准。'}</p>${approval()}`;
  }
  if (s === 'running') {
    return `${process(s)}<p class="reply">正在整理本轮结果。你可以继续输入，下一条消息会加入队列。</p><button class="secondary demo" data-act="finish">展示示例结果</button>`;
  }
  if (s === 'done' && active === 'review') {
    return `${process(s)}<h2>发布前还需确认两项</h2><p class="reply">补齐回滚负责人，并复核兼容性验证。已把检查项和确认顺序写入清单。</p>
    <div class="result"><button data-act="file">${svg('file')}<strong>${file}</strong><span>预览 ${svg('arrow')}</span></button></div>`;
  }
  if (s === 'done' && active === 'weekly') {
    return '<h2>已整理周会跟进事项</h2><p class="reply">已在「运营协作」工作区创建周会跟进清单。</p>';
  }
  if (s === 'done' && active === 'checks') {
    return '<h2>回归记录核对完成</h2><p class="reply">核心路径已复核，兼容性验证仍需补齐。</p>';
  }
  if (s === 'done') {
    return '<h2>发布说明已汇总</h2><p class="reply">本次更新与修复均有对应记录。本轮只核对了内容，没有生成文件。</p>';
  }
  if (s === 'failed') {
    return `<section class="request"><div class="request-status"><span class="bad">${svg('shield')}</span>执行失败</div><h2>无法读取回归记录</h2><p class="reply">当前工作区没有该记录的读取权限。本轮未修改文件。恢复读取权限后可重试。</p><div class="actions"><button class="secondary" data-act="retry">重试读取</button></div></section>`;
  }
  if (s === 'denied') {
    return '<h2>已拒绝本次创建</h2><p class="reply">未创建检查清单。你可以在下方要求小搭直接在对话中列出检查项。</p>';
  }
  return '<h2>本轮已停止</h2><p class="reply">已保留本轮消息。排队内容仍在下方，可以编辑后重新发送。</p>';
}
function renderQueue() {
  q('#queued').replaceChildren(
    ...work().queue.map((item, i) => {
      const row = document.createElement('div');
      row.className = 'queue-row';
      row.innerHTML = `<span>排队中 · ${esc(item)}</span><div><button type="button" data-act="edit" data-id="${i}">编辑</button><button type="button" data-act="remove" data-id="${i}">移除</button></div>`;
      return row;
    }),
  );
}
const requestObserver = new IntersectionObserver(
  ([entry]) => {
    q('#request-jump').hidden = work().state !== 'waiting' || entry.isIntersecting;
  },
  { root: q('#scroll'), threshold: 0.25 },
);
function render() {
  requestObserver.disconnect();
  q('#request-jump').hidden = true;
  q('#workspace-name').textContent = workspaceOf(work());

  const t = work();
  q('#title').textContent = titleOf();
  q('[data-act="outline"]').hidden = t.state === 'empty';
  q('[data-act="monitor"]').hidden = t.state === 'empty';
  q('#content').innerHTML =
    t.state === 'empty'
      ? '<div class="empty"><h1>你想完成什么工作？</h1><p>描述你要完成的事，小搭会在「产品发布」工作区与你一起处理。</p></div>'
      : `<h1 id="overview" tabindex="-1">${esc(t.title)}</h1><div class="prompt" id="prompt" tabindex="-1"><p>${esc(t.prompt)}</p></div><article id="reply" tabindex="-1">${agent()}${response()}</article>`;
  q('#draft').value = t.draft;
  q('#draft').placeholder =
    t.state === 'empty' ? '描述任务目标、使用的资料或希望交付的结果…' : '继续说明你希望小搭做什么…';
  q('#send').textContent = busy() ? '加入队列' : '发送';
  q('#send').className = t.state === 'waiting' ? 'secondary' : 'primary';
  q('#send').disabled = !t.draft.trim();
  if (q('#request-title')) {
    requestObserver.observe(q('#request-title'));
  }
  q('#stop').hidden = t.state !== 'running';
  renderQueue();
  renderList();
  brand();
}
function closeNav(restore = true) {
  delete q('#sidebar').dataset.open;
  q('#main').inert = false;
  if (restore) {
    navTrigger?.focus();
  }
}
function changeTask(id, focus = '#overview') {
  if (id !== active) {
    work().scroll = q('#scroll').scrollTop;
  }
  closePanel(false);
  closeNav(false);
  active = id;
  render();
  q('#scroll').scrollTop = work().scroll ?? 0;
  if (focus === '#request-title') {
    q(focus)?.focus();
  } else {
    q(focus)?.focus({ preventScroll: true });
  }
}
function state(next) {
  work().state = next;
  render();
  q('#reply')?.focus({ preventScroll: true });
}
function openDialog(title, body, trigger) {
  dialogTrigger = trigger;
  q('#dialog-body').innerHTML =
    `<header class="dialog-head"><h2 id="dialog-title">${title}</h2><button data-act="close-dialog">关闭</button></header><div class="dialog-content">${body}</div>`;
  q('#overlay').showModal();
  q('#lookup')?.focus();
}
function rows(entries, action) {
  return entries
    .map(
      ([id, t]) =>
        `<button class="row" data-act="${action}" data-id="${id}"><strong>${esc(t.title)}</strong><span class="muted">${t.state === 'waiting' ? '等待审批 · ' : ''}${workspaceOf(t)}</span></button>`,
    )
    .join('');
}
function syncCover() {
  q('#main').inert =
    q('#sidebar').dataset.open === 'true' ||
    Boolean(panel && matchMedia('(max-width: 1060px)').matches);
}
function showPanel(kind, trigger) {
  panel = kind;
  if (!q('#preview').contains(trigger)) {
    panelTrigger = trigger;
  }
  const title = kind === 'file' ? '文件预览' : '任务监控';
  const body =
    kind === 'file'
      ? `<main><small>交付物 · Markdown · 只读</small><h2>${file}</h2><p>以下两项需要在发布前确认。</p><ol><li>明确回滚负责人和替补人选。</li><li>复核兼容性验证并记录结论。</li></ol><p class="muted">发布检查 · 示例文件</p></main>`
      : `<main><h2>当前任务</h2><p>${{ waiting: '等待审批', running: '执行中', done: '已完成', failed: '执行失败', denied: '已拒绝', stopped: '已停止' }[work().state]}</p>${active === 'review' && work().state === 'done' ? '<button class="secondary" data-act="file">打开发布前检查清单</button>' : ''}</main>`;
  q('#preview').innerHTML =
    `<header><strong>${title}</strong><button data-act="close-panel">关闭</button></header>${body}`;
  q('#preview').hidden = false;
  q('.shell').dataset.preview = 'true';
  syncCover();
  q('#preview button').focus();
}
function closePanel(restore = true) {
  if (!panel) {
    return;
  }
  panel = null;
  q('#preview').hidden = true;
  delete q('.shell').dataset.preview;
  syncCover();
  if (restore) {
    (panelTrigger?.isConnected ? panelTrigger : q('[data-act="monitor"]'))?.focus();
  }
}
q('#overlay').addEventListener('close', () => {
  if (dialogTrigger?.isConnected && !q('#main').contains(document.activeElement)) {
    dialogTrigger.focus();
  }
});
const actions = {
  nav: (b) => {
    navTrigger = b;
    q('#sidebar').dataset.open = 'true';
    syncCover();
    q('[data-act="close-nav"]').focus();
  },
  'close-nav': () => closeNav(),
  'close-dialog': () => q('#overlay').close(),
  'close-panel': () => closePanel(),
  task: (b) => changeTask(b.dataset.id),
  new: () => changeTask('blank', '#draft'),
  allow: () => {
    state('running');
    say('已提交：允许本次。正在执行。');
  },
  deny: () => {
    state('denied');
    say('已提交：拒绝本次。');
  },
  finish: () => state('done'),
  retry: () => state('running'),
  stop: () => state('stopped'),
  file: (b) => showPanel('file', b),
  monitor: (b) => showPanel('monitor', b),
  inbox: (b) =>
    openDialog(
      '待处理',
      waiting().length
        ? rows(waiting(), 'go-request')
        : '<p class="muted">没有需要你处理的请求。新的审批或提问会显示在这里。</p>',
      b,
    ),
  'focus-request': () => q('#request-title')?.focus(),
  'go-request': (b) => {
    q('#overlay').close();
    changeTask(b.dataset.id, '#request-title');
  },
  search: (b) =>
    openDialog(
      '搜索任务',
      `<input id="lookup" aria-label="搜索任务名称" placeholder="输入任务名称"><div id="matches">${rows(
        Object.entries(samples).filter(([id]) => id !== 'blank'),
        'go-task',
      )}</div>`,
      b,
    ),
  'go-task': (b) => {
    q('#overlay').close();
    changeTask(b.dataset.id);
  },
  outline: (b) =>
    openDialog(
      '对话轮次',
      `<button class="row" data-act="jump" data-id="prompt"><strong>第 1 轮 · 用户委托</strong>${svg('arrow')}</button><button class="row" data-act="jump" data-id="reply"><strong>第 1 轮 · 小搭处理</strong>${svg('arrow')}</button>`,
      b,
    ),
  jump: (b) => {
    q('#overlay').close();
    const node = q(`#${b.dataset.id}`);
    node?.scrollIntoView({ block: 'center' });
    node?.focus({ preventScroll: true });
  },
  settings: (b) =>
    openDialog(
      '设置',
      `<label>外观<select id="theme"><option value="light">亮色</option><option value="dark"${root.dataset.scheme === 'dark' ? ' selected' : ''}>暗色</option></select></label><label>阅读字号<select id="scale">${[15, 17, 20].map((v) => `<option${v === scale ? ' selected' : ''}>${v}</option>`).join('')}</select></label>`,
      b,
    ),
  edit: (b) => {
    if (work().draft.trim()) {
      say('请先处理当前草稿。');
      q('#draft').focus();
      return;
    }
    work().draft = work().queue.splice(Number(b.dataset.id), 1)[0];
    render();
    q('#draft').focus();
  },
  remove: (b) => {
    work().queue.splice(Number(b.dataset.id), 1);
    renderQueue();
    q('#draft').focus();
    say('已移除排队消息。');
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) {
    actions[b.dataset.act]?.(b);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'theme') {
    theme(e.target.value);
  }
  if (e.target.id === 'scale') {
    scale = Number(e.target.value);
    root.style.setProperty('--text-size', `${scale}px`);
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'lookup') {
    const value = e.target.value.trim();
    q('#matches').innerHTML =
      rows(
        Object.entries(samples).filter(([id, t]) => id !== 'blank' && t.title.includes(value)),
        'go-task',
      ) || '<p class="muted">未找到匹配任务。</p>';
  }
  if (e.target.id === 'draft') {
    work().draft = e.target.value;
    q('#send').disabled = !work().draft.trim();
  }
});
q('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!work().draft.trim()) {
    return;
  }
  if (busy()) {
    work().queue.push(work().draft);
    work().draft = '';
    render();
    say('已加入队列。');
    return;
  }
  work().prompt = work().draft;
  work().draft = '';
  state('running');
});
q('#draft').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    q('#composer').requestSubmit();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !q('#overlay').open) {
    if (panel) {
      e.preventDefault();
      closePanel();
    } else if (q('#sidebar').dataset.open === 'true') {
      e.preventDefault();
      closeNav();
    }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !q('#overlay').open) {
    e.preventDefault();
    actions.search(q('[data-act="search"]'));
  }
});
matchMedia('(max-width: 1060px)').addEventListener('change', syncCover);
matchMedia('(max-width: 860px)').addEventListener('change', () => closeNav(false));
document
  .querySelectorAll('[data-icon]')
  .forEach((el) => el.insertAdjacentHTML('afterbegin', svg(el.dataset.icon)));
theme(query.get('theme') === 'dark' ? 'dark' : 'light');
render();
if (query.get('view') === 'done') {
  showPanel('file', q('[data-act="file"]'));
}
