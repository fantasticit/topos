/**
 * 插件页此前一个能力块都不列——而它们才是这个 agent 的大半个本事（工作项、子代理、
 * 团队、流程、记忆、上下文、产物、技能）。
 *
 * 这里最硬的三条：
 *
 *  1. **两组在界面上分得开**。能力块与运行时装进来的内核级插件同进程、同信任级，
 *     但**那两下不是同一种动作**：这里拨一下可逆（下次运行生效，拨回来就是），
 *     那边点一下不可逆（当场 `import`，ESM 没有卸载）。混成一张表，用户会用对待
 *     前者的随意去点后者。
 *  2. **停不了的那几块不给开关**，而不是给一个点了会失败的开关。
 *  3. **被地基带着关掉的那几块也不给开关**——用户点不出「工作项关着、团队开着」
 *     这种自相矛盾的组合。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CapabilityPane } from '@/CapabilityPane.js';
import { capabilityRowsOf } from '@/capability-commands.js';

afterEach(() => {
  cleanup();
});

const WIRE = [
  { id: 'work', packageName: '@topos/plugin-work', enabled: true, selfEnabled: true, requires: [] },
  {
    id: 'subagent',
    packageName: '@topos/plugin-subagent',
    enabled: false,
    selfEnabled: true,
    requires: ['work'],
    blockedBy: 'work',
  },
  {
    id: 'team',
    packageName: '@topos/plugin-team',
    enabled: false,
    selfEnabled: false,
    requires: ['work'],
  },
  {
    id: 'workflow',
    packageName: '@topos/plugin-workflow',
    enabled: true,
    selfEnabled: true,
    requires: ['work'],
    lockedBy: 'TOPOS_WORKFLOW',
  },
  {
    id: 'memory',
    packageName: '@topos/plugin-memory',
    enabled: true,
    selfEnabled: true,
    requires: [],
    pinned: '这个宿主的产品形态本身。',
  },
];

function rowOf(id: string): Element | null {
  return document.querySelector(`[data-capability="${id}"]`);
}

describe('宿主发来的能力块清单', () => {
  it('认得出每一行，缺字段的那些不至于把整张表拖垮', () => {
    const rows = capabilityRowsOf([
      ...WIRE,
      { id: 42 },
      'not an object',
      { id: 'skill', packageName: '@topos/plugin-skill', enabled: true },
    ]);

    expect(rows.map((one) => one.id)).toEqual([
      'work',
      'subagent',
      'team',
      'workflow',
      'memory',
      'skill',
    ]);
    expect(rows.find((one) => one.id === 'subagent')?.blockedBy).toBe('work');
    /*
     * **老宿主不回 `selfEnabled` 时按"开着"算。** 反过来（缺省当关）的后果是：
     * 一台一切正常的机器上，八块全被画成"用户自己关掉的"，而开关摆的是「启用」
     * ——点下去只是把一条本来就不存在的停用记录删掉，界面上什么都不变。
     */
    expect(rows.find((one) => one.id === 'skill')?.selfEnabled).toBe(true);
  });

  it('宿主不认识 capability.list 时给空表——那一栏空着，别的什么都不该受影响', () => {
    expect(capabilityRowsOf(undefined)).toEqual([]);
  });
});

describe('能力块列表', () => {
  it('每一块画一行，且都标着自己是哪个包——用户要拿这个词去搜、去写配置', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(
      [...document.querySelectorAll('[data-capability]')].map((one) =>
        one.getAttribute('data-capability-package'),
      ),
    ).toEqual([
      '@topos/plugin-work',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-workflow',
      '@topos/plugin-memory',
    ]);
  });

  /**
   * **裁决二**：与内核级插件分开标。两者的卡片长得再像，那两下也不是同一种动作——
   * 一个是可来回拨的偏好，一个是点下去就收不回来的授信。
   */
  it('这一组标成能力块，而不是内核插件那一类', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    const kinds = [...document.querySelectorAll('[data-connector-card]')].map((one) =>
      one.getAttribute('data-connector-kind'),
    );
    expect(new Set(kinds)).toEqual(new Set(['capability']));
  });

  it('拨掉一块时把标识与目标状态原样交出去', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="work"]')!);

    expect(set.mock.calls).toEqual([['work', false]]);
  });

  it('自己那一档是关着的，点一下是开回来', async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={set} />);

    await user.click(document.querySelector('[data-capability-toggle="team"]')!);

    expect(set.mock.calls).toEqual([['team', true]]);
  });

  it('钉死的那一块根本不给开关，但说得出为什么', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="memory"]')).toBeNull();
    expect(rowOf('memory')?.getAttribute('data-capability-pinned')).toBe('true');
  });

  it('被地基带着关掉的那一块不给开关，并指出是被谁带的', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="subagent"]')).toBeNull();
    expect(rowOf('subagent')?.getAttribute('data-capability-blocked-by')).toBe('work');
  });

  it('由环境变量锁住的那一块不给开关，并指出是哪个变量', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} onSetEnabled={() => undefined} />);

    expect(document.querySelector('[data-capability-toggle="workflow"]')).toBeNull();
    expect(rowOf('workflow')?.getAttribute('data-capability-locked-by')).toBe('TOPOS_WORKFLOW');
  });

  /**
   * **裁决一**：停用是**下次运行生效**。本轮的工具表与团章在 `createAgent` 那一刻
   * 就定死了，中途热插会让「模型可见即已记录」当场断掉（与 `teamAdmin.select` 同源）。
   * 界面必须把这件事说出来，否则用户会以为正在跑的这一轮已经换了装配。
   */
  it('整组标着「下次运行生效」——不说的话用户会以为当场换了装配', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(
      document.querySelector('[data-capability-scope]')?.getAttribute('data-capability-scope'),
    ).toBe('next-run');
  });

  it('不给开关的回调时一个开关都不摆——摆了就是邀请一次不会发生的交互', () => {
    render(<CapabilityPane capabilities={capabilityRowsOf(WIRE)} />);

    expect(document.querySelectorAll('[data-capability-toggle]').length).toBe(0);
  });
});

/**
 * **视觉这一块：拨得动，而且说得出自己还缺什么。**
 *
 * 它此前刻意不在这张表上，理由是"两个开关都能让 `image_describe` 消失而界面说不出
 * 是哪一个"。用户报的现象恰恰是那条裁决的反面——他在插件页上**找不到生图**，
 * 也没有任何一处告诉他该去哪儿找。
 *
 * 于是这一格照给，同时那句"说不出"由 `needsConfig` 补上。这两条用例钉的正是它：
 * 少了这句话，改动就退回成当初被否掉的那个方案。
 */
describe('视觉这一块', () => {
  const visionRow = (needsConfig?: string) =>
    capabilityRowsOf([
      {
        id: 'vision',
        packageName: '@topos/plugin-vision',
        enabled: true,
        selfEnabled: true,
        requires: [],
        ...(needsConfig === undefined ? {} : { needsConfig }),
      },
    ]);

  it('没配模型档案时，这一行明说还缺什么', () => {
    render(
      <CapabilityPane
        capabilities={visionRow('还没指定视觉 / 生图模型：到「设置 → 模型」里点一个。')}
      />,
    );

    const note = document.querySelector('[data-capability-needs-config]');
    expect(note?.textContent).toContain('已启用');
    expect(note?.textContent).toContain('设置');
  });

  it('配好之后不再提配置的事——那句话会变成噪音', () => {
    render(<CapabilityPane capabilities={visionRow()} />);

    expect(document.querySelector('[data-capability-needs-config]')).toBeNull();
  });
});
