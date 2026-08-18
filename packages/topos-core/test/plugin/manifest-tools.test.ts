/**
 * 插件贡献的工具，**名字与入参形状写在清单里**。
 *
 * 这条不是形式主义：宿主要在**不跑插件进程**的前提下把工具表交给模型
 * （`plugin/types.ts` 开篇第 2 条——清单是静态声明，因此权限审计能在加载代码之前完成）。
 * 反过来做的话，"这个插件有哪些工具"就得先把它拉起来才知道，而那时它已经在跑了。
 *
 * 两个方向都要判：
 *
 *  - 声明了 `tools` 贡献却不写工具表 → 宿主建不出任何工具，插件装了等于没装；
 *  - 写了工具表却没声明 `tools` 贡献 → 清单自相矛盾，审计的人看到的与实际能力不符。
 */
import { describe, expect, it } from 'vitest';

import { parsePluginManifest } from '@/plugin/manifest';

function pkg(topos: Record<string, unknown>): string {
  return JSON.stringify({ name: '@topos/plugin-demo', version: '1.0.0', topos });
}

const BASE = {
  name: '演示插件',
  description: '一个例子',
  capabilities: [],
  activation: ['onToolCall'],
  entry: 'index.mjs',
};

describe('清单里的工具声明', () => {
  it('解析出名字、描述与入参形状', () => {
    const manifest = parsePluginManifest(
      pkg({
        ...BASE,
        contributions: ['tools'],
        tools: [
          {
            name: 'demo_echo',
            description: '把话原样说回来',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
          },
        ],
      }),
    );

    expect(manifest.tools).toHaveLength(1);
    expect([manifest.tools?.[0]?.name, manifest.tools?.[0]?.description]).toEqual([
      'demo_echo',
      '把话原样说回来',
    ]);
  });

  it('声明贡献工具却不写工具表——装了等于没装，当场说破', () => {
    expect(() => parsePluginManifest(pkg({ ...BASE, contributions: ['tools'] }))).toThrow(/tools/);
  });

  it('写了工具表却没声明贡献——清单自相矛盾', () => {
    expect(() =>
      parsePluginManifest(
        pkg({
          ...BASE,
          contributions: ['prompt-sections'],
          tools: [{ name: 'x', description: 'y', inputSchema: { type: 'object', properties: {} } }],
        }),
      ),
    ).toThrow();
  });

  it('工具名不合法要拒——它会原样出现在模型的工具表里', () => {
    expect(() =>
      parsePluginManifest(
        pkg({
          ...BASE,
          contributions: ['tools'],
          tools: [
            { name: '带 空格', description: 'y', inputSchema: { type: 'object', properties: {} } },
          ],
        }),
      ),
    ).toThrow();
  });

  it('不贡献工具的插件照旧解析得过', () => {
    const manifest = parsePluginManifest(pkg({ ...BASE, contributions: ['prompt-sections'] }));

    expect(manifest.tools).toBeUndefined();
  });
});
