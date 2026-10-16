/**
 * **本包只注册工具，一个字都不往系统提示词里塞。**
 *
 * 它的前身带过一节（`55-image-gen.md`，389 字符），而那一节逐句都能在 `image_generate`
 * 自己的描述与入参说明里找到同义的一句——不少地方逐字相同：「画的不是事实，要对得上
 * 数据的图用代码画」「一次没画对把描述改细，别原样重试」。系统提示词**每一轮都发**，
 * 工具描述也是；同一句话写两遍，付两遍钱。
 *
 * 判据是那条通用的：系统提示词里只留「模型不知道就会做错事」的策略；「这个工具怎么调」
 * 归工具描述。模型看见 `image_generate` 就知道自己画得出图，不需要提示词再讲一遍
 * 「有什么可用」。
 *
 * ## 这个用例守的是哪两个失败形态
 *
 *  1. **那一节又长回来。** 提示词目录、`promptDirs` 接线点、装配标志——任何一样重新
 *     出现在公开面上，第二条就红。
 *  2. **节被删光，而知识没有落到别处。** 删一节提示词是零成本的（没有任何一处报错），
 *     于是「精简」很容易变成「知识凭空消失」。第三条把那几句话钉在它们今天真正的家——
 *     工具自己的描述里；把描述改回一句「画图」，它就红。
 *
 * **拆包之后这份守卫是两份中的一份**（另一份在 `@topos/plugin-image-understanding`）。
 * 各守各的：合成一份的话，其中一个包偷偷长回一节提示词，用例仍然可以是绿的。
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as publicSurface from '@/index';
import { createGenerateTool } from '@/generate';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 那件工具**在模型请求里那份定义**的全文：描述 + 入参模式。 */
function describedTool(): string {
  const tool = createGenerateTool(async () => ({
    bytes: new Uint8Array(),
    mediaType: 'image/png',
  }));
  return `${tool.description}\n${JSON.stringify(tool.inputSchema)}`;
}

describe('图像生成只走工具面', () => {
  it('包里没有提示词目录，发布物也不再声明它', async () => {
    const entries = await readdir(packageRoot);
    const manifest = (await import('../package.json', { with: { type: 'json' } })) as unknown as {
      default: { files: string[] };
    };

    expect(entries).not.toContain('prompts');
    expect(manifest.default.files).not.toContain('prompts');
  });

  it('公开面上没有任何一个提示词接线点——组合根想接也接不上', () => {
    const named = Object.keys(publicSurface).filter((name) => /prompt/iu.test(name));

    expect(named).toEqual([]);
  });

  it('那几句话落在 image_generate 自己的描述里', () => {
    const text = describedTool();

    /*
     * **这一条是整块图像能力里唯一真正「不知道就会做错事」的那句**：模型会痛快地画一张
     * 数字全是编的图表出来，而没有任何一处报错。它今天写在工具描述里，因此提示词
     * 不必再说一遍——但它必须写在某处，这一条就是那个「某处」的守卫：说清哪类图
     * （要求准确的）不用它、改用什么画。
     */
    expect(text).toMatch(/准确/u);
    expect(text).toMatch(/Mermaid|SVG|代码画/u);
    // 落点以返回值为准：扩展名会按实际格式校正。
    expect(text).toMatch(/校正/u);
  });

  it('「该用」与「不该用」两张清单不共用同一个词', () => {
    const text = describedTool();

    /*
     * 从前「示意图」同时出现在该用（插图、示意图、占位图）与不该用（图表、示意架构）两边，
     * 模型拿到的是一条自相矛盾的规则。这里不钉具体措辞，只钉「两边没有交集」：
     * 该用那一侧写的是用途（插图、配图、占位图），不该用那一侧写的是要求准确的图。
     */
    expect(text).not.toMatch(/示意/u);
  });
});
