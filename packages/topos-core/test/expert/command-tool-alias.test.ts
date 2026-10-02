/**
 * **专家配置是可移植数据，命令工具的两种拼法必须都认。**
 *
 * 命令工具在 Windows 上叫 `PowerShell`、别处叫 `Bash`（`topos-windows-runnable`
 * D-W1）。而 `<ws>/experts/*.json` 是用户自己写的、还会跟着工作区跨机器同步——
 * 让配置里的名字跟着平台走，等于要求用户为每个平台各写一份，而两份必然漂移。
 *
 * 实测撞到的形态：Windows 上 `subagent_start researcher` 报
 * 「专家 researcher 声明了未注册的工具：Bash」，于是那个专家、用它的团队、
 * 以及流程模板里的 `[专家:researcher]` 一起断。
 *
 * 判据落在 `toolNames` 上（下游 `selectTools` 就是按它去工具池里挑的），
 * 而不是"没抛错"——不抛错但挑不到东西，是同一种失败的安静版本。
 */
import { describe, expect, it } from 'vitest';

import { resolveExpertConfig } from '@/expert/resolve';
import type { ExpertConfig } from '@/expert/types';

const BASE: ExpertConfig = {
  name: 'researcher',
  description: '调研员',
  tools: ['Read', 'Bash'],
};

const UNIX = ['Inspect', 'Read', 'Glob', 'Grep', 'Bash'];
const WINDOWS = ['Inspect', 'Read', 'Glob', 'Grep', 'PowerShell'];

describe('专家白名单里的命令工具', () => {
  it('配置写 Bash、本机注册的是 Bash —— 原样拿到', () => {
    expect(resolveExpertConfig(BASE, UNIX).toolNames).toEqual(['Read', 'Bash']);
  });

  it('配置写 Bash、本机注册的是 PowerShell —— 换成注册的那个', () => {
    expect(resolveExpertConfig(BASE, WINDOWS).toolNames).toEqual(['Read', 'PowerShell']);
  });

  it('反向也成立：配置写 PowerShell、本机是 Bash', () => {
    const config: ExpertConfig = { ...BASE, tools: ['Read', 'PowerShell'] };

    expect(resolveExpertConfig(config, UNIX).toolNames).toEqual(['Read', 'Bash']);
  });

  /**
   * 沙箱不可用时整个装配都没有命令工具（D-W5 的降级）。此时报「未注册的工具」
   * 会把一次**有意的**降级变成一次硬失败，而那句话还指着一个与真实原因无关的
   * 东西——父代理自己也没有这个工具。
   */
  it('本机一个命令工具都没有 —— 丢掉它，不把降级变成硬失败', () => {
    const resolved = resolveExpertConfig(BASE, ['Inspect', 'Read', 'Glob', 'Grep']);

    expect(resolved.toolNames).toEqual(['Read']);
  });

  /**
   * 两种拼法同时出现在白名单里（脚手架模板一度就是这样）。映射之后它们是同一个
   * 名字，不去重的话 `selectTools` 会按名字挑出两条同名工具塞给模型。
   */
  it('两个拼法都写了也只拿到一个 —— 映射之后要去重', () => {
    const both: ExpertConfig = { ...BASE, tools: ['Read', 'Bash', 'PowerShell'] };

    expect(resolveExpertConfig(both, WINDOWS).toolNames).toEqual(['Read', 'PowerShell']);
    expect(resolveExpertConfig(both, UNIX).toolNames).toEqual(['Read', 'Bash']);
  });

  it('真正拼错的名字仍然抛 —— 这条豁免只给命令工具', () => {
    const typo: ExpertConfig = { ...BASE, tools: ['Read', 'Bahs'] };

    expect(() => resolveExpertConfig(typo, WINDOWS)).toThrow(/未注册的工具/);
  });

  it('拼错的名字与命令工具同时出现时，报的是那个拼错的', () => {
    const mixed: ExpertConfig = { ...BASE, tools: ['Bash', 'Nope'] };

    expect(() => resolveExpertConfig(mixed, WINDOWS)).toThrow(/Nope/);
  });
});
