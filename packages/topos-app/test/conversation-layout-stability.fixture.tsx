/**
 * 对话区布局稳定性（topos-conversation-layout-stability）：真实的会话视图 + 真实的输入框，
 * 只把后台服务换成内存替身。量右侧栏开合前后输入框的几何。`?part=image` 只摆一张图片卡片。
 */
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { useDockHeight } from '@/features/conversation/application/activity/use-dock-height.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerAddressContext } from '@/features/conversation/ui/composer/composer-address.js';
import { ComposerThinking } from '@/features/conversation/ui/composer/ComposerThinking.js';
import { ImageFileGrid } from '@/features/conversation/ui/transcript/ImageFileGrid.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import layout from '@/shared/ui/layout.module.css';

import { useHistoryRuns } from '@/app/composition/use-history-durations.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';

/** 内存里的工作区。根目录在宿主那一侧叫 `/ws`，界面从头到尾拿不到它。 */
const FILES: Record<string, string> = {
  'out/a.png': 'iVBORw0KGgo=',
  'notes/b.md': btoa('# Notes'),
};

function rejectWith(code: string): never {
  throw new RpcError(-32000, '宿主消息', { code });
}

const bridge = {
  async call(method: string, params: Record<string, unknown> = {}) {
    const path = String(params['path'] ?? '');
    if (method === 'session.replay' && query.get('history') === 'true') {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      return {
        events: 48,
        runs: Array.from({ length: 24 }, () => ({
          status: 'ok',
          durationMs: 1200,
          entries: [{ kind: 'assistant', text: '已核对', toolCalls: [] }],
        })),
      };
    }
    if (method === 'desktop.layout.read' && query.get('switchTasks') === 'true') {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      return { revision: 1, root: { kind: 'split', axis: 'x', ratios: [0.65, 0.35] } };
    }
    if (method === 'workspace.browser.list') {
      const prefix = path === '' ? '' : `${path}/`;
      const names = new Map<string, 'file' | 'directory'>();
      for (const file of Object.keys(FILES).filter((name) => name.startsWith(prefix))) {
        const [head, ...tail] = file.slice(prefix.length).split('/');
        names.set(head ?? '', tail.length > 0 ? 'directory' : 'file');
      }
      return {
        entries: [...names].map(([name, kind]) => ({ name, kind, path: `${prefix}${name}` })),
        nextOffset: null,
      };
    }
    if (method === 'workspace.browser.read') {
      const bytes = FILES[path] ?? rejectWith('WORKSPACE_BROWSER_NOT_FOUND');
      const mediaType = path.endsWith('.png') ? 'image/png' : 'text/markdown';
      return { name: path.split('/').at(-1), mediaType, bytes, revision: 'r1', nextOffset: null };
    }
    if (method === 'workspace.browser.revision') {
      return 'r1';
    }
    if (method === 'workspace.browser.locate') {
      return path.startsWith('/ws/')
        ? { path: path.slice('/ws/'.length) }
        : rejectWith('WORKSPACE_BROWSER_OUTSIDE');
    }
    throw new Error(`夹具收到了未声明的调用：${method}`);
  },
} as unknown as HostBridge;

const rows = Array.from({ length: 24 }, (_, index) => [
  {
    id: `u${index}`,
    kind: 'text' as const,
    role: 'user' as const,
    frozen: true,
    seq: index * 2 + 1,
    text: '继续',
  },
  {
    id: `a${index}`,
    kind: 'text' as const,
    frozen: true,
    seq: index * 2 + 2,
    text: `第 ${index} 段。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。这是一段足够长的回答，用来让正文在对话列变窄时重新折行，从而改变每一行的高度。`,
  },
]).flat();
if (query.get('history') === 'true') {
  for (let index = rows.length - 1; index >= 0; index -= 2) {
    rows.splice(
      index,
      0,
      ...(Array.from({ length: 8 }, (_, step) => ({
        id: `tool-${index}-${step}`,
        kind: 'tool',
        frozen: true,
        seq: index,
        callId: `call-${index}-${step}`,
        name: 'Inspect',
        status: 'completed',
        preview: '读取执行记录',
      })) as never[]),
    );
  }
}
const imageCount = Number(query.get('images') ?? '0');
if (imageCount > 0) {
  rows.push(
    ...(Array.from({ length: imageCount }, (_, index) => ({
      id: `image-${String(index)}`,
      kind: 'file',
      frozen: true,
      seq: 2,
      fileId: `image-${String(index)}`,
      name: `海报-${String(index)}.png`,
      path: `out/海报-${String(index)}.png`,
    })) as never[]),
  );
}
const transcript = { lastSeq: 48, seen: new Set<string>(), rows } as unknown as TranscriptState;

