/**
 * 输入框 + 授权条的实拍。
 *
 * **CSS 不重打，产线样式表整份注入**（只脱掉 CSS Module 的 `:global(...)` 壳），骨架照
 * `AppComposer` 的真实 DOM 摆。照初稿重画一遍的图只能证明我会画图，证不了这两层
 * 到底贴不贴合——而「贴不贴合」正是这次要修的东西。
 *
 * 骨架跟着产线 DOM 走：`before-*.png` 是授权条还在卡外面时用这个脚本拍的，
 * `after-*.png` 是它进到卡里之后拍的。用法：`node shoot-composer.mjs <输出前缀>`。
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

const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({
    viewport: { width: 960, height: 210 },
    deviceScaleFactor: 3,
  });
  await page.setContent(
    `<html data-theme="${scheme}"><style>${styles}${SKELETON}</style>${BODY}</html>`,
  );
  await page.screenshot({
    path: fileURLToPath(new URL(`${prefix}-${scheme}.png`, import.meta.url)),
  });
  await page.close();
}

await browser.close();
