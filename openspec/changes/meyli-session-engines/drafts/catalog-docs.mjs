import { readFile, writeFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  screens,
  elements,
  copy,
  inherited,
  samples,
  future,
  suggestions,
  version,
} from './catalog.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const exists = async (path) =>
  access(path).then(
    () => true,
    () => false,
  );
export async function writeCatalog(images = []) {
  const pending = elements.length + copy.length;
  const countRows = screens.map(([id, title]) => {
    const e = elements.filter((item) => item[1] === id).length;
    const n = copy.filter((item) => item[1] === id).length;
    return `| ${id.toUpperCase()} ${title} | ${e} | ${n} | ${e + n} |`;
  });
  let output = `# v3 逐屏审批清单\n\n2026-12-01 · P0–P3 · 具体界面表达全部待批。共 **${pending} 条**：新增/改动元素 ${elements.length} 项，新增文字 **${copy.length} 条**，低于30句。复用文字、样本、已裁决功能和P4都不计待批；同一句跨屏复用只计一次。\n\n## 本轮计数\n\n| 屏幕 | 元素 | 新增文字 | 待批合计 |\n| --- | --- | --- | --- |\n${countRows.join('\n')}\n\n`;
  output +=
    '## 功能裁决（不再审批功能本身）\n\nA01–A13、A16：已裁决，按 research/plan.md 的修订裁决及原裁决未覆盖部分执行。包括模型优先、四档权限、SDK、单进程多 thread、本机CLI、版本门控、实时输出、额度、审批审计及P0修复。A14/A15：已裁决但属P4，后续阶段，暂不审批。此处“已裁决”不授权任何未经批准的具体界面表达。\n\n';
  for (const [screen, title] of screens) {
    const file = `${screen}-${version}-light-wide-standard.png`;
    const picture = (await exists(resolve(here, '../assets', file)))
      ? `[主图](assets/${file})`
      : `图待渲染；源：drafts/index.html?screen=${screen}`;
    output += `## ${screen.toUpperCase()} ${title}\n\n${picture}。亮暗/宽窄/减少动态矩阵见 [图稿索引](assets/index.md)。虚线框是设计标注，不进入产品。\n\n`;
    const rows = [
      ...elements
        .filter((item) => item[1] === screen)
        .map(([id, , text, when, why]) => `| ${id} | 待批 | 元素：${text} | ${when} | ${why} |`),
      ...copy
        .filter((item) => item[1] === screen)
        .map(
          ([id, , text, when]) =>
            `| ${id} | 待批 | 文字：${text} | ${when} | 对应本屏新增元素；变量值为样本 |`,
        ),
    ];
    output += rows.length
      ? `| 编号 | 状态 | 具体表达 | 出现时机与位置 | 为什么需要 |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n\n`
      : '无新增待批。S00为真实现有组件对照；S05收起复用Q02；S10二次确认及文字沿用，仅复用S02已登记的档名改动。\n\n';
  }
  output += `## 沿用（不计待批）\n\n| 屏幕 | 沿用内容 | 依据 |\n| --- | --- | --- |\n${inherited.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n\n审批卡仅传“允许一次”候选，沿用“取消审批”作为不执行的退出动作；不再并列“拒绝本次”。现有“授权范围：允许一次”由宿主formatter生成，本轮不手写“授权范围：仅本次操作”标题。\n\n`;
  output += `## 示例样本（不计待批）\n\n${samples.map((value) => `- ${value}`).join('\n')}\n\n样本不获准进入产品默认数据或提示词。\n\n`;
  output += `## P4 后续阶段，暂不审批\n\n${future.map((value) => `- ${value}`).join('\n')}\n\nS11/S12 不在默认render清单；可用 --include-p4 仅截真实基线加“后续阶段，暂不审批”设计标注，不提前画未经裁决的交接控件。\n\n`;
  output += `## 建议（未要求，不计本轮待批）\n\n${suggestions.map(([id, text, note]) => `- ${id}：“${text}”。${note}`).join('\n')}\n\n旧v1的98张PNG（含2张文字校样）留在 assets/rejected-v1；v2的96张图和8条issues保留复核证据，不能当成v3通过依据。\n`;
  await writeFile(resolve(here, '../approval.md'), output);
  const matrix = [];
  for (const [id, title] of screens) {
    const links = [];
    for (const motion of ['standard', 'reduce']) {
      for (const theme of ['light', 'dark']) {
        for (const size of ['wide', 'narrow']) {
          const file = `${id}-${version}-${theme}-${size}-${motion}.png`;
          links.push(
            (await exists(resolve(here, '../assets', file)))
              ? `[${theme}/${size}/${motion}](${file})`
              : `${theme}/${size}/${motion}：待渲染`,
          );
        }
      }
    }
    matrix.push(`| ${id.toUpperCase()} ${title} | ${links.join('<br>')} |`);
  }
  const index = `# v3 图稿索引\n\n2026-12-01 · 真实组件设计夹具 · P0–P3具体表达待批。默认13屏×亮暗×宽窄×标准/减少动态＝104张。宽1280×900，窄430×932。v3实际记录 ${images.length} 张；无captures-v3回执时不称已渲染。\n\n[HTML](../drafts/index.html) · [React夹具](../drafts/session-engines.fixture.tsx) · [新增元素](../drafts/draft-extensions.tsx) · [逐屏审批](../approval.md)\n\n| 屏幕 | 各档状态 |\n| --- | --- |\n${matrix.join('\n')}\n\nP4：S11/S12为后续阶段，暂不审批，默认不出图；--include-p4仅生成带延后标注的真实基线。S13是独立候选，所有其他屏不替换会话头。\n\nv1已被审阅退回，原图存 rejected-v1，不作为v3通过证据；设计夹具截图不等于产品或原生桌面验收。\n`;
  await writeFile(resolve(here, '../assets/index.md'), index);
  return { pending, elements: elements.length, newCopy: copy.length, screenshots: images.length };
}
if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const captures = await readFile(resolve(here, `captures-${version}.json`), 'utf8').then(
    JSON.parse,
    () => ({ images: [] }),
  );
  process.stdout.write(`${JSON.stringify(await writeCatalog(captures.images))}\n`);
}
