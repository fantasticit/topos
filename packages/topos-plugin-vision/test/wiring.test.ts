/**
 * **装配面：工具表与提示词标志必须由同一个事实决定。**
 *
 * 这一条不是形式主义。历史上本仓在别的能力块上真出过它的两个方向：
 *
 *  - 提示词教模型用一件工具表里没有的工具 → 模型反复调一个不存在的名字；
 *  - 工具装上了却从没在提示词里出现 → 模型压根不知道自己有这条路。
 *
 * 本包把两面焊在同一个 `port` 上（`tools.ts` / `runtime.ts`），这里从**两面各读一次**
 * 再比对，因此任何一侧单独漂移都会红。
 */
import { describe, expect, it } from 'vitest';

import {
  IMAGE_GEN_PROMPT_FLAG,
  VISION_CONFIG_KEY,
  VISION_PROMPT_FLAG,
  visionConfigOf,
  visionPromptFlags,
  visionToolExtension,
} from '@/runtime.js';
import { createVisionTools } from '@/tools.js';
import type { VisionPort } from '@/types.js';

const DESCRIBE: NonNullable<VisionPort['describe']> = async () => '一段描述';
const GENERATE: NonNullable<VisionPort['generate']> = async () => ({
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  mediaType: 'image/png',
});

function configWith(port: VisionPort): { readonly extensions: Record<string, unknown> } {
  return { extensions: { [VISION_CONFIG_KEY]: { port } } };
}

function namesOf(port: VisionPort): readonly string[] {
  return createVisionTools({ port }).map((tool) => tool.name);
}

describe('装哪几件工具', () => {
  it('端口两个方法都给即两件都装', () => {
    expect(namesOf({ describe: DESCRIBE, generate: GENERATE })).toEqual([
      'image_describe',
      'image_generate',
    ]);
  });

  it('只配了看图就只装 image_describe', () => {
    expect(namesOf({ describe: DESCRIBE })).toEqual(['image_describe']);
  });

  it('只配了生图就只装 image_generate', () => {
    expect(namesOf({ generate: GENERATE })).toEqual(['image_generate']);
  });

  it('一个方法都没有即一件都不装——装一条问了必然失败的路比没有更糟', () => {
    expect(namesOf({})).toEqual([]);
  });
});

describe('提示词标志与工具表同源', () => {
  const cases: readonly { readonly label: string; readonly port: VisionPort }[] = [
    { label: '两样都配', port: { describe: DESCRIBE, generate: GENERATE } },
    { label: '只配看图', port: { describe: DESCRIBE } },
    { label: '只配生图', port: { generate: GENERATE } },
    { label: '都没配', port: {} },
  ];

  for (const one of cases) {
    it(`${one.label}：有哪节提示词就有哪件工具`, () => {
      const flags = visionPromptFlags(configWith(one.port));
      const names = namesOf(one.port);
      expect(flags[VISION_PROMPT_FLAG]).toBe(names.includes('image_describe'));
      expect(flags[IMAGE_GEN_PROMPT_FLAG]).toBe(names.includes('image_generate'));
    });
  }

  it('整块没配时两个标志都是 false，提示词里一个字都不提视觉', () => {
    expect(visionPromptFlags({})).toEqual({
      [VISION_PROMPT_FLAG]: false,
      [IMAGE_GEN_PROMPT_FLAG]: false,
    });
  });
});

describe('取配置与工具贡献', () => {
  it('没给本包那份配置即 undefined，工具贡献返回空表', () => {
    expect(visionConfigOf({})).toBeUndefined();
    expect(visionConfigOf({ extensions: {} })).toBeUndefined();
    expect(visionToolExtension()({ config: {} } as never)).toEqual([]);
  });

  it('工具贡献从 extensions 里那个键取端口，不是另造一份', () => {
    const tools = visionToolExtension()({
      config: configWith({ describe: DESCRIBE }),
    } as never);
    expect(tools.map((tool) => tool.name)).toEqual(['image_describe']);
  });

  it('配置键抄错一个字的后果是整块安静不装——所以它必须是常量', () => {
    const typo = { extensions: { 'topos.visionn': { port: { describe: DESCRIBE } } } };
    expect(visionToolExtension()({ config: typo } as never)).toEqual([]);
    expect(VISION_CONFIG_KEY).toBe('topos.vision');
  });
});