const secondTranscript: TranscriptState = {
  ...transcript,
  rows: transcript.rows.map((row) =>
    row.kind === 'text' ? { ...row, text: `核对任务：${row.text}` } : row,
  ),
};

const MODELS = [
  {
    id: 'model',
    channelId: 'channel',
    displayName: 'gpt-6-sol-with-a-very-long-profile-name',
    channelDisplayName: '渠道',
  },
] as unknown as readonly ListedModel[];

const LONG_SUMMON = {
  experts: [],
  groups: [],
  summoned: { provider: 'expert', id: '一位名字特别特别特别长的专家成员用于验证' },
} as never;

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function ImageTile() {
  return (
    <ThumbnailSourceProvider
      source={async () => ({ state: 'ready', mediaType: 'image/png', bytes: PIXEL })}
    >
      <div style={{ width: 760, padding: 40 }}>
        <ImageFileGrid
          rows={[{ id: 'image', kind: 'file', frozen: true, seq: 1, name: '海报.png' }] as never}
        />
      </div>
    </ThumbnailSourceProvider>
  );
}

function NoThumbnailRail(props: { count?: number; failRetrieve?: boolean }) {
  return (
    <ThumbnailSourceProvider source={async () => ({ state: 'none' })}>
      <div style={{ width: 760, padding: 40 }}>
        <ImageFileGrid
          onRetrieve={async (id) =>
            props.failRetrieve
              ? undefined
              : { name: `${id}.png`, mediaType: 'image/png', bytes: PIXEL }
          }
          rows={
            Array.from({ length: props.count ?? 7 }, (_, index) => ({
              id: `fallback-${index}`,
              kind: 'file',
              frozen: true,
              seq: index,
              name: `图片文件-${index}.png`,
            })) as never
          }
        />
      </div>
    </ThumbnailSourceProvider>
  );
}

const releasedThumbnailStages = new Set<'none' | 'ready'>();
for (const stage of ['none', 'ready'] as const) {
  window.addEventListener(`release-pending-${stage}`, () => releasedThumbnailStages.add(stage));
}

function waitForThumbnailStage(stage: 'none' | 'ready'): Promise<void> {
  if (releasedThumbnailStages.has(stage)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.addEventListener(`release-pending-${stage}`, () => resolve(), { once: true });
  });
}

function NoThumbnailPendingRail() {
  return (
    <ThumbnailSourceProvider
      source={async (id) => {
        if (id === 'fallback-0' || id === 'fallback-1') {
          return { state: 'none' };
        }
        const stage = id === 'fallback-6' ? 'ready' : 'none';
        await waitForThumbnailStage(stage);
        return stage === 'ready'
          ? { state: 'ready', mediaType: 'image/png', bytes: PIXEL }
          : { state: 'none' };
      }}
    >
      <NoThumbnailRows />
    </ThumbnailSourceProvider>
  );
}

function NoThumbnailRows() {
  return (
    <div style={{ width: 760, padding: 40 }}>
      <ImageFileGrid
        rows={
          Array.from({ length: 7 }, (_, index) => ({
            id: `fallback-${index}`,
            kind: 'file',
            frozen: true,
            seq: index,
            name: `图片文件-${index}.png`,
          })) as never
        }
      />
    </div>
  );
}

function MixedRail() {
  return (
    <ThumbnailSourceProvider
      source={async (id) => {
        if (id !== 'fallback-0') {
          return { state: 'none' };
        }
        await new Promise<void>((resolve) => {
          window.addEventListener('release-ready-thumbnail', () => resolve(), { once: true });
        });
        return { state: 'ready', mediaType: 'image/png', bytes: PIXEL };
      }}
    >
      <div style={{ width: 760, padding: 40 }}>
        <ImageFileGrid
          rows={
            Array.from({ length: 3 }, (_, index) => ({
              id: `fallback-${index}`,
              kind: 'file',
              frozen: true,
              seq: index,
              name: `图片文件-${index}.png`,
            })) as never
          }
        />
      </div>
    </ThumbnailSourceProvider>
  );
}

function MixedFailureRail() {
  return (
    <ThumbnailSourceProvider
      source={async (id) => {
        if (id === 'fallback-0') {
          return { state: 'none' };
        }
        if (id === 'fallback-1') {
          throw new Error('缩略图获取失败');
        }
        return { state: 'unavailable' };
      }}
    >
      <NoThumbnailRows />
    </ThumbnailSourceProvider>
  );
}

