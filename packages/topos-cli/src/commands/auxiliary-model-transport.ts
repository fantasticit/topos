import {
  createOpenAITransport,
  type AuxiliaryModelTransportFactory,
  type UsageField,
} from '@topos/core';

/** 组合根具体化通用传输；绑定键、模型选择与用途完全归插件。 */
export const auxiliaryModelTransport: AuxiliaryModelTransportFactory = (profile, apiKey) =>
  createOpenAITransport({
    baseUrl: profile.baseUrl,
    apiKey,
    fillUsage: profile.fillUsage as readonly UsageField[],
  });
