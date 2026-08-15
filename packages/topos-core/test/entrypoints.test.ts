import { describe, expect, it } from 'vitest';

import * as runtimeEntry from '@/index';
import * as protocolEntry from '@/protocol';

const REQUIRED_PROTOCOL_EXPORTS = [
  'PROTOCOL_VERSION',
  'SUPPORTED_PROTOCOL_VERSIONS',
  'checkVersion',
  'versionMismatchFrame',
  'encodeFrame',
  'decodeFrame',
  'decodeServerFrame',
  'decodeClientFrame',
  'parseFrame',
  'isServerFrame',
  'isClientFrame',
  'createSeqCounter',
  'createServerJournal',
  'createClientFrames',
  'isSuccessfulRun',
  'emptyUsage',
  'isApproved',
  'hasApprovalChannel',
];

/**
 * 运行时入口必须让消费者（命令行、后端适配器）拿到各模块的公共 API。
 *
 * 缺了它们，消费者只能去引包内深层路径（`@topos/core/dist/session/types.js`），
 * 而那等于把内部目录结构变成公开契约——此后连挪一个文件都是破坏性变更。
 * 逐模块各点一个代表符号：全列一遍会让这条用例变成 index.ts 的复印件，
 * 改一个导出就要改两处，而它本该只回答"这个模块接出来了没有"。
 */
const REQUIRED_RUNTIME_EXPORTS = [
  // registry
  'createRegistry',
  'defineService',
  'defineWaterfall',
  'combineDisposers',
  // store（只有接口与纯逻辑，本地实现不在其列）
  'StoreError',
  'spillText',
  // scope
  'createAgentHomeLayout',
  'resolveWithinWorkspace',
  'WorkspaceBoundaryError',
  // session
  'deriveMessages',
  'forkSession',
  'openSessionLog',
  'createModelRequestAssembler',
  'assertModelVisibleLogged',
  'MODEL_VISIBLE_EVENT_TYPES',
  // prompt
  'assemblePrompt',
  'createPromptSource',
  'recordSystemPrompt',
  'SAFETY_SECTION_ORDER',
  // model（端点词汇表与判定；端点实现与客户端工厂都不在其列）
  'ModelError',
  'resolveRunStop',
  'normalizeTransportUsage',
  'CONTEXT_OVERFLOW_PHRASES',
  'MODEL_USAGE_FIELDS',
  // tools（接口与词汇表；内置工具的工厂不在其列）
  'DEFAULT_TOOL_NAMES',
  'TOOL_ERROR_CODES',
  'ToolConfigError',
  // artifact / library（交付面：词汇表、纯函数与资料库接口；工具工厂不在其列）
  'ARTIFACT_KINDS',
  'ArtifactError',
  'collectOutputDir',
  'publishFromWorkspace',
  'createArtifactLibrary',
  'DEFAULT_RETENTION_POLICY',
  'explainLookup',
  'planRetention',
  'artifactViewOf',
  'exportArtifact',
  // preview（接缝与核心自带的唯一提供方；宿主的渲染器一律从外面接进来）
  'createPreviewSeam',
  'createTextExcerptProvider',
  // loop（拦截点与分流表；runAgentLoop 不在其列）
  'AGENT_PRE_STEP',
  'TOOLS_PRE_EXECUTE',
  'TOOL_FAILURE_CLASSIFICATION',
  'classifyToolFailure',
  // security（四态词汇；闸门与提问工具的工厂不在其列）
  'APPROVAL_CAUSES',
  'ASK_OUTCOMES',
  // composition
  'createProcessContext',
  'createAgent',
  'createToolSuite',
  'BUILTIN_PROMPTS_DIR',
  'MODEL_TRANSPORT_SEAM',
];

describe('双入口导出', () => {
  it('./protocol 桶导出协议全部公开符号', () => {
    expect(REQUIRED_PROTOCOL_EXPORTS.filter((name) => !(name in protocolEntry))).toEqual([]);
  });

  it('运行时入口 . 转出协议符号，消费者无需两处引入', () => {
    expect(REQUIRED_PROTOCOL_EXPORTS.filter((name) => !(name in runtimeEntry))).toEqual([]);
  });

  it('两个入口导出的是同一份实现，不存在重复副本', () => {
    expect(runtimeEntry.encodeFrame).toBe(protocolEntry.encodeFrame);
  });

  it('运行时入口转出各模块的公共 API，消费者不必去引包内深层路径', () => {
    expect(REQUIRED_RUNTIME_EXPORTS.filter((name) => !(name in runtimeEntry))).toEqual([]);
  });

  it('./protocol 保持零 node 依赖：运行时才有的东西一个都不许漏进去', () => {
    const leaked = REQUIRED_RUNTIME_EXPORTS.filter((name) => name in protocolEntry);

    expect(leaked).toEqual([]);
  });

  it('防伪机制的私有部分不在公开面上——拿到就能伪造"来自日志"的模型消息', () => {
    const exported = Object.keys(runtimeEntry);

    expect(exported).not.toContain('mintMessage');
    expect(exported).not.toContain('sealRequest');
    expect(exported).not.toContain('PROVENANCE');
  });

  it('提供方选择器不出包：能拿到它就能在组合根之外造接缝', () => {
    const exported = Object.keys(runtimeEntry);

    expect(exported).not.toContain('selectStorageProvider');
    expect(exported).not.toContain('selectPromptFileSystem');
    expect(exported).not.toContain('selectPromptWatcher');
  });
});
