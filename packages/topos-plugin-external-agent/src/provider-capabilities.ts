import type { ExternalProvider } from './ports.js';

/** 声明的是本适配器实际消费的证据，不把供应商潜在能力当成已接线能力。 */
export interface ProviderCapabilities {
  readonly transport: 'json-rpc' | 'stream-json';
  readonly resumeEvidence: 'handshake' | 'response';
  readonly latestInput: 'reported' | 'unavailable';
  readonly contextUsed: 'unavailable';
  readonly capacity: 'reported' | 'unavailable';
}

export const PROVIDER_CAPABILITIES: Readonly<Record<ExternalProvider, ProviderCapabilities>> = {
  antigravity: {
    transport: 'stream-json',
    resumeEvidence: 'response',
    latestInput: 'unavailable',
    contextUsed: 'unavailable',
    capacity: 'unavailable',
  },
  codex: {
    transport: 'json-rpc',
    resumeEvidence: 'handshake',
    latestInput: 'reported',
    contextUsed: 'unavailable',
    capacity: 'reported',
  },
  claude: {
    transport: 'stream-json',
    resumeEvidence: 'response',
    latestInput: 'reported',
    contextUsed: 'unavailable',
    capacity: 'unavailable',
  },
  gemini: {
    transport: 'stream-json',
    resumeEvidence: 'response',
    latestInput: 'unavailable',
    contextUsed: 'unavailable',
    capacity: 'unavailable',
  },
};
