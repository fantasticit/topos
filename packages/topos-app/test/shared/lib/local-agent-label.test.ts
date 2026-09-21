/**
 * **本机命令行那几家在界面上的名字与图标。**
 *
 * 这张表有两个消费者（团队看板与文件面板），而它存在的理由就是那两处此前各写了一遍：
 * 第三家进来时，两处的兜底会把它显示成命令名 `gemini`，而旁边两位是产品名。
 */
import { describe, expect, it } from 'vitest';

import { localAgentLabelOf, productProviderOf } from '@/shared/lib/local-agent-label.js';

describe('本机 Agent 的界面名字', () => {
  it.each([
    ['claude', 'Claude Code'],
    ['codex', 'Codex'],
    ['gemini', 'Gemini CLI'],
    ['antigravity', 'Antigravity CLI'],
  ])('%s 报的是产品名，不是命令名', (provider, expected) => {
    expect(localAgentLabelOf(provider)).toBe(expected);
  });

  /*
   * 协议那一格是开放字符串，一个比界面新的宿主可以派出这里还不认识的一家。
   * 报它自己的名字比报「未知」有用——用户至少认得出那是什么。
   */
  it('不认识的那些照原样报出来', () => {
    expect(localAgentLabelOf('copilot')).toBe('copilot');
  });
});

describe('本机 Agent 的品牌图标', () => {
  it.each(['claude', 'codex', 'gemini'])('%s 有自己的图标', (provider) => {
    expect(productProviderOf({ kind: 'local-cli', provider })).toBe(provider);
  });

  it('内置与远程服务不配品牌图标，由调用点自己兜底', () => {
    expect(productProviderOf({ kind: 'topos' })).toBeUndefined();
    expect(productProviderOf({ kind: 'a2a' })).toBeUndefined();
    expect(productProviderOf(undefined)).toBeUndefined();
  });

  it('认不出的那一家也不配，不拿别人的图标顶上', () => {
    expect(productProviderOf({ kind: 'local-cli', provider: 'copilot' })).toBeUndefined();
  });

  /*
   * **受支持不等于画得出标志。** Antigravity CLI 是受支持的运行时
   * （`LOCAL_AGENT_PROVIDERS` 上有它），但本仓没有可分发的品牌资源。
   * 判据与词表分开正是为了这一格：拿另一家的标志去顶，用户会当场认错产品。
   */
  it('受支持但没有品牌资源的那一家不配图标', () => {
    expect(productProviderOf({ kind: 'local-cli', provider: 'antigravity' })).toBeUndefined();
  });
});
