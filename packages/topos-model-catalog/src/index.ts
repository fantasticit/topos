/**
 * `@topos/model-catalog`：模型资料库。
 *
 * 与 `@topos/doctor` 同类的共享库：不自行选择模型端点。资料下载由宿主负责，
 * 目录代码把下载来的 JSON 投影成快照。**只由 `@topos/host` 依赖，不进 webview，不进 core**
 * ——运行时读的是写进模型档案的快照值，资料库升级不会静默改变运行行为。
 */
export { kindFromName } from './classify.js';
export { MODELS_DEV_URL, projectModelsDev } from './project.js';
export { matchProvider, providerModelIds, resolveModelFacts } from './resolve.js';
export type { ResolveInput } from './resolve.js';
export { builtinSnapshot, parseSnapshot } from './snapshot.js';
export { suggestThinking } from './thinking.js';
export type {
  CatalogModality,
  CatalogRecord,
  CatalogSnapshot,
  EndpointFacts,
  FactSource,
  ModelFacts,
  ModelKind,
  ModelThinkingFacts,
  ProviderLocator,
  SuggestedThinking,
} from './types.js';

export { LOCAL_CLIENTS, runLocalClient, type LocalClient } from './local-model-process.js';
export { detectLocalClient, type LocalClientDetection } from './local-client-detect.js';
export { createLocalModelTransport } from './local-model-transport.js';
