import {
  App as AntdApp,
  Alert,
  Button,
  ConfigProvider,
  Empty,
  Menu,
  Modal,
  Skeleton,
  Space,
} from 'antd';
import { useState, useRef } from 'react';
import { DesignPreviewControls } from './design-preview-controls.js';
import { usePointerModality } from '@/shared/lib/use-pointer-modality.js';
import { CollectionShell } from '@topos/ui/v6.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { PreviewContext } from './design-preview-context.js';
import { PreviewActions, PreviewBlocks } from './design-preview-blocks.js';
import type {
  PreviewAction,
  PreviewDialog,
  PreviewScene,
  PreviewState,
} from './design-preview-types.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';
import 'antd/dist/reset.css';
import './surface-design-preview.css';

const query = new URLSearchParams(location.search);
const initialScheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = initialScheme;

function SceneBody({
  scene,
  state,
  retry,
  onAction,
}: {
  scene: PreviewScene;
  state: PreviewState;
  retry(): void;
  onAction(action: PreviewAction): void;
}) {
  const [selected, setSelected] = useState('0');
  const [search, setSearch] = useState('');
  if (state === 'loading') {
    return (
      <div className="design-preview-feedback">
        <Skeleton active paragraph={{ rows: 7 }} />
      </div>
    );
  }
  if (state === 'empty') {
    return (
      <div className="design-preview-feedback">
        <Empty
          description={
            <>
              <strong>{scene.empty?.title ?? '暂无内容'}</strong>
              <p>{scene.empty?.description}</p>
            </>
          }
        >
          <PreviewActions
            actions={scene.empty?.action === undefined ? [] : [scene.empty.action]}
            onAction={onAction}
          />
        </Empty>
      </div>
    );
  }
  const content = (
    <>
      {state === 'error' ? (
        <Alert
          type="error"
          showIcon
          title="内容未能加载"
          description="本地读取未完成，当前编辑保留。请重试。"
          action={<Button onClick={retry}>重试</Button>}
        />
      ) : null}
      {state === 'unconnected' || scene.unavailable !== undefined ? (
        <Alert
          type="warning"
          showIcon
          title="未连接"
          description={scene.unavailable ?? '所需能力尚未连接，当前内容已保留。'}
        />
      ) : null}
      <PreviewBlocks blocks={scene.blocks} onAction={onAction} />
    </>
  );
  if (scene.placement !== 'page') {
    return content;
  }
  const entries = (scene.entries ?? []).filter((entry) => entry.title.includes(search));
  return (
    <CollectionShell
      title={scene.title}
      headingPresentation="toolbar"
      query={search}
      onQuery={setSearch}
      status={entries.length === 0 ? 'no-results' : 'ready'}
      layout="rows"
      actions={<PreviewActions actions={scene.actions} onAction={onAction} />}
    >
      <div className="design-preview-collection">
        <Menu
          aria-label="条目"
          selectedKeys={[selected]}
          onSelect={({ key }) => setSelected(key)}
          items={entries.map((entry, index) => ({
            key: String(index),
            label: (
              <div className="design-preview-entry">
                <strong>{entry.title}</strong>
                <small>{entry.description}</small>
              </div>
            ),
          }))}
        />
        <div className="design-preview-detail">
          {content}
          <PreviewBlocks
            key={selected}
            blocks={entries[Number(selected)]?.blocks ?? []}
            onAction={onAction}
          />
        </div>
      </div>
    </CollectionShell>
  );
}
function Preview({
  scene,
  scheme,
  setScheme,
  scenes,
  onScene,
}: {
  scene: PreviewScene;
  scheme: 'light' | 'dark';
  setScheme(value: 'light' | 'dark'): void;
  scenes: readonly PreviewScene[];
  onScene(value: string): void;
}) {
  const [state, setState] = useState<PreviewState>((query.get('state') ?? 'ready') as PreviewState);
  const [dialog, setDialog] = useState<PreviewDialog | null>(
    query.get('dialog') === 'edit' ? (scene.dialogs?.[scene.dialog ?? ''] ?? null) : null,
  );
  const { message } = AntdApp.useApp();
  const onAction = (action: PreviewAction) => {
    if (action.dialog !== undefined) {
      setDialog(scene.dialogs?.[action.dialog] ?? null);
    } else {
      void message.info('已更新本地预览，未写入产品数据。');
    }
  };
  const retry = () => setState('ready');
  const dialogBody = useRef<HTMLDivElement>(null);
  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <DesignPreviewControls
        scene={scene}
        scenes={scenes}
        state={state}
        scheme={scheme}
        onState={setState}
        onScene={onScene}
        onScheme={(value) => {
          setScheme(value);
          document.documentElement.dataset['scheme'] = value;
        }}
      />
      <PreviewContext
        scene={scene}
        scheme={scheme}
        actions={<PreviewActions actions={scene.actions} onAction={onAction} />}
      >
        <section
          className="design-preview-surface"
          data-placement={scene.placement}
          data-fill={scene.fill === true}
        >
          {scene.placement !== 'task' ? null : (
            <header className="design-preview-heading">
              <div>
                <h1>{scene.title}</h1>
                <p>{scene.description}</p>
              </div>
              <PreviewActions actions={scene.actions} onAction={onAction} />
            </header>
          )}
          <div className="design-preview-content">
            <SceneBody scene={scene} state={state} retry={retry} onAction={onAction} />
          </div>
        </section>
      </PreviewContext>
      <Modal
        open={dialog !== null}
        afterOpenChange={(open) => {
          if (open) {
            const first = dialogBody.current?.querySelector<HTMLElement>(
              'input:not([disabled]),textarea:not([disabled]),[role="combobox"]',
            );
            const primary = dialogBody.current
              ?.closest('[role="dialog"]')
              ?.querySelector<HTMLElement>('[data-preview-primary]');
            (first ?? primary)?.focus({ preventScroll: true });
          }
        }}
        title={dialog?.title}
        width={dialog?.width ?? 640}
        onCancel={() => setDialog(null)}
        footer={
          <Space>
            <Button onClick={() => setDialog(null)}>取消</Button>
            <Button
              type="primary"
              data-preview-primary
              onClick={() => {
                setDialog(null);
                void message.info('已更新本地预览，未写入产品数据。');
              }}
            >
              {dialog?.submit ?? '保存草稿'}
            </Button>
          </Space>
        }
        styles={{ body: { maxHeight: '65vh', overflow: 'auto' } }}
      >
        {dialog === null ? null : (
          <div ref={dialogBody}>
            <PreviewBlocks blocks={dialog.blocks} onAction={onAction} />
          </div>
        )}
      </Modal>
    </ConfigProvider>
  );
}
export function SurfaceDesignGallery({
  scenes,
  initialEntry,
  initialColorScheme = initialScheme,
}: {
  scenes: readonly PreviewScene[];
  initialEntry: string;
  initialColorScheme?: 'light' | 'dark';
}) {
  usePointerModality();
  const [entry, setEntry] = useState(initialEntry);
  const [scheme, setScheme] = useState<'light' | 'dark'>(initialColorScheme);
  const scene = scenes.find((item) => item.id === entry) ?? scenes[0];
  if (scene === undefined) {
    return <Alert type="error" title="未找到界面初稿" />;
  }
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <AntdApp className="design-preview-root">
        <Preview
          key={scene.id}
          scene={scene}
          scenes={scenes}
          onScene={(value) => {
            setEntry(value);
            const url = new URL(location.href);
            url.searchParams.set('entry', value);
            history.replaceState(null, '', url);
          }}
          scheme={scheme}
          setScheme={setScheme}
        />
      </AntdApp>
    </ConfigProvider>
  );
}
