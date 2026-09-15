/**
 * 实现验收图。
 *
 * **CSS 与 token 都不重打一遍**：`layout.module.css`、`pane-resize.module.css`、
 * `tokens.css` 三份整个注入，套在与真实 DOM 同构的骨架上——照初稿重画的图只能证明我会
 * 画图，证不了那几条规则真的长这样。上一版在这里手抄过一个 `--motion`，抄错的恰好就是
 * spec 里唯一写错的那个参数，于是那张图验收的是脚本自己。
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

const root = new URL('../../../../packages/topos-app/src/', import.meta.url);
const source = [
  readFileSync(new URL('shared/ui/layout.module.css', root), 'utf8'),
  readFileSync(new URL('shared/ui/pane-resize.module.css', root), 'utf8'),
].join('\n');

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

/*
 * **token 也不手抄。** 上一版在这里写死了一个 `--motion: 120ms ...`，而产线是
 * `160ms ease`——于是那张"实现验收"图在动效这一条上验收的是脚本自己。整份 `tokens.css`
 * 照单引进来，暗色由 `data-scheme` 切，与产线同一个选择器。
 */
const tokens = readFileSync(new URL('shared/theme/tokens.css', root), 'utf8');

/** 骨架：只补真实 DOM 的排版关系，不碰任何颜色。 */
const SKELETON = `
html, body { height: auto; overflow: visible; }
body { margin: 0; font: 13px/1.6 system-ui, 'PingFang SC', sans-serif; background: hsl(var(--background)); color: hsl(var(--foreground)); }
.workArea { position: relative; display: grid; height: 220px; grid-template-columns: minmax(0, 1fr); overflow: hidden; }
.conversationColumn { display: flex; flex-direction: column; justify-content: flex-end; padding: 12px; min-width: 0; }
.bubble { align-self: flex-end; max-width: 72%; padding: 8px 12px; border-radius: 14px; background: hsl(var(--muted)); }
.composer { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--composer-border); border-radius: 14px; background: hsl(var(--composer-surface)); color: hsl(var(--foreground) / 0.45); }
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
    `<html${options.dark === true ? ' data-scheme="dark"' : ''}><style>${tokens}${SKELETON}${css}</style>${body}`,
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
