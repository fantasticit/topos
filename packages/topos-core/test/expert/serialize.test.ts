/**
 * `ExpertConfig` → 一份专家配置文本的序列化。
 *
 * 它存在的唯一理由是 `expert_create`：模型可以**写一份专家配置落盘**，随后把它写进
 * 团队的成员表。`expert/types.ts` 那句「专家由用户与插件提供，运行时不写它」因此
 * 收窄成「运行时不**凭空产出** `ExpertConfig`」——产出它的入口仍然只有
 * `parseExpertConfig(text)` 一条，变的只是这份文本可以由模型写，而它落在工作区里，
 * 可版本化、可 diff、可被用户改掉或删掉。
 *
 * 本文件钉的是**往返**而不是"生成的字符串长什么样"：断言字符串形状等于把格式抄成
 * 两份，改一个空格就要改一堆用例，而它一个 bug 都抓不到。
 *
 * 另一半是**拒绝**：写得出去、读不回来的东西一律当场拒（与 `team/serialize.ts`
 * 同一条规矩）。写出去再让解析器报错，用户看到的是"我建的专家用不了"，
 * 而现场早就不在了。
 */
import { describe, expect, it } from 'vitest';

import { parseExpertConfig } from '@/expert/parse';
import { serializeExpertConfig } from '@/expert/serialize';
import { ExpertError, type ExpertConfig } from '@/expert/types';

function caught(run: () => unknown): ExpertError {
  try {
    run();
  } catch (error) {
    if (error instanceof ExpertError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 ExpertError，但调用正常返回了——写出一份用不了的配置正是本文件要防的事');
}

function roundTrip(config: ExpertConfig): ExpertConfig {
  return parseExpertConfig(serializeExpertConfig(config), config.name);
}

const FULL: ExpertConfig = {
  name: 'auditor',
  description: '审计员：逐条核对权限边界，只读。',
  tools: ['Read', 'Grep', 'Glob'],
  optionalTools: ['OptionalAddon'],
  tier: 'deep',
  mode: 'workspace-write',
};

const MINIMAL: ExpertConfig = {
  name: 'scout',
  description: '侦察员：先看一眼。',
  tools: ['Read'],
};

/**
 * 展示面那七栏（`topos-expert-market` D1）。**往返必须带得住它们**——写得出去、
 * 读不回来的字段，其现象是用户建了一个带头像带标签的专家，下次打开只剩个名字，
 * 而没有任何地方会报错。
 */
const DISPLAY: ExpertConfig = {
  ...FULL,
  displayName: '老审',
  profession: '审计员',
  displayDescription: '帮你把权限边界逐条看一遍',
  avatar: 'avatars/auditor.svg',
  tags: ['权限', '合规'],
  quickPrompts: ['帮我看看这份配置的权限边界'],
  category: 'engineering',
};

describe('ExpertConfig 的序列化', () => {
  it('写全字段的专家，读回来逐字段相等', () => {
    expect(roundTrip(FULL)).toEqual(FULL);
  });

  it('带展示面的专家，人名 / 职业 / 头像 / 标签 / 开场白全都读得回来', () => {
    expect(roundTrip(DISPLAY)).toEqual(DISPLAY);
  });

  it('展示面缺席时往返里不许长出来——它们各自的回退只在 display.ts 一处', () => {
    const back = roundTrip(MINIMAL);

    for (const key of [
      'displayName',
      'profession',
      'displayDescription',
      'avatar',
      'tags',
      'quickPrompts',
      'category',
    ]) {
      expect(Object.hasOwn(back, key), key).toBe(false);
    }
  });

  it('没写 tier / mode 时读回来也没有——缺省不许在往返里长出来', () => {
    // 缺省只在 `resolve.ts` 一处发生；往返里长出一个 `mode` 等于多了一处缺省，
    // 而两处迟早填成不同的值。
    const back = roundTrip(MINIMAL);

    expect(back).toEqual(MINIMAL);
    for (const key of ['tier', 'mode', 'optionalTools']) {
      expect(Object.hasOwn(back, key), key).toBe(false);
    }
  });
});

describe('表达不出来的当场拒，不写一份用不了的配置', () => {
  it('名字带路径分隔符——文件名即专家名，一个没拦住的 ../ 在写这一侧是覆盖任意文件', () => {
    for (const bad of ['../x', 'a/b', ' x']) {
      expect(caught(() => serializeExpertConfig({ ...MINIMAL, name: bad })).code, bad).toBe(
        'expert-invalid',
      );
    }
  });

  it('描述为空或带换行——它要在专家清单里占一行，模型据它选人', () => {
    expect(caught(() => serializeExpertConfig({ ...MINIMAL, description: '  ' })).code).toBe(
      'expert-invalid',
    );
    expect(
      caught(() => serializeExpertConfig({ ...MINIMAL, description: '两行\n第二行' })).code,
    ).toBe('expert-invalid');
  });

  it('工具白名单是空表——那不是一个能干活的专家，而解析那一侧照收', () => {
    // 解析放行空表（它只管字段类型），因此这一条只有写这一侧拦得住。
    expect(caught(() => serializeExpertConfig({ ...MINIMAL, tools: [] })).code).toBe(
      'expert-invalid',
    );
  });

  it('同一个工具既硬要求又可选——写出去就是一份解析器读不回来的配置', () => {
    expect(
      caught(() => serializeExpertConfig({ ...MINIMAL, tools: ['Read'], optionalTools: ['Read'] }))
        .code,
    ).toBe('expert-invalid');
  });
});
