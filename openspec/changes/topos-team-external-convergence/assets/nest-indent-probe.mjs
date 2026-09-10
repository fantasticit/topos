/**
 * **量缩进用的静态夹具**（不是实机截图，也不是 UX 初稿）。
 *
 * jsdom 不做布局，"成员段到底缩了几个像素"在用例里量不出来。这份脚本把**真实的**
 * `tokens.css` 与 `app-transcript.module.css` 拼进一页静态 HTML，交给无头 Chrome 量：
 * CSS 模块的类名在源码里就是明文，`:global(...)` 剥掉外壳即可；颜色**一处字面量都没有**
 * ——tokens 是从仓库里读出来的那一份，不是抄的。
 *
 * 用法（在本目录下）：
 *
 * ```
 * node nest-indent-probe.mjs /tmp/probe-light.html light 880
 * "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
 *   --window-size=1000,1000 --user-data-dir=/tmp/probe-chrome \
 *   --screenshot=probe-nest-indent-light-v1.png /tmp/probe-light.html
 * ```
 *
 * 页面底部那块等宽小字是探针输出：每一轮的左边缘、宽度与状态胶囊解析出来的颜色。
 * 成员段与团长段的 `left` 之差就是缩进。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../../../packages/topos-app/src');
const OUT = process.argv[2];
const scheme = process.argv[3] === 'dark' ? " data-scheme='dark'" : '';
const width = process.argv[4] ?? '880';

const tokens = readFileSync(path.join(SRC, 'shared/theme/tokens.css'), 'utf8');
const sheet = readFileSync(
  path.join(SRC, 'features/conversation/ui/transcript/app-transcript.module.css'),
  'utf8',
).replace(/:global\(([^)]*)\)/g, '$1');

function turn(owner, state, name, via, where, body) {
  const capsule =
    state === 'settled'
      ? ''
      : `<span class="turnState" data-turn-state="${state}"><i></i>${state}</span>`;
  const viaLine = via === '' ? '' : `<span class="via" data-turn-via="${via}">${via}</span>`;
  const whereCell =
    where === ''
      ? ''
      : `<span class="externalWhere" data-external-where="${where}">${where}</span>`;
  return `<article class="assistant${owner === 'host' ? '' : ' externalTurn'}" data-role="assistant"
  data-turn-owner="${owner}" data-turn-state="${state}">
  <header class="head"><span class="avatar"></span><div class="meta">
    <span class="name">${name}</span>${viaLine}
    <div class="statusLine">${capsule}</div>
  </div>${whereCell}</header>
  <div class="body"><div class="md"><p>${body}</p></div></div>
</article>`;
}

writeFileSync(
  OUT,
  `<!doctype html>
<html${scheme}><head><meta charset="utf-8"><style>
${tokens}
/* antd 的 reset 在真实应用里就是这一条；夹具里补上，否则量到的是 content-box 的宽度。 */
* { box-sizing: border-box; }
body { margin: 0; background: hsl(var(--background)); color: hsl(var(--foreground)); font-family: system-ui, sans-serif; }
.probe { margin: 20px 0 0 39px; width: fit-content; border: 1px solid hsl(var(--border)); font: 11px/1.5 monospace; white-space: pre; background: hsl(var(--card)); padding: 6px; }
${sheet}
</style></head><body>
<div class="conversationPane" style="width:${width}px">
  <div class="list">
    ${turn('host', 'awaiting-member', '象外', '', '', '这批改动我拆成两件事同时办。')}
    ${turn('member', 'running', '复核', 'Claude Code', '/repo/nslide', '三个新文件已经读完，正在把 16 条用例跑一遍。')}
    ${turn('member', 'needs-input', '勘察', 'Claude Code', '/repo', '要不要我继续跑那条最慢的用例？')}
    ${turn('external', 'completed', 'Claude Code', '', '/repo', '已经核对完未提交的改动集。')}
    ${turn('host', 'settled', '象外', '', '', '两位都回来了，结论如下。')}
  </div>
</div>
<pre class="probe" id="out"></pre>
<script>
const rows = [...document.querySelectorAll('article')].map((t) => {
  const box = t.getBoundingClientRect();
  const capsule = t.querySelector('.turnState');
  const cs = capsule ? getComputedStyle(capsule) : null;
  return [
    t.dataset.turnOwner.padEnd(8),
    t.dataset.turnState.padEnd(16),
    'left=' + box.left.toFixed(1),
    'w=' + box.width.toFixed(1),
    cs ? 'tone=' + cs.color + ' bg=' + cs.backgroundColor : 'no-capsule',
  ].join(' ');
});
const list = document.querySelector('.list').getBoundingClientRect();
rows.unshift('list left=' + list.left.toFixed(1) + ' w=' + list.width.toFixed(1));
rows.unshift('viewport=' + window.innerWidth + ' scheme=' + (document.documentElement.dataset.scheme || 'light'));
document.getElementById('out').textContent = rows.join('\\n');
</script>
</body></html>`,
);
