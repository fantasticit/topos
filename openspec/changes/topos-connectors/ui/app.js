/* eslint-env browser */
import { icon, services, connections } from './data.js';
const $ = (selector) => document.querySelector(selector);
const modal = $('#modal');
const body = $('#modal-body');
const footer = $('#modal-footer');
let selected = services[0];
let filter = 'all';
let pendingDraft = '';
let trigger = null;
let toastTimer;
const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
const button = (label, action, style = 'outline') =>
  `<button class="${style}" data-action="${action}">${label}</button>`;
const mark = (service) => `<span class="service-icon ${service.id}">${icon(service.type)}</span>`;
function toast(message) {
  (modal.open ? modal : document.body).append($('#toast'));
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => {
    $('#toast').hidden = true;
  }, 4000);
}
function show(caption, content, actions) {
  $('#toast').hidden = true;
  if (!modal.open) {
    trigger = document.activeElement;
    modal.showModal();
  }
  $('#modal-caption').textContent = caption;
  body.innerHTML = content;
  footer.innerHTML = actions;
  body.scrollTop = 0;
  const target = body.querySelector('input, select, button') || $('#close');
  target.focus();
}
function close() {
  $('#toast').hidden = true;
  document.body.append($('#toast'));
  modal.close();
  body.innerHTML = '';
  footer.innerHTML = '';
  pendingDraft = '';
  if (trigger?.isConnected) {
    trigger.focus();
  }
}
modal.addEventListener('cancel', (event) => {
  event.preventDefault();
  close();
});
$('#close').innerHTML = icon('close');
$('#close').onclick = close;
$('#search-icon').innerHTML = icon('search');
$('#info-icon').innerHTML = icon('info');
function statusOf(service) {
  const c = connections[service.id];
  if (service.demo) {
    return '<span class="status">布局示例</span>';
  }
  if (!c) {
    return '<span class="status">未连接</span>';
  }
  if (c.issue) {
    return `<span class="status attention">${icon('alert')}需要处理</span>`;
  }
  if (!c.receive) {
    return '<span class="status">已暂停接收</span>';
  }
  return `<span class="status success">${icon('check')}已连接 · 1 个连接</span>`;
}
function cardAction(service) {
  if (service.demo) {
    return '<button disabled>暂未提供</button>';
  }
  const connected = Boolean(connections[service.id]);
  return `<button class="outline" data-service="${service.id}" data-open="${connected ? 'manage' : 'auth'}">${connected ? '管理' : '连接'}</button>`;
}
function cardBottom(service) {
  if (service.demo) {
    return '<span class="secondary">非已支持服务</span>';
  }
  return `<button data-service="${service.id}" data-open="detail">了解详情 ${icon('arrow')}</button>`;
}
function render() {
  const query = $('#search').value.trim().toLowerCase();
  const visible = services.filter(
    (s) =>
      (!s.demo || $('#examples').checked) &&
      `${s.name} ${s.id} ${s.capabilities}`.toLowerCase().includes(query) &&
      (filter === 'all' ||
        (filter === 'connected' && connections[s.id]) ||
        (filter === 'attention' && connections[s.id]?.issue)),
  );
  $('#grid').innerHTML = visible
    .map(
      (s) =>
        `<article class="connector-card"><div class="card-top">${mark(s)}<h2>${s.name}</h2>${cardAction(s)}</div><p class="card-copy">${s.desc}</p><div class="capabilities">${s.capabilities}</div><div class="card-bottom">${statusOf(s)}${cardBottom(s)}</div></article>`,
    )
    .join('');
  $('#connected-count').textContent = Object.keys(connections).length;
  $('#result-count').textContent =
    `${visible.length} 个连接器${$('#examples').checked ? '（含布局示例）' : ''}`;
  $('#empty').hidden = visible.length > 0;
}
function detail() {
  show(
    selected.name,
    `<div class="identity-link"><img src="../../../../packages/topos-app/src/assets/xiangwai-white-background-mark.png" alt="象外">${icon('link')}${mark(selected)}</div><div class="detail-heading"><h2 id="modal-title">连接${selected.name}</h2><p>${selected.desc}</p></div><section class="section"><h3>连接后可以</h3>${selected.features.map((f) => `<div class="feature-row">${icon('check')}<span>${f}</span></div>`).join('')}</section><div class="notice">${selected.limit}</div><section class="section"><h3>使用示例</h3><div class="examples">${selected.examples.map((e, i) => `<button class="example" data-action="example-${i}"><span>${e}</span>${icon('arrow')}</button>`).join('')}</div></section>`,
    `<span class="footer-note">权限与工作区将在下一步设置</span>${button(connections[selected.id] ? '管理连接' : '连接', connections[selected.id] ? 'manage' : 'auth', 'primary')}`,
  );
}
function steps(active) {
  return `<div class="steps"><span class="${active === 1 ? 'current' : ''}">1 授权连接</span><i></i><span class="${active === 2 ? 'current' : ''}">2 配置任务</span><i></i><span class="${active === 3 ? 'current' : ''}">3 完成</span></div>`;
}
function authMessage(state) {
  if (state === 'expired') {
    return '二维码已过期，请刷新后重新扫码。';
  }
  if (state === 'scanned') {
    return '已扫码，请在微信中确认授权。';
  }
  return '请使用微信扫描二维码，并在手机上确认。';
}
function authVisual(state) {
  if (state === 'expired') {
    return { iconName: 'alert', label: '二维码已过期' };
  }
  if (state === 'scanned') {
    return { iconName: 'circle', label: '等待手机确认' };
  }
  return { iconName: 'qr', label: '二维码示意' };
}
function auth(state = 'waiting') {
  if (selected.id === 'wecom') {
    credentials(state === 'error');
    return;
  }
  const expired = state === 'expired';
  const message = authMessage(state);
  const visual = authVisual(state);
  show(
    '连接微信',
    `${steps(1)}<div class="auth-heading"><h2 id="modal-title">在微信中连接象外</h2><p>通过 ClawBot 私聊提交任务与接收结果</p></div><div class="qr ${expired ? 'expired' : ''}">${icon(visual.iconName)}<strong>${visual.label}</strong><span>设计预览 · 不可用于实际授权</span></div><p class="center" role="status">${message}</p>${expired ? `<div class="center">${button('刷新二维码', 'refresh')}</div>` : ''}<div class="simulator"><span class="simulator-label">仅用于评审的模拟事件</span>${button('模拟已扫码', 'scanned', 'quiet')}${button('模拟确认授权', 'configure', 'quiet')}${button('模拟过期', 'expired', 'quiet')}</div>`,
    `<span class="footer-note">授权完成后，还需选择任务工作区</span>${button('取消', 'close')}`,
  );
}
function credentials(error = false, botId = '') {
  show(
    '连接企业微信',
    `${steps(1)}<h2 id="modal-title">接入企业微信智能机器人</h2><p class="form-intro">在企业微信中创建智能机器人，使用长连接方式获取机器人 ID 与密钥。</p><div class="notice">本设计采用官方 SDK 已支持的凭据接入方式。扫码配置暂未提供。</div><label class="field"><span>机器人 ID</span><input id="bot-id" autocomplete="off" placeholder="请输入机器人 ID" value="${esc(botId)}"></label><label class="field"><span>机器人密钥</span><input id="bot-secret" type="password" autocomplete="off" placeholder="请输入演示值，请勿填写真实密钥"><small>设计稿不会保存或发送凭据。</small></label><p id="credential-error" class="error" role="alert" ${error ? '' : 'hidden'}>连接未通过验证。机器人 ID 或密钥不正确；请核对企业微信中的配置后重试。</p><div class="simulator"><span class="simulator-label">仅用于评审的模拟事件</span>${button('模拟认证失败', 'credential-failure', 'quiet')}</div>`,
    `${button('取消', 'close')}${button('验证并继续', 'verify', 'primary')}`,
  );
}
function configure(editing = false) {
  const c = connections[selected.id];
  const defaultName = selected.id === 'weixin' ? '我的微信' : '工作机器人';
  show(
    editing ? '修改任务配置' : `连接${selected.name}`,
    `${steps(2)}<h2 id="modal-title">设置任务接收方式</h2><p class="form-intro">来自此连接的任务将在指定工作区中执行。</p><label class="field"><span>连接名称</span><input id="connection-name" maxlength="80" value="${esc(c?.name || defaultName)}"></label><label class="field"><span>任务工作区</span><select id="workspace"><option value="">请选择工作区</option><option ${c?.workspace === 'Topos' ? 'selected' : ''}>Topos</option><option ${c?.workspace === '日常工作' ? 'selected' : ''}>日常工作</option></select><small>演示工作区；不会使用桌面当前选择来替代此设置。</small></label>${selected.id === 'wecom' ? `<label class="field"><span>允许的成员 ID</span><input id="members" value="${esc(c?.members || '')}" placeholder="多个 ID 用逗号分隔"><small>只有指定成员可以通过此机器人提交任务。</small></label><label class="field"><span>允许的群 ID（可选）</span><input id="groups" value="${esc(c?.groups || '')}" placeholder="留空时仅接收私聊"><small>群内还需 @机器人；处理结果会在群中可见。</small></label>` : '<div class="notice">仅接收本次扫码绑定用户的 ClawBot 私聊。不会读取普通好友或微信群消息。</div>'}<label class="toggle-row"><div><strong>接收外部任务</strong><p>保存配置后开始接收新任务。</p></div><input id="receive" type="checkbox" ${c?.receive === false ? '' : 'checked'}></label><label class="toggle-row"><div><strong>将结果回复到原会话</strong><p>默认只发送最终结果，减少消息干扰。</p></div><input id="send" type="checkbox" ${c?.send === false ? '' : 'checked'}></label><p id="configuration-error" class="error" role="alert" hidden></p>`,
    `${button('返回', editing ? 'manage' : 'auth')}${button('保存配置', 'save', 'primary')}`,
  );
}
function save() {
  const name = $('#connection-name').value.trim();
  const workspace = $('#workspace').value;
  const members = $('#members')?.value.trim() || '';
  if (!name || !workspace || (selected.id === 'wecom' && !members)) {
    $('#configuration-error').textContent =
      '配置尚未完整。请填写连接名称、选择工作区，并为企业微信指定允许的成员。';
    $('#configuration-error').hidden = false;
    let target = $('#members');
    if (!name) {
      target = $('#connection-name');
    } else if (!workspace) {
      target = $('#workspace');
    }
    target.focus();
    return;
  }
  connections[selected.id] = {
    name,
    workspace,
    members,
    groups: $('#groups')?.value.trim() || '',
    receive: $('#receive').checked,
    send: $('#send').checked,
    issue: connections[selected.id]?.issue || null,
    history: connections[selected.id]?.history || false,
  };
  render();
  show(
    '连接完成',
    `${steps(3)}<div class="finish-icon">${icon('circle')}</div><div class="auth-heading"><h2 id="modal-title">连接已配置</h2><p>${esc(name)} · ${esc(workspace)}</p></div><div class="notice">${connections[selected.id].receive ? '您可以从已允许的外部会话发送一条文字任务。' : '接收任务已暂停，可在连接管理中启用。'}结果将保留在象外的任务记录中。</div><p class="secondary center section">这是模拟成功状态，尚未连接真实账号。</p>`,
    `${button('管理连接', 'manage')}${button(pendingDraft ? '查看任务草稿' : '完成', pendingDraft ? 'draft' : 'close', 'primary')}`,
  );
}
function deliveryStatus(connection) {
  if (!connection.issue) {
    return '平台已接收';
  }
  if (connection.issue === 'limited') {
    return '等待新消息';
  }
  if (connection.issue === 'recoverable') {
    return '待手动重试';
  }
  return '发送结果未确认';
}
function manage() {
  const c = connections[selected.id];
  if (!c) {
    auth();
    return;
  }
  const limited = c.issue === 'limited';
  const uncertain = c.issue === 'uncertain';
  show(
    `${selected.name} · 连接管理`,
    `<div class="connection-heading"><h2 id="modal-title">${esc(c.name)}</h2>${statusOf(selected)}</div><dl class="summary"><div><dt>绑定账号</dt><dd>${selected.id === 'weixin' ? '已绑定微信用户（演示）' : '工作机器人（演示）'}</dd></div><div><dt>任务工作区</dt><dd>${esc(c.workspace)}</dd></div><div><dt>最近接收</dt><dd>${c.history ? '今天 14:32（演示）' : '尚未收到消息'}</dd></div></dl><label class="toggle-row"><div><strong>接收外部任务</strong><p>暂停后不接收新任务，已有任务继续执行。</p></div><input id="manage-receive" type="checkbox" ${c.receive ? 'checked' : ''}></label><label class="toggle-row"><div><strong>发送处理结果</strong><p>恢复后不会自动补发暂停期间的旧结果。</p></div><input id="manage-send" type="checkbox" ${c.send ? 'checked' : ''}></label>${limited ? '<div class="notice warning" role="status">结果尚未发送。微信当前无法接收这次回复；请在微信向机器人发送一条新消息，再重试发送。</div>' : ''}${uncertain ? '<div class="notice warning" role="status">发送结果未确认。网络中断前消息可能已发送；请先查看微信，重复发送可能产生相同消息。</div>' : ''}<section class="section"><h3>最近投递</h3>${c.history ? `<div class="delivery"><div class="delivery-top"><strong>任务结果 · 资料整理</strong><span class="status ${c.issue ? 'attention' : 'success'}">${deliveryStatus(c)}</span></div><p>已整理关键结论与后续需要确认的问题。</p><p class="secondary">今天 14:33 · 演示记录</p>${c.issue ? button('重试发送', 'retry', 'quiet') : ''}</div>` : '<p>尚无投递记录。收到并处理第一条任务后，结果会显示在这里。</p>'}</section><div class="simulator"><span class="simulator-label">仅用于评审的模拟事件</span>${button('模拟收到任务并回复', 'simulate-delivery', 'quiet')}${button('模拟回复失效', 'simulate-limited', 'quiet')}${limited ? button('模拟收到微信新消息', 'refresh-context', 'quiet') : ''}</div>`,
    `${button('删除连接', 'delete-confirm', 'quiet')}${button('修改配置', 'edit')}${button('完成', 'close', 'primary')}`,
  );
  $('#manage-receive').onchange = (e) => {
    c.receive = e.target.checked;
    render();
    toast(c.receive ? '已恢复接收（演示）' : '已暂停接收（演示）');
  };
  $('#manage-send').onchange = (e) => {
    c.send = e.target.checked;
    toast(c.send ? '已恢复发送，旧结果等待手动选择（演示）' : '已暂停发送（演示）');
  };
}
function custom() {
  show(
    '自定义连接器',
    '<h2 id="modal-title">连接外部工具服务</h2><p class="form-intro">通过现有 MCP 服务功能添加或导入配置，让象外在任务中使用外部工具。</p><div class="notice">此方式提供工具调用，不会自动接收微信等应用中的聊天任务。服务的测试、启用和授权仍在「MCP 服务」中管理。</div>',
    `${button('取消', 'close')}${button('前往添加 MCP 服务', 'mcp-destination', 'primary')}`,
  );
}
function draft() {
  show(
    '任务草稿',
    `<h2 id="modal-title">示例已填入草稿</h2><p class="form-intro">工作区：${esc(connections[selected.id]?.workspace || 'Topos')}</p><div class="notice">${esc(pendingDraft)}</div><p class="secondary section">实际产品会打开任务输入区，由您编辑后提交。本设计稿不会执行任务。</p>`,
    button('返回详情', 'detail', 'primary'),
  );
}
function retry() {
  const c = connections[selected.id];
  if (!c.send) {
    toast('发送已暂停，请先启用发送处理结果。');
    return;
  }
  if (c.issue === 'limited') {
    toast('请先在微信发送新消息；设计预览可使用“模拟收到微信新消息”。');
    return;
  }
  if (c.issue === 'uncertain') {
    show(
      '确认重复发送',
      '<h2 id="modal-title">再次发送这份结果？</h2><p class="form-intro">平台未确认上一次发送结果。再次发送可能让对方收到重复消息，请先在微信中核对。</p>',
      `${button('返回', 'manage')}${button('仍然发送', 'confirm-retry', 'primary')}`,
    );
    return;
  }
  if (c.issue === 'recoverable') {
    actions['confirm-retry']();
    return;
  }
  toast('平台已接收，无需重试。');
}
const actions = {
  close,
  detail,
  auth: () => auth(),
  manage,
  configure: () => configure(),
  edit: () => configure(true),
  save,
  custom,
  draft,
  refresh: () => auth(),
  scanned: () => auth('scanned'),
  expired: () => auth('expired'),
  'credential-failure': () => credentials(true, $('#bot-id').value),
  verify: () => {
    if (!$('#bot-id').value.trim() || !$('#bot-secret').value.trim()) {
      $('#credential-error').hidden = false;
      $('#credential-error').textContent =
        '无法开始验证。机器人 ID 或密钥尚未填写；请填写演示值后重试。';
      return;
    }
    configure();
  },
  retry,
  'confirm-retry': () => {
    if (!connections[selected.id].send) {
      toast('发送已暂停，请先启用发送处理结果。');
      return;
    }
    connections[selected.id].issue = null;
    render();
    manage();
    toast('模拟发送完成：平台已接收。');
  },
  'simulate-delivery': () => {
    const c = connections[selected.id];
    if (!c.receive || !c.send) {
      toast('请先启用接收与发送，再模拟完整闭环。');
      return;
    }
    c.history = true;
    c.issue = null;
    render();
    manage();
  },
  'simulate-limited': () => {
    connections[selected.id].issue = 'limited';
    connections[selected.id].history = true;
    render();
    manage();
  },
  'refresh-context': () => {
    connections[selected.id].issue = 'recoverable';
    render();
    show(
      '回复条件已恢复',
      '<h2 id="modal-title">已收到新的微信消息</h2><p class="form-intro">这次入站恢复了回复条件。旧结果不会自动发送，请选择是否重试。</p>',
      `${button('稍后处理', 'manage')}${button('重试这份结果', 'confirm-retry', 'primary')}`,
    );
  },
  'delete-confirm': () =>
    show(
      '删除连接',
      `<h2 id="modal-title">删除「${esc(connections[selected.id].name)}」？</h2><p class="form-intro">将停止接收并移除本地凭据，取消尚未发送的消息。历史任务会保留；正在发送的消息可能已经送达。</p>`,
      `${button('返回', 'manage')}${button('删除连接', 'delete', 'primary')}`,
    ),
  delete: () => {
    delete connections[selected.id];
    close();
    render();
    toast('连接已删除（演示）。');
  },
  'mcp-destination': () =>
    show(
      'MCP 服务 → 添加服务',
      '<h2 id="modal-title">添加 MCP 服务</h2><p class="form-intro">实际产品将在原有 MCP 服务页面继续配置。</p><dl class="summary"><div><dt>传输方式</dt><dd>本地进程或 Streamable HTTP</dd></div><div><dt>配置与凭据</dt><dd>复用现有添加／导入表单</dd></div><div><dt>后续步骤</dt><dd>保存为停用 → 测试 → 确认启用</dd></div></dl><div class="notice">这是跳转目的地示意，不是另一套 MCP 配置。</div>',
      button('返回连接器', 'close', 'primary'),
    ),
};
modal.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (!action) {
    return;
  }
  if (action.startsWith('example-')) {
    pendingDraft = selected.examples[Number(action.split('-')[1])];
    if (connections[selected.id]) {
      draft();
    } else {
      auth();
    }
    return;
  }
  actions[action]?.();
});
$('#grid').onclick = (e) => {
  const target = e.target.closest('[data-service]');
  if (!target) {
    return;
  }
  selected = services.find((s) => s.id === target.dataset.service);
  actions[target.dataset.open]();
};
$('#search').oninput = render;
$('#examples').onchange = render;
$('.filters').onclick = (e) => {
  const target = e.target.closest('[data-filter]');
  if (!target) {
    return;
  }
  filter = target.dataset.filter;
  document
    .querySelectorAll('[data-filter]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b === target)));
  render();
};
$('#clear').onclick = () => {
  $('#search').value = '';
  filter = 'all';
  document
    .querySelectorAll('[data-filter]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === 'all')));
  render();
};
$('#custom').onclick = custom;
$('#theme').onclick = () => {
  const dark = document.documentElement.classList.toggle('dark');
  document.documentElement.dataset.scheme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  $('#theme').textContent = dark ? '切换亮色' : '切换暗色';
};
$('#scenario').onchange = (e) => {
  if (modal.open) {
    close();
  }
  selected = services[e.target.value === 'wecom' || e.target.value === 'auth-error' ? 1 : 0];
  const value = e.target.value;
  if (value === 'catalog') {
    return;
  }
  if (['ready', 'limited', 'uncertain'].includes(value)) {
    connections.weixin = {
      name: '我的微信',
      workspace: 'Topos',
      receive: true,
      send: true,
      history: true,
      issue: value === 'ready' ? null : value,
    };
    render();
    manage();
    return;
  }
  ({
    detail,
    qr: () => auth(),
    expired: () => auth('expired'),
    wecom: () => credentials(),
    'auth-error': () => credentials(true),
    custom,
  })[value]?.();
};
render();
