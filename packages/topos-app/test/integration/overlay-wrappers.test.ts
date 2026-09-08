import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
/** 包装自己要用 antd 的真身。 */
const ALLOWED = new Set([path.join(srcRoot, 'shared/ui/AppOverlay.tsx')]);

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

/**
 * 判据落在**导入**上而不是标签写法上。
 *
 * 扫 `<Modal` 那种写法拦不住几种真实的绕法：`import { Modal as AntModal }`、
 * `createElement(Modal, …)`、以及 antd 自己推荐的 `Modal.useModal()` / `App.useApp()`
 * 那两个 hook 形态（静态 `Modal.confirm` 在开发模式下会被 antd 主动告警，因此「照 antd
 * 的建议改成 hook 版」是最可能发生的演化）。反过来它还会误伤注释与字符串——这个仓库
 * 到处是中文长注释。拿不到 `Modal` / `Drawer` 这两个名字，上面每一种绕法都无从谈起。
 *
 * 为什么要拦：「此刻有没有浮层开着」靠的是应用自己的账本（`overlay-registry.ts`），
 * 而记账挂在 `AppModal` / `AppDrawer` / `confirmOverlay` 上。不在账上的浮层开着时，
 * 应用快捷键会从它背后穿过去。
 */
function importsOverlayFromAntd(text: string): boolean {
  const imports = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]antd['"]/g)];
  return imports.some((match) =>
    (match[1] ?? '')
      .split(',')
      .map(
        (name) =>
          name
            .trim()
            .split(/\s+as\s+/)[0]
            ?.trim() ?? '',
      )
      .some((name) => name === 'Modal' || name === 'Drawer'),
  );
}

/**
 * 具名导入之外还有四条路能拿到 antd 的浮层：整包命名空间、动态 `import('antd')`（本仓的
 * 用例里就在用这个写法，是最现实的一条）、深路径 `antd/es/modal`、以及 CommonJS 的
 * `require`。四条一并禁掉，判据才配得上「拿不到那两个名字」这句话。
 */
function reachesAntdSideways(text: string): boolean {
  return (
    /import\s+\*\s+as\s+\w+\s+from\s*['"]antd['"]/.test(text) ||
    /import\s*\(\s*['"]antd['"]\s*\)/.test(text) ||
    /from\s*['"]antd\/(?!locale\/)/.test(text) ||
    /require\s*\(\s*['"]antd['"]\s*\)/.test(text)
  );
}

it('浮层组件只有包装那一处从 antd 取，别处一律走包装', () => {
  const offenders = filesUnder(srcRoot)
    .filter((file) => !ALLOWED.has(file))
    .filter((file) => {
      const text = readFileSync(file, 'utf8');
      return importsOverlayFromAntd(text) || reachesAntdSideways(text);
    })
    .map((file) => path.relative(srcRoot, file));
  expect(offenders).toEqual([]);
});

/**
 * `App.useApp()` 与 `Modal.useModal()` 交出来的 `modal.confirm` 同样不经过包装。它们今天
 * 一处都没有，登记在这里是为了让第一处出现时红一次，而不是等到快捷键失效才被发现。
 */
it('确认框不走 antd 的 hook 形态', () => {
  const offenders = filesUnder(srcRoot)
    .filter((file) => !ALLOWED.has(file))
    .filter((file) => /\b(?:useApp|useModal)\s*\(\s*\)/.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(srcRoot, file));
  expect(offenders).toEqual([]);
});

it('允许语言包，但仍拦截浮层的深路径导入', () => {
  expect(reachesAntdSideways("import zhCN from 'antd/locale/zh_CN'")).toBe(false);
  expect(reachesAntdSideways("import Modal from 'antd/es/modal'")).toBe(true);
  expect(reachesAntdSideways("import Drawer from 'antd/lib/drawer'")).toBe(true);
});
