import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type {
  TranscriptState,
  GuiRow,
} from '@/features/conversation/model/transcript/transcript-types.js';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';

export const models: readonly ListedModel[] = [
  {
    id: 'local-model-a',
    channelId: 'local-source-a',
    channelDisplayName: 'OpenAI',
    displayName: 'GPT-5.1 Codex',
    remoteModelId: 'sample-a',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
  {
    id: 'local-model-b',
    channelId: 'local-source-b',
    channelDisplayName: 'Anthropic',
    displayName: 'Claude Sonnet 4.5',
    remoteModelId: 'sample-b',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
];
export const request: PendingRequest = {
  id: 'request-current',
  request: {
    type: 'permission',
    callId: 'build-current',
    toolName: '执行命令',
    approvalMode: 'standard',
    command: 'ls ../shared',
    violation: {
      kind: 'path.outside',
      path: '~/shared',
      workspaceRoot: '~/project',
      access: 'read',
    },
    target: {
      kind: 'command',
      command: 'ls ../shared',
      cwd: '~/project',
      shell: 'sh',
      sandboxMode: 'workspace-write',
    },
    candidates: [{ id: 'allow-once', action: 'allow', scope: 'call' }],
  },
};
const first: readonly GuiRow[] = [
  {
    id: 'user-previous',
    kind: 'text',
    role: 'user',
    frozen: true,
    seq: 1,
    text: '先检查项目配置。',
  },
  {
    id: 'read-previous',
    kind: 'tool',
    name: 'Read',
    frozen: true,
    seq: 2,
    callId: 'read-previous',
    status: 'completed',
    summary: 'package.json',
    preview: '已读取项目配置。',
  },
  {
    id: 'answer-previous',
    kind: 'text',
    frozen: true,
    seq: 3,
    text: '项目配置已确认，可以继续检查构建。',
    durationMs: 3400,
    runStatus: 'ok',
  },
  {
    id: 'user-current',
    kind: 'text',
    role: 'user',
    frozen: true,
    seq: 4,
    text: '请检查当前项目的构建情况。',
  },
];
export function transcriptFor(screen: string, chunk = 1): TranscriptState {
  const running = screen === 's04-output' || screen === 's03-approval';
  const output =
    chunk === 1
      ? '> project build\nvite building…\ntransforming (18) src/main.ts'
      : '> project build\nvite building…\ntransforming (18) src/main.ts\ntransforming (42) src/view.ts';
  const tail: GuiRow[] =
    screen === 's03-approval'
      ? [
          {
            id: 'build-current',
            callId: 'build-current',
            kind: 'tool',
            name: 'Bash',
            summary: 'ls ../shared',
            frozen: false,
            seq: 5,
            status: 'running',
          },
          {
            id: request.id,
            callId: 'build-current',
            kind: 'request',
            requestType: 'permission',
            toolName: '执行命令',
            frozen: false,
            seq: 6,
            originalRequest: request.request,
            status: 'pending',
          },
        ]
      : [
          {
            id: 'build-current',
            callId: 'build-current',
            kind: 'tool',
            name: 'Bash',
            summary: 'pnpm build',
            frozen: !running,
            seq: 5,
            status: running ? 'running' : 'completed',
            detailKind: 'plain',
            preview: running ? output : '> project build\n构建已结束。',
          },
          ...(!running
            ? [
                {
                  id: 'answer-current',
                  kind: 'text' as const,
                  frozen: true,
                  seq: 6,
                  text: '构建检查已结束，可以查看处理记录中的原始输出。',
                  runStatus: 'ok',
                  durationMs: 8200,
                },
              ]
            : []),
        ];
  return { lastSeq: 6 + chunk, seen: new Set(), rows: [...first, ...tail] } as TranscriptState;
}
