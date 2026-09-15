/**
 * 输入框 + 授权条的实拍。
 *
 * **CSS 不重打，产线样式表整份注入**（只脱掉 CSS Module 的 `:global(...)` 壳），骨架照
 * `AppComposer` 的真实 DOM 摆。照初稿重画一遍的图只能证明我会画图，证不了这两层
 * 到底贴不贴合——而「贴不贴合」正是这次要修的东西。
 *
 * 骨架跟着产线 DOM 走，所以**这一版只拍得出 after**；`before-light.png` 是改动之前用当时
 * 那一版骨架（授权条是 `.body` 的兄弟）拍的。要复现它：把骨架里的 `.grant` 挪回 `.body`
 * 外面，并换上实现提交**之前**那一版 `external-grant.module.css`（该提交的父提交里那份）。
 * **改动前的暗色没有留图**——那一轮当时用的是 `data-theme`，渲染出来的其实是亮色。
 *
 * 用法：
 *
 * ```
 * PLAYWRIGHT_MODULE="$PWD/node_modules/.pnpm/playwright@1.62.1/node_modules/playwright" \
 *   node openspec/changes/topos-external-grant-radius/assets/shoot-composer.mjs after
 * ```
 */
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
/**
 * **两份样式表里都有一个顶层 `.body`**（卡一个、授权条的展开体一个）。产线走 CSS Module
 * 各自哈希，拼在一起就不会——后者在后，卡会被套上展开体的 grid 规则。所以注入前把授权条
 * 那一份里的 `.body` 改名；骨架里也不用它。
 */
const renameGrantBody = (css) => css.replace(/\.body\b/g, '.grantBody');
const styles = [
  unwrap(readFileSync(new URL('shared/theme/tokens.css', root), 'utf8')),
  unwrap(
    readFileSync(
      new URL('features/conversation/ui/composer/app-composer.module.css', root),
      'utf8',
    ),
  ),
  renameGrantBody(
    unwrap(
      readFileSync(
        new URL('features/conversation/ui/composer/external-grant.module.css', root),
        'utf8',
      ),
    ),
  ),
].join('\n');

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
 * 这里量真实布局：左右下三边**正好贴在卡的边框内沿**（与卡的边框宽度等值比较，不是一个
 * 绝对值窗口——那样"条比卡宽 1px"会照样通过），两个下角都要与卡一样圆。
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
    /* eslint-disable no-undef */
    const cardStyle = getComputedStyle(card);
    const grantStyle = getComputedStyle(grant);
    /* eslint-enable no-undef */
    const parse = (value) => Number.parseFloat(value);
    return {
      left: grantBox.left - cardBox.left,
      right: cardBox.right - grantBox.right,
      bottom: cardBox.bottom - grantBox.bottom,
      border: {
        left: parse(cardStyle.borderLeftWidth),
        right: parse(cardStyle.borderRightWidth),
        bottom: parse(cardStyle.borderBottomWidth),
      },
      radius: {
        start: parse(grantStyle.borderEndStartRadius),
        end: parse(grantStyle.borderEndEndRadius),
      },
      cardRadius: parse(cardStyle.borderEndStartRadius),
    };
  });
  if (box === null) {
    throw new Error('骨架里没有卡或授权条。');
  }
  /*
   * **与卡的边框宽度等值比较，不是一个绝对值窗口。**
   *
   * 写成 `Math.abs(gap) > 1.5` 的话，"条比卡宽 1px"（盖住卡的描边、下半段又断掉）
   * 会照样通过——方向性就这么丢了。这里要的是"正好贴在边框内沿"。
   */
  for (const [edge, gap, border] of [
    ['左', box.left, box.border.left],
    ['右', box.right, box.border.right],
    ['下', box.bottom, box.border.bottom],
  ]) {
    if (Math.abs(gap - border) > 0.5) {
      throw new Error(`授权条没有贴在卡的${edge}边框内沿：差 ${gap}px，应为 ${border}px。`);
    }
  }
  /*
   * **两个下角都要判，且要判到"和卡一样圆"**：只看左下角、只判非零的话，右下角被设成 0
   * 或两角都设成 1px 都能蒙混过去——而那正是这次要修的那一类毛病。
   */
  for (const [corner, radius] of [
    ['左下', box.radius.start],
    ['右下', box.radius.end],
  ]) {
    if (Math.abs(radius - box.cardRadius) > 1) {
      throw new Error(
        `授权条的${corner}角与卡对不上：${radius}px vs 卡的 ${box.cardRadius}px，那个角会露出来。`,
      );
    }
  }
}

const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

/*
 * **先落临时目录，两轮都过了再搬进 assets。** 直接写目的地的话，暗色那一轮出错时仓库里
 * 会留下一张新的亮色图配一张过期的暗色图，只有比对工作树才看得出来。
 */
const staging = mkdtempSync(path.join(tmpdir(), 'topos-grant-'));
const shots = [];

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
  const name = `${prefix}-${scheme}.png`;
  await page.screenshot({ path: path.join(staging, name) });
  shots.push(name);
  await page.close();
}

await browser.close();

for (const name of shots) {
  renameSync(path.join(staging, name), fileURLToPath(new URL(name, import.meta.url)));
}
