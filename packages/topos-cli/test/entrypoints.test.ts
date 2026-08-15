/**
 * 包的转出面。
 *
 * 转出面是**公开契约**：少一个名字是破坏性变更，多一个名字是无意中许下的承诺。
 * 逐个点名而不是"至少包含"，理由与依赖白名单相同——后者留下的余地，
 * 会以「反正也没少什么」的姿态被逐渐填满。
 */
import { describe, expect, it } from 'vitest';

import * as entry from '@/index.js';
import * as render from '@/render/index.js';
import * as transport from '@/transport/index.js';
import * as view from '@/view/index.js';

const namesOf = (module: object): readonly string[] => Object.keys(module).sort();

/**
 * 命令面的转出。
 *
 * 逐个点名的价值在这里体现得最清楚：`createScriptedConnector` 曾经坐在这张清单上，
 * 而它是**测试替身**（存在理由就是"不必先起一个真端点"）——列出来才让人看见了它，
 * 看见之后判断是**它不该出包**：它没有给出转出面上还没有的能力，
 * 身子就是 `createInProcessTransportPair()` 加 `serveRun()`，两者都已在清单上。
 * 因此它退回包内，只供本包测试使用（见 `commands/index.ts` 的注释）。
 *
 * 下面这条断言是**整体相等**：新增一个名字必须显式加进来，
 * 松成"包含"，转出面就会以"反正也没少什么"的姿态被逐渐填满。
 */
const COMMAND_SURFACE = [
  'DEFAULT_USER_ID',
  'DEFAULT_WORKSPACE_ID',
  'ENV_KEYS',
  'FILL_USAGE_FIELDS',
  'FILL_USAGE_SHORTHAND',
  'SANDBOX_UNAVAILABLE_CODE',
  'SELECTION_DOC_KEY',
  'TRANSPORTS',
  // 产物命令面（`topos-artifacts` tasks 9）：命令本身，加上排版里那条
  // 「已过期清理 ≠ 不存在」的落点——Web 宿主自己画资料库页时不该重新发现它。
  'EMPTY_LIST_HINT',
  'EMPTY_SEARCH_HINT',
  'artifactCommand',
  'artifactDetail',
  'artifactLine',
  'collectDoctorFacts',
  'createInProcessConnector',
  'createPlainPrinter',
  'dispatch',
  'doctorCommand',
  'doctorExitCode',
  'driveRun',
  'exitCodeOf',
  'formatDoctor',
  'formatReport',
  // 状态栏上的"我在哪儿"：读 `.git/HEAD`，不起子进程。
  'gitBranchOf',
  'libraryCommand',
  'mountInkTui',
  // 持续会话的界面宿主。与 `mountInkTui` 同一个理由在这儿：换渲染库要动的接缝。
  'mountReplUi',
  'parseArgs',
  'plainLine',
  'readConfig',
  'readSelection',
  'replayCommand',
  'replayEvents',
  'reportCommand',
  'resolveWorkspaceId',
  'runCommand',
  'serveRun',
  'shortenPath',
  'wsCommand',
] as const;

