import {
  createOpenAITransport,
  type AuxiliaryModelTransportFactory,
  type UsageField,
} from '@topos/core';

/** 桌面组合根为辅助模型调用具体化同一条 OpenAI 兼容传输。 */
export const auxiliaryModelTransport: AuxiliaryModelTransportFactory = (profile, apiKey) =>
  createOpenAITransport({
    id: `openai-compatible\u0000${profile.baseUrl}`,
    baseUrl: profile.baseUrl,
    apiKey,
    auth: profile.auth,
    fillUsage: profile.fillUsage as readonly UsageField[],
  });