function FocusRail() {
  return (
    <ThumbnailSourceProvider
      source={async () => ({ state: 'ready', mediaType: 'image/png', bytes: PIXEL })}
    >
      <div style={{ width: 'calc(100vw - 80px)', padding: 40 }}>
        <ImageFileGrid
          rows={
            Array.from({ length: 5 }, (_, index) => ({
              id: `focus-${index}`,
              kind: 'file',
              frozen: true,
              seq: index,
              name: `图片-${index}.png`,
            })) as never
          }
        />
      </div>
    </ThumbnailSourceProvider>
  );
}

function ExpandingAddon() {
  const [wide, setWide] = useState(false);
  return (
    <button
      type="button"
      data-composer-addon
      data-expand-addon
      onClick={() => setWide((value) => !value)}
      style={{ width: wide ? 160 : 28, height: 28, flex: 'none' }}
    />
  );
}

function Addons(props: { readonly mode: string }) {
  if (props.mode === 'none') {
    return null;
  }
  if (props.mode === 'expanding') {
    return <ExpandingAddon />;
  }
  return Array.from({ length: props.mode === 'double' ? 2 : 1 }, (_, index) => (
    <span key={index} data-composer-addon style={{ width: 28, height: 28, flex: 'none' }} />
  ));
}

function Dock() {
  const ref = useDockHeight(true);
  const [addressed, setAddressed] = useState(false);
  const [pending, setPending] = useState(query.get('pending') === 'initial');
  const [composerWidth, setComposerWidth] = useState(Number(query.get('composerWidth')));
  const [modelName, setModelName] = useState(query.get('modelName'));
  const [addons, setAddons] = useState(query.get('addons') ?? 'present');
  return (
    <>
      {query.get('dynamic') === 'true' ? (
        <div>
          <button type="button" data-toggle-pending onClick={() => setPending((value) => !value)} />
          <button
            type="button"
            data-shrink-composer
            onClick={() => setComposerWidth(Number(query.get('shrinkWidth') ?? '300'))}
          />
          <button
            type="button"
            data-toggle-model-name
            onClick={() =>
              setModelName((name) =>
                name === 'gpt-5' ? 'gpt-6-sol-with-a-very-long-profile-name' : 'gpt-5',
              )
            }
          />
          <button
            type="button"
            data-toggle-addons
            onClick={() => setAddons((value) => (value === 'none' ? 'present' : 'none'))}
          />
        </div>
      ) : null}
      <div
        ref={ref}
        className={`${layout.dockBottom ?? ''}`}
        data-composer-dock="bottom"
        style={
          composerWidth > 0
            ? { maxWidth: composerWidth, marginInline: 'auto', paddingInline: 0 }
            : undefined
        }
      >
        {query.get('toggleAddress') === 'true' ? (
          <button
            type="button"
            data-toggle-address
            onClick={() => setAddressed((value) => !value)}
          />
        ) : null}
        <ComposerAddressContext.Provider
          value={{ holder: addressed ? 'fixture' : undefined, annotate: () => undefined }}
        >
          <AppComposer
            workspaceId="fixture"
            workspaces={[{ id: 'fixture', name: '一个名字很长的工作区' }]}
            sandboxMode="workspace-write"
            placement="transcript"
            dispatch={() => undefined}
            {...(pending
              ? {
                  pending: {
                    id: 'fixture-request',
                    request: {
                      type: 'permission',
                      violation: {
                        kind: 'path.outside',
                        path: '/x',
                        workspaceRoot: '/w',
                        access: 'write',
                      },
                    },
                  },
                  busy: true,
                }
              : {})}
            {...(query.get('summon') === 'long' ? { summon: LONG_SUMMON } : {})}
            // 给了上传才有附件按钮：左组的宽度要按真实内容算。
            onUpload={async () => ({ path: 'uploads/a.png' })}
            // 工具条扩展位占一个 28px 的格子：右组的宽度要按真实内容算。
            toolbarAddons={<Addons mode={addons} />}
            onComposerSendShortcutChange={() => undefined}
            models={
              modelName === null
                ? MODELS
                : ([{ ...MODELS[0], displayName: modelName }] as readonly ListedModel[])
            }
            currentModelId="model"
            thinkingControl={
              <ComposerThinking
                invalid={query.get('thinking') === 'invalid'}
                config={
                  { kind: 'toggle', mapping: 'thinking.type', defaultValue: 'disabled' } as never
                }
                value={undefined}
                onChange={() => undefined}
                onConfigure={() => undefined}
              />
            }
          />
        </ComposerAddressContext.Provider>
      </div>
    </>
  );
}

