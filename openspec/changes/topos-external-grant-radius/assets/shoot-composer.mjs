/**
 * 输入框 + 授权条的实拍。
 *
 * **CSS 不重打，产线样式表整份注入**（只脱掉 CSS Module 的 `:global(...)` 壳），骨架照
 * `AppComposer` 的真实 DOM 摆。照初稿重画一遍的图只能证明我会画图，证不了这两层
 * 到底贴不贴合——而「贴不贴合」正是这次要修的东西。
 *
 * 骨架跟着产线 DOM 走，所以**这一版只拍得出 after**；`before-*.png` 是改动之前用当时那
 * 一版骨架（授权条是 `.body` 的兄弟）拍的。要复现它，把骨架里的 `.grant` 挪回 `.body`
 * 外面，并换上改动前那一版 `external-grant.module.css`。
 *
 * 用法：
 *
 * ```
 * PLAYWRIGHT_MODULE="$PWD/node_modules/.pnpm/playwright@1.62.1/node_modules/playwright" \
 *   node openspec/changes/topos-external-grant-radius/assets/shoot-composer.mjs after
 * ```
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const prefix = process.argv[2];
if (prefix === undefined) {
  throw new Error('请给一个输出前缀，例如 before / after。');
}

const root = new URL('../../../../packages/topos-app/src/', import.meta.url);
const unwrap = (css) => css.replace(/:global\(([^)]*)\)/g, '$1');
const styles = [
  'shared/theme/tokens.css',
  'features/conversation/ui/composer/app-composer.module.css',
  'features/conversation/ui/composer/external-grant.module.css',
]
  .map((name) => unwrap(readFileSync(new URL(name, root), 'utf8')))
  .join('\n');

const SKELETON = `
body { margin: 0; padding: 28px; background: hsl(var(--background)); font: 13px/1.6 system-ui, 'PingFang SC', sans-serif; }
.stage { width: 900px; }
.toolbarRow { display: flex; align-items: center; gap: 12px; padding: 6px 0 2px; color: hsl(var(--foreground) / 0.55); }
.send { margin-left: auto; width: 34px; height: 34px; border-radius: 999px; background: hsl(var(--foreground)); }
.editorLine { padding: 2px 0 8px; color: hsl(var(--foreground) / 0.45); }
`;

const BODY = `
<div class="stage">
  <form class="form">
    <div data-glass-layer="content">
      <div class="body">
        <div class="editorLine">输入任务描述；@ 引用文件，/ 调用技能与专家</div>
        <div class="toolbarRow"><span>＋</span><span>回形针</span><span>topos ⌄</span><span class="send"></span></div>
        <div class="grant" data-external-grant="true" data-external-grant-level="unrestricted" data-external-grant-state="ready" data-external-grant-open="false">
          <div class="head">
            <span class="mark">!</span>
            <span class="summary">发送后立即授权 <strong>Codex</strong> 执行本次任务，范围为 <em class="scope">不受限制</em>：可以读写当前登录账户能访问的任何文件；目录不构成强制边界。<span class="term">仅本次任务</span></span>
            <span class="disclose ant-btn">查看并调整 ⌄</span>
          </div>
        </div>
      </div>
    </div>
  </form>
</div>`;

/**
 * **几何自检：授权条必须真的铺到卡的边界上。**
 *
 * 「它在卡里」与「它铺满卡」是两件独立的事，而用例只守得住前一半——把那行负外边距删掉，
 * 三条结构用例一条都不红，屏幕上米色条却会缩成卡中间一块四角全圆的小方块（比改动前更难看）。
 * 这里量真实布局：左右下三边贴在卡的边框内沿（1px 之内），下两角的圆角非零。
 */
async function assertFlush(page) {
  const box = await page.evaluate(() => {
    /* eslint-disable no-undef */
    const card = document.querySelector('.body');
    const grant = document.querySelector('.grant');
    /* eslint-enable no-undef */
    if (card === null || grant === null) {
      return null;
    }
    const cardBox = card.getBoundingClientRect();
    const grantBox = grant.getBoundingClientRect();
    return {
      left: grantBox.left - cardBox.left,
      right: cardBox.right - grantBox.right,
      bottom: cardBox.bottom - grantBox.bottom,
      /* eslint-disable-next-line no-undef */
      radius: Number.parseFloat(getComputedStyle(grant).borderEndStartRadius),
    };
  });
  if (box === null) {
    throw new Error('骨架里没有卡或授权条。');
  }
  for (const [edge, gap] of [
    ['左', box.left],
    ['右', box.right],
    ['下', box.bottom],
  ]) {
    if (Math.abs(gap) > 1.5) {
      throw new Error(`授权条没有铺到卡的${edge}边界：差 ${gap}px（应在 1px 边框之内）。`);
    }
  }
  if (box.radius === 0) {
    throw new Error('授权条没有收下圆角，卡的下两角会露出方角。');
  }
}

const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({
    viewport: { width: 960, height: 210 },
    deviceScaleFactor: 3,
  });
  /*
   * **暗色走 `data-scheme`**，与产线 `tokens.css` 的 `:root[data-scheme='dark']` 同一个
   * 选择器。此前写的是 `data-theme`——那个属性全仓没有任何规则认它，于是"暗色"那一轮
   * 渲染的仍是亮色，两张图逐字节相同，而当时没有任何一处说得出问题。
   */
  await page.setContent(
    `<html data-scheme="${scheme}"><style>${styles}${SKELETON}</style>${BODY}</html>`,
  );
  await assertFlush(page);
  await page.screenshot({
    path: fileURLToPath(new URL(`${prefix}-${scheme}.png`, import.meta.url)),
  });
  await page.close();
}

await browser.close();