describe('包入口', () => {
  it('转出三层的公开面加上退出码、版本与命令面', () => {
    expect(namesOf(entry)).toEqual(
      [
        'CLI_VERSION',
        'EXIT_CODES',
        'isSuccessExit',
        'runCli',
        'runtimeFacts',
        ...COMMAND_SURFACE,
        ...namesOf(transport),
        ...namesOf(view),
        ...namesOf(render),
      ].sort(),
    );
  });

  it('传输层转出两种实现与共用的编解码管道', () => {
    expect(namesOf(transport)).toEqual([
      'MAX_LINE_BYTES',
      'createClientTransport',
      'createInProcessTransportPair',
      'createLineSplitter',
      'createServerTransport',
      'createStdioClientTransport',
      'createStdioServerTransport',
    ]);
  });

  it('翻译层转出翻译函数、续传游标与请求受理', () => {
    expect(namesOf(view)).toEqual([
      'DETAIL_LIMIT',
      'EMPTY_SUMMARY',
      // 请求受理：把协议请求变成界面能呈现的提示，并把按键变回应答载荷。
      // `unavailableReplyOf` 单列而不是并进 `replyPayloadOf`——「没有应答通道」
      // 不是一种答案，它压根没经过任何人。
      'admitRequest',
      'boundaryViewOf',
      'createSessionView',
      'isSuccessOutcome',
      'promptOutcomeOf',
      'replyDetailOf',
      'replyPayloadOf',
      'runOutcomeOf',
      'summarizeInput',
      'translateEvent',
      'unavailableReplyOf',
    ]);
  });

  it('渲染层转出词汇表、归约器、合并闸、进度与组件', () => {
    expect(namesOf(render)).toEqual([
      // 审批与提问的呈现（tasks 4）
      'ANSWER_LIMIT',
      'APPROVAL_CHOICES',
      'APPROVAL_KEYS',
      // 产出行（design D10）：取回命令的字面量与大小算式，命令面与非交互打印器共用。
      'ARTIFACT_GET_COMMAND',
      'ActivePromptPanel',
      'ActiveSegmentBlock',
      'ActiveStreamPanel',
      'ActiveToolPanel',
      'ActiveToolRow',
      'BOUNDARY_KINDS',
      // 持续会话的界面（design D4）：横幅、常驻输入框、状态栏、轮次行、展开面板。
      'Banner',
      'DRAFT_LIMIT',
      'EMPTY_TRANSCRIPT',
      'EXCERPT_EXPAND_LINES',
      'EXCERPT_LINES',
      'ExpandedArtifactPanel',
      'ExpandedOutputPanel',
      'FRAME_INTERVAL_MS',
      'FrozenArtifactRow',
      'FrozenNoteRow',
      'FrozenPromptRow',
      'FrozenRow',
      'FrozenTextBlock',
      'FrozenToolRow',
      'FrozenTurnRow',
      'NOTE_LEVELS',
      // 瞬时区（design D4 第 4 条）：通知的条数上限与它的面板。
      'NOTICE_LIMIT',
      'NoticePanel',
      // 工具进度（协议增补带来的）：上限与压缩都在渲染侧，
      // 因为协议层刻意不做节流——高频输出的节流责任在两端，不在中间。
      'PROGRESS_LIMIT',
      'PROMPT_OUTCOMES',
      'PromptPanel',
      'RECENT_LIMIT',
      'RUN_OUTCOMES',
      'ReplApp',
      'ReplInput',
      'RunFooter',
      'StatusBar',
      'TOOL_CATEGORIES',
      'TOOL_OUTCOMES',
      'Transcript',
      'TranscriptApp',
      // 用量口径是**呈现的词汇**：环境变量只是它的一个取值来源（见 commands/index.ts）。
      'USAGE_SCOPES',
      'VIEW_CHANNELS',
      // 运行指示的动态词表与轮换周期（tasks 3.2d）。
      'WORD_ROTATE_MS',
      'WORKING_WORDS',
      'WorkingLine',
      'advanceProgress',
      'applyInputKey',
      'applyPromptKey',
      'artifactGetCommand',
      'artifactHeadline',
      'asciiMode',
      'collapseOutput',
      'compactProgress',
      'contextUsage',
      'createCoalescer',
      'createLedger',
      'draftLine',
      'emptyReplView',
      'excerptLineCount',
      'excerptLines',
      'formatBytes',
      'formatContextUsage',
      'formatElapsed',
      'groupDigits',
      'noticeLine',
      'orderedActiveTools',
      'progressText',
      'reduceAll',
      'reduceRepl',
      'reduceReplAll',
      'reduceTranscript',
      'sealProgress',
      'supersededText',
      'useReduced',
      'useTranscript',
      'workingWord',
    ]);
  });

  it('刻意不转出内部的监听器表——它是实现细节，转出去就成了契约', () => {
    expect(namesOf(transport)).not.toContain('createEmitter');
    expect(namesOf(transport)).not.toContain('createLatch');
  });
});
