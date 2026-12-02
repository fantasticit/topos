import { readFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screens, elements, behaviors, copy, samples, deletions } from './catalog.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const exists = async (file) =>
  access(file).then(
    () => true,
    () => false,
  );
export async function writeCatalog(images = []) {
  const ready = images.length === screens.length * 8;
  const reference = (location) => {
    const [id, ...position] = location.split('/');
    const file = `${id}-v1-light-wide-standard.png`;
    return images.some((image) => image.file === file)
      ? `[${id.toUpperCase()}](assets/${file}) / ${position.join('/')}`
      : `${location}（设计源位置；PNG 未生成）`;
  };
  const table = (rows) =>
    rows
      .map(
        ([id, text, location, reason]) =>
          `| ${id} | 待批 | ${text.replaceAll('|', '｜').replaceAll('\n', '<br>')} | ${reference(location)} | ${reason} |`,
      )
      .join('\n');
  const counts = {
    behaviors: behaviors.length,
    elements: elements.length,
    copy: copy.length,
    samples: samples.length,
    deletions: deletions.length,
  };
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  let approval =
    '# 逐项审批清单\n\nv1 · 2026-12-01 · 全部待批。用户尚未逐项批准本轮界面、文字或删除项；功能路线的既有裁决也不等于批准具体措辞。批准任一条不自动批准其他条。\n\n';
  approval += ready
    ? '主图出处见各屏；未在主屏出现的状态替换与无障碍文字，另见文字校样同号行。\n\n'
    : '**截图未生成，视觉交付未完成，不能进入产品实现。** 本会话的端口监听与 Chromium Mach 注册被沙箱拒绝。下列出处精确指向 HTML 设计源的屏号与位置，是预定截图位置，不冒充已存在的图片。可从 [HTML 初稿](drafts/index.html) 与 [逐字校样](drafts/copy-proof.html) 查阅同号内容；样式、布局和窄窗尚未经浏览器验证。\n\n';
  approval +=
    '候选字符串唯一来源：[catalog.mjs](drafts/catalog.mjs)。主屏中可见文字用 data-copy 关联编号；标题、无障碍名和状态替换也在此表。未直接画在主屏的 C66—C98 状态／无障碍条目，请在逐字校样同号行及 design.md §7／UX 规格查阅；不是宣称主图已画出这些状态。\n\n';
  for (const [title, rows] of [
    ['功能与行为', behaviors],
    ['界面元素', elements],
    ['面向用户的文字', copy],
    ['既有壳文字与示例内容', samples],
    ['删除项', deletions],
  ]) {
    approval += `## ${title}\n\n| 编号 | 状态 | 方案、元素或候选文字 | 出处与位置 | 为什么需要 |\n| --- | --- | --- | --- | --- |\n${table(rows)}\n\n`;
  }
  approval +=
    '花括号是变量，不向用户显示；示例模型名、版本、比例、时间、路径与命令均非产品默认值。F 类条目获批仅允许其留在设计材料，不允许写入产品种子数据或提示词。图稿屏号、日期、版本、待批与模拟数据标注不属于产品文字。\n\n';
  approval +=
    '## 建议（未要求）\n\n无新增建议功能。本轮不引入安装器、自动更新器、多账号池、收藏、价格标记、快速模式、远程主机、引擎手动覆盖或额外设置页。任何新增建议须先在本节单列待批，不得混入已要求范围。\n\n';
  approval += `共 **${total} 条待批**：功能与行为 ${counts.behaviors}，界面元素 ${counts.elements}，候选文字 ${counts.copy}，既有文字与样本 ${counts.samples}，删除项 ${counts.deletions}。\n`;
  await writeFile(resolve(here, '../approval.md'), approval);
  const rows = [];
  for (const [id, title] of screens) {
    const links = [];
    for (const motion of ['standard', 'reduce']) {
      for (const theme of ['light', 'dark']) {
        for (const size of ['wide', 'narrow']) {
          const file = `${id}-v1-${theme}-${size}-${motion}.png`;
          links.push(
            (await exists(resolve(here, '../assets', file)))
              ? `[${theme}/${size}/${motion}](${file})`
              : `${theme}/${size}/${motion}：未生成`,
          );
        }
      }
    }
    rows.push(`| ${id.toUpperCase()} ${title} | ${links.join('<br>')} |`);
  }
  const index = `# UX 初稿图索引\n\nv1 · 2026-12-01 · 初稿／待批。${ready ? '截图矩阵已生成，仍需逐项审批。' : '**PNG 实际为 0 张；下表仅为预定矩阵，视觉交付未完成。**'}\n\n设计源：[HTML](../drafts/index.html)、[绘制逻辑](../drafts/preview.mjs)、[样式](../drafts/style.css)、[文字校样](../drafts/copy-proof.html)。截图生成：[render.mjs](../drafts/render.mjs)。宽窗1280×900，窄窗430×932；12屏×亮暗×宽窄×标准/减少动态＝96张，另计划亮暗文字校样2张。\n\n| 屏幕 | 各变体真实状态 |\n| --- | --- |\n${rows.join('\n')}\n\n本轮截图阻断与复跑方法见 [verification.md](../drafts/verification.md)。不存在的图不写成可点击图片链接，不把 HTML、校样或未来截图说成原生桌面验收。\n`;
  await writeFile(resolve(here, '../assets/index.md'), index);
  const proof = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="stylesheet" href="../../../../packages/topos-app/src/shared/theme/tokens.css"><link rel="stylesheet" href="./style.css"><style>html,body{height:auto;overflow:visible}body{padding:24px}h1{font-size:20px}main{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px}.proof-row{padding:12px;border-bottom:1px solid hsl(var(--border))}.proof-row b{display:block;font-size:12px;color:var(--text-readable-secondary)}.proof-row p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><h1>文字校样 · v1 · 2026-12-01 · 全部待批</h1><p>设计评审材料，非产品页面。所有变量值为样本，不得进入产品默认数据。</p><main>${[...copy, ...samples].map(([id, value]) => `<div class="proof-row"><b>${id} · 待批</b><p>${escape(value)}</p></div>`).join('')}</main><script>document.documentElement.dataset.scheme=new URLSearchParams(location.search).get('theme')||'light'</script></body></html>`;
  await writeFile(resolve(here, 'copy-proof.html'), proof);
  return { ...counts, total, screenshots: images.length };
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const captures = await readFile(resolve(here, 'captures.json'), 'utf8').then(JSON.parse, () => ({
    images: [],
  }));
  process.stdout.write(`${JSON.stringify(await writeCatalog(captures.images))}\n`);
}
