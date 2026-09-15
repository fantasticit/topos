/**
 * 实现验收图。
 *
 * **CSS 不重打一遍，从产线样式表里抠出来**（`layout.module.css` 的 `.workArea` 与
 * `.previewResizeHandle` 那几条），再套在一段与真实 DOM 同构的骨架上——照着初稿重画一遍
 * 的图只能证明我会画图，证明不了那几条规则真的长这样。
 *
 * 整屏组件渲染这一次做不到：那一屏要连上后台、要有真实产物才打得开预览，
 * 无人值守复现不了。这一层取舍如实记在 `tasks.md`。
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}

const source = readFileSync(
  new URL('../../../../packages/topos-app/src/shared/ui/layout.module.css', import.meta.url),
  'utf8',
);

/**
 * 整份样式表照单注入，只把 CSS Module 的 `:global(...)` 脱壳（浏览器不认那个语法）。
 *
 * **不挑规则**：挑出来的那几条只能证明我挑对了，证不了它们在整份样式表里的实际效果
 * ——后面还有媒体查询会覆盖同一个属性。
 */
const css = source.replace(/:global\(([^)]*)\)/g, '$1');
if (!css.includes('previewResizeHandle')) {
  throw new Error('产线样式表里没有那根分隔条的规则。');
}

const TOKENS = `
:root {
  --background: 0 0% 95%;
  --foreground: 0 0% 12%;
  --muted: 0 0% 90%;
  --border: 0 0% 92%;
  --card: 0 0% 100%;
  --tone-blue: 213 85% 40%;
  --motion: 120ms cubic-bezier(0.2, 0, 0, 1);
}
body { margin: 0; font: 13px/1.6 system-ui, 'PingFang SC', sans-serif; }
.workArea {
  position: relative;
  display: grid;
  height: 220px;
  background: hsl(var(--background));
  color: hsl(var(--foreground));
  overflow: hidden;
}
.conversationColumn { display: flex; flex-direction: column; justify-content: flex-end; padding: 12px; min-width: 0; }
.bubble { align-self: flex-end; max-width: 72%; padding: 8px 12px; border-radius: 14px; background: hsl(var(--muted)); }
.composer { margin-top: 10px; padding: 10px 12px; border: 1px solid hsl(var(--border)); border-radius: 14px; background: hsl(var(--card)); color: hsl(var(--foreground) / 0.45); }
.previewColumn { min-width: 0; padding: 12px; border-left: 1px solid hsl(var(--border)); background: hsl(var(--card)); overflow: hidden; }
.slide { height: 48px; margin-bottom: 8px; border: 1px solid hsl(var(--border)); border-radius: 8px; background: hsl(var(--muted)); }
`;

const body = `
<div class="workArea" data-transcript-preview-open="true" id="area">
  <div class="conversationColumn">
    <div class="bubble">做一份 12 页的材料</div>
    <div class="composer">输入任务描述；@ 引用文件，/ 调用技能与专家</div>
  </div>
  <div class="previewResizeHandle" id="handle" role="separator" aria-label="调整预览宽度" tabindex="0"></div>
  <div class="previewColumn"><div class="slide"></div><div class="slide"></div></div>
</div>`;

const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

async function shoot(name, options = {}) {
  const page = await browser.newPage({
    viewport: { width: options.width ?? 1100, height: 260 },
    deviceScaleFactor: 2,
    ...(options.dark === true ? { colorScheme: 'dark' } : {}),
  });
  await page.setContent(
    `<style>${TOKENS}${options.dark === true ? ':root{--background:0 0% 8%;--foreground:0 0% 96%;--muted:0 0% 14%;--border:0 0% 18%;--card:0 0% 11%;--tone-blue:213 90% 70%;}' : ''}${css}</style>${body}`,
  );
  if (options.hover === true) {
    await page.hover('#handle');
  }
  if (options.focus === true) {
    await page.focus('#handle');
  }
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, import.meta.url)) });
  await page.close();
}

await shoot('implemented-idle');
await shoot('implemented-hover', { hover: true });
await shoot('implemented-focus', { focus: true });
await shoot('implemented-dark-hover', { hover: true, dark: true });
// ≤760px：预览是整屏浮层，这根条整个不该出现。
await shoot('implemented-narrow', { width: 700 });
await browser.close();
