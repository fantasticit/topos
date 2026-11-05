/* global document, getComputedStyle */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const base = fileURLToPath(new URL('../../../../', import.meta.url));
const require = createRequire(`${base}/packages/topos-app/package.json`);
const { chromium } = require('playwright');
const css = async (path) =>
  (await readFile(`${base}/${path}`, 'utf8')).replaceAll(/:global\(([^)]+)\)/g, '$1');
const tokens = await css('packages/topos-app/src/shared/theme/tokens.css');
const field =
  '<input value="较长字段与当前值" style="width:100%;min-width:0;box-sizing:border-box">';
const cases = [
  [
    'command-close',
    'topos-app/src/features/command-palette/ui/command-palette.module.css',
    '<button class="close" data-probe-control>×</button>',
  ],
  [
    'sidebar',
    'topos-app/src/shared/ui/sidebar.module.css',
    '<div class="sectionTitle" style="width:236px"><button class="sectionToggle ant-btn" data-probe-control><span>工作区 (12) · 任务 (128)</span><svg width="14" height="14"></svg></button><button style="width:32px;flex:none">+</button><button style="width:32px;flex:none">≡</button></div>',
  ],
  [
    'security-portal',
    'topos-app/src/features/security/ui/security-center.module.css',
    '<div class="detail"><dl><div><dt>操作说明</dt><dd>长路径与操作影响说明</dd></div><div><dt>审计编号</dt><dd>audit-layout-1</dd></div></dl><div class="actions"><button class="ant-btn" data-probe-control>展示完整原始入参</button></div></div>',
  ],
  [
    'security',
    'topos-app/src/features/security/ui/security-center.module.css',
    `<div class="center"><div class="ruleCreateRow">${[1, 2, 3, 4].map(() => `<label>字段${field}</label>`).join('')}</div><div class="auditRow"><time>2026-11-05 12:30</time><div class="auditSummary"><strong>较长工具操作与路径审计摘要</strong></div><div class="auditStatus">已拒绝</div></div></div>`,
  ],
  [
    'skill',
    'topos-plugin-skill/src/surface/standalone.css',
    `<div class="skill-page"><div class="skill-toolbar">${field}<button>安装技能</button><div class="ant-select">验收工作区</div></div></div>`,
  ],
  [
    'appearance',
    'topos-plugin-app-theme/src/surface/standalone.css',
    `<main><div class="settings-panel"><div class="setting-row"><div class="setting-copy"><strong>较长设置字段说明</strong><p class="hint">调整界面字号与间距</p></div><div class="setting-control">${field}</div></div></div></main>`,
  ],
  [
    'mcp',
    'topos-plugin-mcp/src/surface/ui/mcp-center.module.css',
    `<div class="form"><div class="secretRow"><code>LONG_ENVIRONMENT_VARIABLE</code><span>已保存的凭据</span><div class="secretReplacement"><span>替换</span>${field}</div></div></div>`,
  ],
  [
    'assistant',
    'topos-plugin-assistant-channels/src/surface/ui/assistant-channels.module.css',
    `<div class="grid"><article class="card"><h4>助理连接设置</h4><p>在当前连接中选择启用范围</p></article><article class="card"><h4>第二项</h4><p>保持正文可读</p></article></div>`,
  ],
  [
    'connector',
    'topos-plugin-assistant-channels/src/surface/ui/connector-center.module.css',
    `<div class="grid"><article class="card"><div class="cardHeading"><h3>较长连接器名称及来源</h3><span class="cardAction">查看配置</span></div><p>连接器说明随容器宽度换行，不预留强制空白。</p><div class="cardFooter">尚未连接</div></article></div>`,
  ],
  [
    'wiki',
    'topos-plugin-wiki/src/surface/ui/wiki-pane.module.css',
    '<div class="page" style="height:500px"><div class="layout"><nav class="navigation">目录</nav><div class="reader"><article class="article"><p>较长知识正文沿统一阅读轴排版。</p></article></div></div></div>',
  ],
  [
    'automation',
    'topos-plugin-automation/src/surface/ui/automation-pane.module.css',
    `<div class="pane"><div class="listToolbar"><div class="listFilters">${field}<span>全部状态</span></div><button>新建任务</button></div></div>`,
  ],
  [
    'trajectory',
    'topos-plugin-trajectory/src/surface/ui/trajectory-pane.module.css',
    '<div class="root" style="height:300px"><div class="primary"><div class="toolbar"><input class="search" placeholder="搜索记录"><button>刷新</button></div><div class="recordRow"><time>12:30</time><strong>运行记录</strong><span class="recordMeta">详细来源与时间</span></div></div></div>',
  ],
];
const browser = await chromium.launch();
const records = [];
try {
  for (const [name, path, markup] of cases) {
    const contentCss = await css(`packages/${path}`);
    for (const width of [260, 360, 620]) {
      for (const size of [14, 22]) {
        for (const touch of [false, true]) {
          const page = await browser.newPage({
            hasTouch: touch,
            viewport: { width: 1280, height: 1000 },
          });
          await page.setContent(
            `<style>${tokens}\n${contentCss}\n:root{--type-size:${size}px}*,*::before,*::after{box-sizing:border-box}body{margin:0!important;height:auto!important;overflow:auto!important}#case{width:${width}px;padding:0;margin:20px;box-sizing:border-box}button,input{font:inherit} </style><div id="case">${markup}</div>`,
          );
          const result = await page.evaluate(() => {
            const root = document.getElementById('case');
            const bound = root.getBoundingClientRect();
            const outside = [...root.querySelectorAll('*')]
              .filter((e) => {
                const rect = e.getBoundingClientRect();
                return (
                  rect.width > 0 && (rect.right > bound.right + 1 || rect.left < bound.left - 1)
                );
              })
              .map((e) => ({
                tag: e.tagName,
                class: e.className,
                width: e.getBoundingClientRect().width,
              }));
            const controls = [...root.querySelectorAll('[data-probe-control]')].map((e) => {
              const rect = e.getBoundingClientRect();
              return { width: rect.width, height: rect.height };
            });
            return { outside, controls, font: getComputedStyle(root).fontSize, width: bound.width };
          });
          records.push({ name, width, size, touch, ...result });
          await page.close();
        }
      }
    }
  }
} finally {
  await browser.close();
}
await writeFile(
  new URL('./page-layout-v2.json', import.meta.url),
  `${JSON.stringify(records, null, 2)}\n`,
);
const failures = records.filter(
  (record) =>
    record.outside.length > 0 ||
    record.controls.some(
      (control) => Math.min(control.width, control.height) < (record.touch ? 44 : 32),
    ),
);
process.stdout.write(`${JSON.stringify({ total: records.length, failures }, null, 2)}\n`);
if (failures.length > 0) {
  process.exitCode = 1;
}
