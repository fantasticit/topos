import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copy, elements, screens, futureScreens, version } from './catalog.mjs';
const change = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
async function filesAt(directory) {
  const result = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (item.name === 'rejected-v1') {
      continue;
    }
    const path = resolve(directory, item.name);
    result.push(...(item.isDirectory() ? await filesAt(path) : [path]));
  }
  return result;
}
const files = await filesAt(change);
const registry = [...elements, ...copy];
const ids = registry.map(([id]) => id);
const approval = await readFile(resolve(change, 'approval.md'), 'utf8');
if (ids.length !== new Set(ids).size) {
  errors.push('审批编号重复');
}
if (copy.length > 30) {
  errors.push('新增文字超过30条');
}
for (const [id, screen] of registry) {
  if (futureScreens.some(([future]) => future === screen)) {
    errors.push('P4混入本轮审批');
  }
  const matches = approval.match(new RegExp(`\\| ${id} \\| 待批 \\|`, 'g')) ?? [];
  if (matches.length !== 1) {
    errors.push(`${id} 缺少唯一待批行`);
  }
}
for (const file of files.filter((path) => /\.(md|html|mjs|tsx?|css)$/.test(path))) {
  const source = await readFile(file, 'utf8');
  if (/\/(?:Users|home)\/[^/\s]+/u.test(source)) {
    errors.push('含真实主目录形式');
  }
  if (/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/u.test(source)) {
    errors.push('含邮箱形式');
  }
  if (!file.endsWith('.md')) {
    continue;
  }
  for (const match of source.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    const link = match[1];
    if (/^(?:https?:|plugin:)/.test(link)) {
      continue;
    }
    if (
      !(await stat(resolve(dirname(file), link)).then(
        () => true,
        () => false,
      ))
    ) {
      errors.push(`失效文档链接：${link}`);
    }
  }
}
const css = await readFile(resolve(change, 'drafts/style.css'), 'utf8');
if (/#(?:[\da-f]{3}){1,2}\b|\b(?:rgb|hsl)a?\(\s*\d/i.test(css)) {
  errors.push('夹具样式含颜色字面量');
}
const fixture = await readFile(resolve(change, 'drafts/session-engines.fixture.tsx'), 'utf8');
for (const name of [
  'AppShell',
  'AppSidebar',
  'ConversationWorkspace',
  'WorkspaceHeader',
  'AppComposer',
]) {
  if (!fixture.includes(`<${name}`)) {
    errors.push(`未挂真实组件：${name}`);
  }
}
const extensions = await readFile(resolve(change, 'drafts/draft-extensions.tsx'), 'utf8');
for (const match of extensions.matchAll(/(?:candidate|id=)[('"{]*'(N\d+)'/g)) {
  if (!ids.includes(match[1])) {
    errors.push(`未登记新增文字：${match[1]}`);
  }
}
const counts = screens.map(([screen]) => ({
  screen,
  elements: elements.filter((item) => item[1] === screen).length,
  copy: copy.filter((item) => item[1] === screen).length,
}));
process.stdout.write(
  `${JSON.stringify({ status: errors.length ? 'fail' : 'static-materials-pass', pending: registry.length, newCopy: copy.length, counts, screenshotsActualCurrent: files.filter((path) => path.endsWith('.png') && path.includes(`-${version}-`)).length, screenshotsPlannedCurrent: screens.length * 8, errors, limitation: '仅静态材料检查，不证明浏览器或真实产品通过' }, null, 2)}\n`,
);
if (errors.length) {
  process.exitCode = 1;
}
