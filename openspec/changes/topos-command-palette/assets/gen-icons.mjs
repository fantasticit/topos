/**
 * 从已装的 `lucide-react`（ISC）里取出设计稿要用的那几十个图标，生成 `icons.js` sprite。
 *
 * **为什么要生成而不是手抄 path**：稿子上的图标必须与应用界面是同一套，手抄一条 `d`
 * 属性抄错了没有任何一处会报错，而图上那个图标就永远和产品里的不一样。
 *
 * 用法（在本目录下）：node gen-icons.mjs，随后跑一次 prettier --write icons.js
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ICONS = fileURLToPath(
  new URL(
    '../../../../packages/topos-app/node_modules/lucide-react/dist/esm/icons/',
    import.meta.url,
  ),
);
const NAMES = [
  'search',
  'x',
  'corner-down-left',
  'plus',
  'message-square',
  'folder',
  'file-text',
  'settings',
  'bot',
  'library',
  'layout-grid',
  'panel-left',
  'panel-right',
  'loader',
  'clock',
  'message-circle-question',
  'circle-alert',
  'archive',
  'arrow-right',
  'chevron-right',
  'square',
  'refresh-cw',
  'list-filter',
  'moon',
  'maximize',
  'command',
  'circle-check',
  'users',
  'list-todo',
  'book-open',
  'keyboard',
  'sparkles',
  'arrow-up',
  'arrow-down',
  'file-search',
  'type',
  'trash-2',
  'pin',
  'globe',
];

const symbols = NAMES.map((name) => {
  const source = readFileSync(`${ICONS}${name}.js`, 'utf8');
  const from = source.indexOf('__iconNode = [');
  const body = source.slice(from, source.indexOf('];', from) + 1).replace('__iconNode = ', '');
  const nodes = JSON.parse(body.replace(/(\w+):/g, '"$1":').replace(/'/g, '"'));
  const inner = nodes
    .map(([tag, attrs]) => {
      const props = Object.entries(attrs)
        .filter(([key]) => key !== 'key')
        .map(([key, value]) => `${key}="${value}"`)
        .join(' ');
      return `<${tag} ${props}/>`;
    })
    .join('');
  return `<symbol id="i-${name}" viewBox="0 0 24 24">${inner}</symbol>`;
}).join('');

const sprite = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">${symbols}</svg>`;
writeFileSync(
  fileURLToPath(new URL('icons.js', import.meta.url)),
  `/**
 * lucide-react v0.511.0（ISC）的图标节点导出为 sprite，供静态设计稿使用。
 * **由 gen-icons.mjs 生成，不要手改。**
 */
/* global document: readonly */
document.addEventListener('DOMContentLoaded', () => {
  document.body.insertAdjacentHTML('afterbegin', '${sprite.replace(/'/g, "\\'")}');
});
`,
);
process.stdout.write(`icons: ${NAMES.length}\n`);
