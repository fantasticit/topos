/**
 * **本机 Agent 的品牌图标**（自 App `local-agent-label.test.ts` 迁入：判据住在 `AgentProductIcon`）。
 *
 * 受支持不等于画得出标志：Antigravity CLI 是受支持的运行时，但本仓没有可分发的品牌资源。拿另一家的
 * 标志去顶，用户会当场认错产品。
 */
import { describe, expect, it } from 'vitest';

import { agentProductProviderOf } from '@/shared/ui/AgentProductIcon.js';

describe('本机 Agent 的品牌图标', () => {
  it.each(['claude', 'codex', 'gemini'])('%s 有自己的图标', (provider) => {
    expect(agentProductProviderOf(provider)).toBe(provider);
  });

  it.each(['copilot', 'antigravity'])('%s 不配图标，不拿别人的顶上', (provider) => {
    expect(agentProductProviderOf(provider)).toBeUndefined();
  });
});
