import {
  createEndpointTransport,
  type AuxiliaryModelTransportFactory,
  type UsageField,
} from '@topos/core';

/** 桌面组合根为辅助模型调用按渠道协议具体化同一条端点传输。 */
export const auxiliaryModelTransport: AuxiliaryModelTransportFactory = (profile, apiKey) =>
  createEndpointTransport({
    protocol: profile.protocol,
    id: `${profile.protocol ?? 'openai-compatible'}\u0000${profile.baseUrl}`,
    baseUrl: profile.baseUrl,
    apiKey,
    auth: profile.auth,
    credentialHeader: profile.credentialHeader,
    fillUsage: profile.fillUsage as readonly UsageField[],
  });
