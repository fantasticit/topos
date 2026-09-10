/** 使用真实组件的离线验收夹具，不连接宿主或启动外部程序。 */
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ExternalAgentCenter } from '@/features/external-agent/ui/ExternalAgentCenter.js';
import { ExternalTasks } from '@/features/external-agent/ui/ExternalTasks.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { NewEngineSession } from '@/features/external-agent/ui/NewEngineSession.js';
import { ExternalTaskDetails } from '@/features/external-agent/ui/ExternalTaskDetails.js';
import { ExternalComposer } from '@/features/external-agent/ui/ExternalComposer.js';
import type { ExternalAgentPort, ExternalTaskView } from '@/features/external-agent/model/types.js';
import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
applyAppearance(document.documentElement, DEFAULT_APPEARANCE, scheme);
const profiles = [
  {
    id: 'codex',
    name: 'Codex',
    provider: 'codex' as const,
    command: 'codex',
    enabled: true,
    model: 'gpt-5.4-mini',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    provider: 'claude' as const,
    command: 'claude',
    enabled: true,
  },
];
const task: ExternalTaskView = {
  id: 'sample',
  ownerSessionId: 'owner',
  sessionId: 'external',
  task: '完善参数检查并补充测试',
  profile: profiles[0]!,
  status: 'completed',
  revision: 4,
  providerSessionId: 'saved-session',
  queue: [],
  directory: {
    project: 'D:/Projects/project',
    cwd: 'D:/Topos/worktrees/sample',
    git: {
      head: 'abc123456789',
      taskBranch: 'codex/external-agent/sample',
      targetBranch: 'main',
      worktree: 'D:/Topos/worktrees/sample',
      repository: 'D:/Projects/project',
    },
  },
};
const port: ExternalAgentPort = {
  async list() {
    return profiles;
  },
  async upsert() {},
  async remove() {},
  async check(id) {
    return {
      state: id === 'codex' ? 'ready' : 'not-installed',
      detail: id === 'codex' ? '已登录，可开始任务。' : '未找到程序，请安装后重新检查。',
      version: '0.139.0',
    };
  },
  async binding() {
    return null;
  },
  async tasks() {
    return [task];
  },
  async logs() {
    return [
      { seq: 1, event: { kind: 'submitted', text: task.task } },
      {
        seq: 2,
        event: {
          kind: 'provider',
          data: {
            kind: 'text',
            text: '已补充输入检查和对应测试。测试通过，修改保存在任务工作树中。',
          },
        },
      },
    ];
  },
  async diff() {
    return {
      fingerprint: 'review-1',
      targetHead: 'abc123456789',
      targetBranch: 'main',
      availableBranches: ['main'],
      cleanTarget: true,
      patch: '- const result = handle(input);\n+ const result = handle(validate(input));',
      truncated: false,
      files: [{ path: 'src/handler.ts', status: 'modified', bytes: 420, binary: false }],
    };
  },
  async merge() {
    return { conflict: false };
  },
  async cancel() {},
};
function View() {
  if (params.get('view') === 'status') {
    return <StatusPreview />;
  }
  if (params.get('view') === 'engine') {
    return (
      <NewEngineSession port={port} onCancel={() => undefined} onCreate={async () => undefined} />
    );
  }
  if (params.get('view') === 'details') {
    return (
      <ExternalTaskDetails port={port} task={task} sessionId="owner" onClose={() => undefined} />
    );
  }
  if (params.get('view') === 'authorization') {
    return (
      <ExternalComposer
        placement="transcript"
        binding={{ agent: 'Codex', project: task.directory.project, sessionId: 'external' }}
        state={{
          workspaceId: 'workspace',
          currentSessionId: 'external',
          sandboxMode: 'danger-full-access',
          pendingSkill: '',
          pendingPrompt: '',
          composerSendShortcut: 'enter',
          appShortcuts: { stopGeneration: 'Escape' },
        }}
        current={{
          sessionId: 'external',
          workspaceId: 'workspace',
          phase: 'needs-input',
          pendingRequests: [
            {
              id: 'permission',
              request: {
                type: 'input',
                prompt: `授权外部任务\n\nAgent：Codex  \n程序：codex  \n实际执行目录：${task.directory.cwd}  \nGit 基线：main · abc123456789  \n从 HEAD 创建，不复制源目录未提交修改。\n\n任务：${task.task}\n\n执行权限：本任务完全访问。外部 CLI 使用内置工具执行操作，Topos 不逐项审批内部调用。工作目录与工作树不构成强制沙箱。授权仅在当前宿主生命周期内对本任务有效。`,
                choices: [
                  { id: 'reject', label: '暂不执行' },
                  { id: 'authorize-task', label: '授权并执行' },
                ],
              },
            },
          ],
        }}
        dispatch={() => undefined}
        workspaces={[]}
        library={[]}
        models={[]}
        currentModelId={null}
        lastError=""
        onSend={() => undefined}
        onStop={() => undefined}
        onAnswer={() => undefined}
        onSelectModel={() => undefined}
        onSelectWorkspace={() => undefined}
        onCreateWorkspace={() => undefined}
      />
    );
  }
  return <ExternalAgentCenter port={port} />;
}
function StatusPreview() {
  const status = params.get('status') ?? 'failed';
  return (
    <>
      <h2>当前对话</h2>
      <p>Codex · {status === 'running' ? '执行中' : '执行失败'}</p>
      <p>
        {status === 'running'
          ? '正在处理指令，可以继续追加。'
          : '当前模型需要更新版本的 Codex，请配置兼容模型或更新程序。'}
      </p>
      <div style={{ marginTop: 220 }}>
        <ExternalTasks
          port={port}
          tasks={[{ ...task, delivery: 'conversation', status }]}
          sessionId="owner"
          onOpen={() => undefined}
          onConfigure={() => undefined}
        />
        <AppComposer
          placement="transcript"
          workspaceId="sample"
          sandboxMode="read-only"
          dispatch={() => undefined}
          busy={status === 'running'}
          recipients={{
            options: [{ id: 'codex', label: 'Codex' }],
            initial: { id: 'codex', label: 'Codex' },
            project: task.directory.project,
            onProjectChange: () => undefined,
            onOpen: () => undefined,
            onConfigure: () => undefined,
          }}
        />
      </div>
      <p>实现验收夹具 · 本页使用模拟数据</p>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 14, false)} button={{ autoInsertSpace: false }}>
    <main style={{ padding: 24, maxWidth: 1000, margin: '0 auto', height: '100dvh' }}>
      <View />
    </main>
  </ConfigProvider>,
);
