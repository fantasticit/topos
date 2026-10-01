/**
 * **`/` 唤不起没召唤的那位专家自带的技能**（`topos-expert-market` 第 5 步）。
 *
 * 「技能是专家自己的」这条裁决要在三处同时成立：模型的技能目录、技能页、`/` 唤起
 * 清单。前两处的判据落在宿主（`topos-host` 的 `expert-package-wire` /
 * `summon-wire` / `expert-skill-page-scope`），第三处落在这里——因为它是**界面自己
 * 拼出来的**：`loadWorkspaceAssets` → `assetsOf` → `listedSkills` → `slashPicks`。
 *
 * 这条链上真正的判据是**它只问 `skill.list` 一条**。宿主另有一条 `skill.dormant`
 * （技能页那句「另有 N 个……召唤后可用」用它），而那批名字是「装着但这一刻看不见」
 * 的。把它顺手并进这份清单，现象是：`/` 里选中 `document-skills/docx`，编辑器里
 * 插进一段 `@skill{document-skills/docx}`，用户以为选上了——而模型这一轮根本没有
 * 这份技能，`Skill` 会回一句"没有名为它的技能"。**这条路上一处都不会报错。**
 */
import { describe, expect, it, vi } from 'vitest';

import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/catalog-commands.js';
import { listedExperts, listedSkills } from '@/features/skill-catalog/model/launchpad-asset.js';
import { slashPicks } from '@/features/skill-catalog/model/slash-picker.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 装着、但这一刻没被召唤的那些。**名字带命名空间前缀**，即包 id。 */
const DORMANT = { count: 2, names: ['document-skills/docx', 'ui-designer/impeccable'] };

function fakeBridge(): HostBridge & { readonly methods: string[] } {
  const methods: string[] = [];
  return {
    methods,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      methods.push(method);
      if (method === 'plugin.list') {
        return [{ id: 'fixture-skill', controls: ['skill.list'] }];
      }
      if (method === 'plugin.call' && params?.method === 'skill.list') {
        return [{ name: 'research', description: '把一个模糊问题查清楚' }];
      }
      if (method === 'skill.dormant') {
        return DORMANT;
      }
      return [];
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

async function picksFor(needle: string): Promise<{
  ids: readonly string[];
  methods: readonly string[];
}> {
  const bridge = fakeBridge();
  const loaded = await loadWorkspaceAssets(bridge, 'w1');
  const assets = assetsOf(loaded.skills, loaded.experts, 'w1');
  const picks = slashPicks({
    skills: listedSkills(assets),
    experts: listedExperts(assets),
    needle,
  });
  return { ids: picks.map((one) => one.id), methods: bridge.methods };
}

describe('/ 唤起清单里没有专家自带的技能', () => {
  it('全量清单里只有工作区取得到的那些，没有任何带命名空间的名字', async () => {
    const { ids } = await picksFor('');

    // 清单本身不是空的，否则下面那条断言在一个空表上恒真。
    expect(ids).toEqual(['research']);
  });

  it('照着名字搜也搜不出来——包 id、裸名两种写法都不行', async () => {
    const [byNamespaced, byBare] = await Promise.all([
      picksFor('document-skills'),
      picksFor('docx'),
    ]);

    expect(byNamespaced.ids).toEqual([]);
    expect(byBare.ids).toEqual([]);
  });

  /**
   * **这一条才是有区分力的那条。** 上面两条挡不住一个"问了 `skill.dormant`、
   * 只是这次 fake 返回了空"的实现；这里的 fake 明确给得出两个名字，而这条链
   * **从头到尾没问过那一条**。技能页要那句「另有 N 个」时会单独去问它。
   */
  it('这条链压根不问 skill.dormant——那批名字属于技能页那句话，不属于这份清单', async () => {
    const { methods } = await picksFor('');

    expect(methods).toEqual(['plugin.list', 'expert.list', 'workflow.list', 'plugin.call']);
    expect(methods).not.toContain('skill.dormant');
    expect(DORMANT.names.length).toBeGreaterThan(0);
  });
});
