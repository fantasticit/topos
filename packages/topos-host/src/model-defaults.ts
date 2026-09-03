import type { AgentConfig, ResolvedModelProfile } from '@topos/core';

/** 将对话模型预设投影到单轮配置；调用方随后提供的显式参数可继续覆盖这些值。 */
export function chatModelDefaultsOf(
  profile: ResolvedModelProfile,
): Pick<AgentConfig, 'temperature' | 'topP' | 'maxOutputTokens'> {
  if (profile.defaults.purpose !== 'chat') {
    return {};
  }
  const { temperature, topP, maxOutputTokens } = profile.defaults;
  return {
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { topP }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
  };
}
