/**
 * 判断那一半（`topos-observability` design D5）。
 *
 * 「拿到的档位低于部署要求要不要报警」「这台机器整体行不行」是**结论**，不是措辞。
 * 结论落在裸包名这一半，命令行与桌面共用同一份；各写一份的下场是同一台机器上
 * 两个客户端给出不同结论，而那种分叉不会有人发现——这句话的出处是 `@topos/core`
 * 的 `node/command-capability.ts`（「判定在这里，措辞在宿主」）。
 *
 * 本文件断的是**结构**（布尔与判定标签），不是文案。文案归 `report.test.ts`。
 */
import { describe, expect, it } from 'vitest';

import { doctorVerdict, sandboxBelowRequirement } from '@/facts.js';

import { factsWith } from '@/../test/fixtures/facts.js';

describe('沙箱档位低于部署要求', () => {
  it('拿到 partial 而要求 full 时为真——这正是本包存在的首要理由', () => {
    expect(
      sandboxBelowRequirement(
        factsWith({ sandbox: { enforcement: 'partial', required: 'full' } }).sandbox,
      ),
    ).toBe(true);
  });

  it('要求本来就是 partial 时不报警：达标不是降级', () => {
    expect(
      sandboxBelowRequirement(
        factsWith({ sandbox: { enforcement: 'partial', required: 'partial' } }).sandbox,
      ),
    ).toBe(false);
  });

  it('拿到 full 时永远不算低于要求', () => {
    expect([
      sandboxBelowRequirement(
        factsWith({ sandbox: { enforcement: 'full', required: 'full' } }).sandbox,
      ),
      sandboxBelowRequirement(
        factsWith({ sandbox: { enforcement: 'full', required: 'partial' } }).sandbox,
      ),
    ]).toEqual([false, false]);
  });

  /**
   * **"沙箱压根不可用"不是"低于要求"。**
   *
   * 两者的处置完全不同：前者要用户去装一个后端，后者是"能用但别当绝对边界"。
   * 把没有档位读成低于要求，会让一台根本没有沙箱的机器收到一句"降级了"的软话。
   */
  it('沙箱不可用时不算低于要求——那是另一句更响的话', () => {
    expect(
      sandboxBelowRequirement(
        factsWith({ sandbox: { available: false, backend: undefined, enforcement: undefined } })
          .sandbox,
      ),
    ).toBe(false);
  });
});

describe('整体结论：优先级按"改起来最要紧"排', () => {
  it('沙箱不可用盖过端点那边的问题', () => {
    expect(
      doctorVerdict(
        factsWith({
          sandbox: { available: false, backend: undefined, enforcement: undefined },
          endpoint: { configured: false, missing: ['TOPOS_BASE_URL'], reachable: undefined },
        }),
      ),
    ).toBe('sandbox-unavailable');
  });

  it('端点没配好但沙箱在，报的是配置问题而不是运行问题', () => {
    expect(
      doctorVerdict(
        factsWith({
          endpoint: { configured: false, missing: ['TOPOS_MODEL'], reachable: undefined },
        }),
      ),
    ).toBe('endpoint-unconfigured');
  });

  it('配好了却连不通，与没配好不是同一个结论', () => {
    expect(doctorVerdict(factsWith({ endpoint: { reachable: false, detail: '连接被拒' } }))).toBe(
      'endpoint-unreachable',
    );
  });

  it('三项都好时是 ok', () => {
    expect(doctorVerdict(factsWith({}))).toBe('ok');
  });

  /**
   * **降级不等于不可用。** 档位低于要求要在报告里明说，但它不改变"这台机器跑得动"
   * 这个结论——把它算成失败会让每一台只有 partial 后端的机器都退非零码。
   */
  it('档位低于要求仍然是 ok：两层判断各管各的', () => {
    const degraded = factsWith({ sandbox: { enforcement: 'partial', required: 'full' } });

    expect([doctorVerdict(degraded), sandboxBelowRequirement(degraded.sandbox)]).toEqual([
      'ok',
      true,
    ]);
  });

  /** 技能一个都没发现是一条要报的事实，但它不构成"这台机器不行"。 */
  it('技能发现失败不改变整体结论', () => {
    expect(
      doctorVerdict(
        factsWith({
          plugins: { fixture: { discovered: false, names: [], detail: '工作区不存在' } },
        }),
      ),
    ).toBe('ok');
  });
});