const state = {
  ...initialState(),
  route: 'transcript' as const,
  currentSessionId: 'fixture-session',
  workspaceId: 'fixture-workspace',
};

/** 有真实尺寸的图：独张的宽度由图决定，一像素量不出来。 */
function poster() {
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 300;
  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}

function Fixture() {
  const [sessionId, setSessionId] = useState(state.currentSessionId);
  const switchTasks = query.get('switchTasks') === 'true';
  const selected = { ...state, currentSessionId: sessionId };
  const { runs, ready } = useHistoryRuns(
    query.get('history') === 'true' ? bridge : undefined,
    sessionId,
    state.workspaceId,
    'idle',
  );
  const current = switchTasks
    ? { sessionId, workspaceId: state.workspaceId, phase: 'idle' as const, pendingRequests: [] }
    : undefined;
  const column = useWorkspaceFileColumn(selected, bridge);
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      <ConversationWorkspace
        composerPlacement="transcript"
        workspace={{ id: state.workspaceId, name: '验收工作区' }}
        conversationReady={ready}
        historicalStatuses={runs.map((run) => run.status)}
        historicalDurations={runs.map((run) => run.durationMs)}
        onThumbnail={async () => ({ state: 'ready', mediaType: 'image/png', bytes: poster() })}
        userName="我"
        current={current}
        {...(switchTasks ? { overlays: { bridge, surfaces: [], catalog: [] } } : {})}
        transcript={sessionId === state.currentSessionId ? transcript : secondTranscript}
        files={[]}
        filesOmitted={0}
        fileActions={{
          canReveal: () => false,
          reveal: async () => undefined,
          readOriginal: async () => undefined,
          canDownloadOriginal: () => false,
        }}
        route="transcript"
        sessionId={sessionId}
        management={null}
        header={({ inspectorOpen, onToggleInspector }) => (
          <>
            {switchTasks ? (
              <button
                type="button"
                data-switch-task
                onClick={() =>
                  setSessionId((id) =>
                    id === state.currentSessionId ? 'second-session' : state.currentSessionId,
                  )
                }
              >
                切换任务
              </button>
            ) : null}
            <WorkspaceHeader
              connected
              current={{
                sessionId,
                preview: sessionId === state.currentSessionId ? '重做插图' : '核对任务',
              }}
              navigation={{ state: selected }}
              inspectorOpen={inspectorOpen}
              onToggleInspector={onToggleInspector}
            />
          </>
        )}
        composer={<Dock />}
        error={null}
        view={{
          visiblePreview: null,
          visiblePending: null,
          visiblePage: null,
          dismissPagePreview: () => undefined,
          pane: null,
          setPane: () => undefined,
          openTranscriptArtifact: () => undefined,
          openFileEntry: () => undefined,
          setTranscriptPreview: () => undefined,
        }}
        workspaceFiles={column.files}
        onOpenWorkspaceFiles={column.open}
        localReferences={column.references}
      />
    </ConfigProvider>
  );
}

// 左侧导航展开时对话区少这么宽。
if (query.get('nav') === 'open') {
  document.getElementById('root')!.style.paddingLeft = '236px';
}

const part = query.get('part');
const standalone = part === 'image' ? <ImageTile /> : undefined;
const noThumbnail = part === 'no-thumbnail' ? <NoThumbnailRail /> : undefined;
const noThumbnailPending = part === 'no-thumbnail-pending' ? <NoThumbnailPendingRail /> : undefined;
const mixed = part === 'mixed-thumbnail' ? <MixedRail /> : undefined;
const mixedFailure = part === 'mixed-failure' ? <MixedFailureRail /> : undefined;
const single = part === 'single-no-thumbnail' ? <NoThumbnailRail count={1} /> : undefined;
const retrieveFailed =
  part === 'no-thumbnail-retrieve-failed' ? <NoThumbnailRail count={1} failRetrieve /> : undefined;
const focus = part === 'focus' ? <FocusRail /> : undefined;
function hasStandalonePart(): boolean {
  return [
    standalone,
    noThumbnail,
    noThumbnailPending,
    mixed,
    mixedFailure,
    single,
    retrieveFailed,
    focus,
  ].some((item) => item !== undefined);
}

createRoot(document.getElementById('root')!).render(
  !hasStandalonePart() ? (
    <Fixture />
  ) : (
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
      {standalone ??
        noThumbnail ??
        noThumbnailPending ??
        mixed ??
        mixedFailure ??
        single ??
        retrieveFailed ??
        focus}
    </ConfigProvider>
  ),
);
