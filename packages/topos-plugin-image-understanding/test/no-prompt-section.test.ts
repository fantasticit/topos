/**
 * **本包只注册工具，一个字都不往系统提示词里塞。**
 *
 * 它的前身带过一节（`54-vision.md`，312 字符），而那一节逐句都能在 `image_describe`
 * 自己的描述与入参说明里找到同义的一句——不少地方逐字相同：「你自己看不到图片，这是
 * 唯一的路」「回来的是描述不是像素级事实」「问题写进 `question`」。系统提示词**每一轮
 * 都发**，工具描述也是；同一句话写两遍，付两遍钱。
 *
 * 判据是那条通用的：系统提示词里只留「模型不知道就会做错事」的策略；「这个工具怎么调」
 * 归工具描述。模型看见 `image_describe` 就知道自己看得了图，不需要提示词再讲一遍
 * 「有什么可用」。
 *
 * ## 这个用例守的是哪两个失败形态
 *
 *  1. **那一节又长回来。** 提示词目录、`promptDirs` 接线点、装配标志——任何一样重新
 *     出现在公开面上，第二条就红。
 *  2. **节被删光，而知识没有落到别处。** 删一节提示词是零成本的（没有任何一处报错），
 *     于是「精简」很容易变成「知识凭空消失」。第三条把那几句话钉在它们今天真正的家——
 *     工具自己的描述里；把描述改回一句「看图」，它就红。
 *
 * **拆包之后这份守卫是两份中的一份**（另一份在 `@topos/plugin-image-generation`）。
 * 各守各的：合成一份的话，其中一个包偷偷长回一节提示词，用例仍然可以是绿的。
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as publicSurface from '@/index';
import { createDescribeTool } from '@/describe';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 那件工具**在模型请求里那份定义**的全文：描述 + 入参模式。 */
function describedTool(): string {
  const tool = createDescribeTool(async () => '');
  return `${tool.description}\n${JSON.stringify(tool.inputSchema)}`;
}

describe('图像理解只走工具面', () => {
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

  it('那几句话落在 image_describe 自己的描述里', () => {
    const text = describedTool();

    // 「你自己看不到图片，这是唯一的路」——不写，模型只会回一句「我看不了图」就停下。
    expect(text).toMatch(/看不到图片/u);
    // 「回来的是另一个模型的描述，不是像素级事实」——据它下判断之前先想清楚代价。
    expect(text).toMatch(/不是像素级事实/u);
    // 具体要看什么就写进 question，别让它泛泛描述一整张图。
    expect(text).toMatch(/question/u);
    // **这张图会离开这台机器**——模型不知道这条就会顺手把用户机器上别的图发出去。
    expect(text).toMatch(/离开这台机器/u);
  });
});
