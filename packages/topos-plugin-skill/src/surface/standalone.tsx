import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { MagnifyingGlass, Plus, Trash, UploadSimple } from '@phosphor-icons/react';
import { Alert, Button, Checkbox, ConfigProvider, Empty, Input, Modal, Select, Spin } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { OwnedPopconfirm } from '@topos/ui/shared/ui/OwnedPopconfirm.js';

import {
  skillWorkspaceListingOf,
  type SkillSurfaceItem,
  type SkillSurfaceWorkspaceListing,
} from '../browser.js';
import {
  paintSurfaceRoot,
  surfaceAppearanceOf,
  type SkillSurfaceAppearance,
} from './appearance.js';
import { readableSkillBody } from './markdown-body.js';
import { SkillMarkdownBody } from './skill-markdown-body.js';
import { createSkillSurfaceService, type SkillSurfaceService } from './skill-surface-service.js';
import './standalone.css';

type Origin = 'all' | 'builtin' | 'user' | 'workspace';
type Notice = { readonly kind: 'success' | 'error'; readonly text: string };

function originOf(item: SkillSurfaceItem): Exclude<Origin, 'all'> {
  return item.origin ?? 'builtin';
}

function originLabelOf(origin: Exclude<Origin, 'all'>): string {
  return {
    builtin: '内置',
    user: '用户级',
    workspace: '工作区',
  }[origin];
}

function matches(item: SkillSurfaceItem, query: string, origin: Origin): boolean {
  const needle = query.trim().toLocaleLowerCase();
  return (
    (origin === 'all' || originOf(item) === origin) &&
    (needle === '' ||
      [item.name, item.displayName, item.description].some((text) =>
        text?.toLocaleLowerCase().includes(needle),
      ))
  );
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() === '' ? '操作未能完成。请检查插件状态后重试。' : text;
}

function archiveSkillName(filename: string): string {
  return filename.replace(/\.(?:tar\.gz|tar\.bz2|tgz|tbz2|zip)$/iu, '');
}

function SkillAvatar(props: {
  readonly item: SkillSurfaceItem;
  readonly workspaceId: string;
  readonly service: SkillSurfaceService;
}) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let disposed = false;
    void props.service.avatar(props.workspaceId, props.item).then((value) => {
      if (!disposed) {
        setSource(value);
      }
    });
    return () => {
      disposed = true;
    };
  }, [props.item, props.service, props.workspaceId]);
  const label = props.item.displayName ?? props.item.name;
  return source === undefined ? (
    <span className="skill-avatar" aria-hidden="true">
      {label.slice(0, 1).toLocaleUpperCase()}
    </span>
  ) : (
    <img className="skill-avatar" src={source} alt="" />
  );
}

function SkillDetail(props: {
  readonly item: SkillSurfaceItem | undefined;
  readonly body: string;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onUse: () => void;
}) {
  return (
    <Modal
      className="skill-reader-modal"
      open={props.item !== undefined}
      title={props.item?.displayName ?? props.item?.name}
      footer={
        <Button type="primary" onClick={props.onUse}>
          使用此技能发起新对话
        </Button>
      }
      onCancel={props.onClose}
      destroyOnHidden
      width={860}
    >
      {props.busy ? (
        <div className="skill-reader-state" aria-label="正在载入技能详情">
          <Spin />
        </div>
      ) : (
        <article className="skill-reader" data-md>
          <SkillMarkdownBody text={readableSkillBody(props.body)} />
        </article>
      )}
    </Modal>
  );
}

function SkillInstaller(props: {
  readonly open: boolean;
  readonly items: readonly SkillSurfaceItem[];
  readonly service: SkillSurfaceService;
  readonly onClose: () => void;
  readonly onInstalled: (names: readonly string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const planned = file === undefined ? '' : archiveSkillName(file.name);
  const clash = planned !== '' && props.items.some((item) => item.name === planned);
  const install = async (): Promise<void> => {
    if (file === undefined || (clash && !force)) {
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      props.onInstalled(await props.service.installArchive(file, force));
      setFile(undefined);
      setForce(false);
    } catch (error) {
      setFailure(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={props.open}
      title="安装技能"
      okText="安装"
      cancelText="关闭"
      okButtonProps={{ disabled: file === undefined || (clash && !force) }}
      confirmLoading={busy}
      onOk={() => void install()}
      onCancel={props.onClose}
      destroyOnHidden
    >
      <p className="skill-install-hint">上传 ZIP、TGZ、TBZ2、TAR.GZ 或 TAR.BZ2 压缩包。</p>
      <input
        ref={input}
        hidden
        type="file"
        accept=".zip,.tgz,.tbz2,.tar.gz,.tar.bz2"
        onChange={(event) => {
          setFile(event.currentTarget.files?.[0]);
          setForce(false);
          setFailure('');
          event.currentTarget.value = '';
        }}
      />
      <Button icon={<UploadSimple size={15} />} onClick={() => input.current?.click()}>
        选择压缩包
      </Button>
      {file === undefined ? null : (
        <p className="skill-install-selection">
          将安装为 <code>{planned}</code> · {file.name}
        </p>
      )}
      {clash ? (
        <Checkbox checked={force} onChange={(event) => setForce(event.target.checked)}>
          覆盖已安装的同名技能（原有内容将被替换，且不可撤销）
        </Checkbox>
      ) : null}
      {failure === '' ? null : <Alert type="error" showIcon title={failure} />}
    </Modal>
  );
}

export function SkillCatalog(props: {
  readonly client: PluginSurfaceClient;
  readonly listing: SkillSurfaceWorkspaceListing;
}) {
  const service = useMemo(() => createSkillSurfaceService(props.client), [props.client]);
  const [workspaceId, setWorkspaceId] = useState(props.listing.currentWorkspaceId);
  const [items, setItems] = useState<readonly SkillSurfaceItem[]>([]);
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<Origin>('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>();
  const [selected, setSelected] = useState<SkillSurfaceItem>();
  const [body, setBody] = useState('');
  const [reading, setReading] = useState(false);
  const [installer, setInstaller] = useState(false);
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setItems(await service.list(workspaceId));
      setNotice(undefined);
    } catch (error) {
      setNotice({ kind: 'error', text: messageOf(error) });
    } finally {
      setLoading(false);
    }
  }, [service, workspaceId]);
  useEffect(() => void refresh(), [refresh]);
  const visible = useMemo(
    () => items.filter((item) => matches(item, query, origin)),
    [items, origin, query],
  );
  const open = async (item: SkillSurfaceItem): Promise<void> => {
    setSelected(item);
    setBody('');
    setReading(true);
    try {
      setBody(await service.read(workspaceId, item.name));
    } catch (error) {
      setSelected(undefined);
      setNotice({ kind: 'error', text: messageOf(error) });
    } finally {
      setReading(false);
    }
  };
  const remove = async (item: SkillSurfaceItem): Promise<void> => {
    try {
      await service.remove(workspaceId, item.name);
      setNotice({ kind: 'success', text: `已删除技能 ${item.displayName ?? item.name}。` });
      await refresh();
    } catch (error) {
      setNotice({ kind: 'error', text: messageOf(error) });
    }
  };
  return (
    <main className="skill-page">
      <header className="skill-toolbar">
        <strong>技能</strong>
        <span className="skill-count">已安装 {items.length}</span>
        <Button size="small" onClick={() => setInstaller(true)}>
          安装技能
        </Button>
        <Input
          allowClear
          aria-label="搜索技能"
          prefix={<MagnifyingGlass size={14} />}
          placeholder="搜索技能"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Select<Origin>
          aria-label="筛选技能来源"
          value={origin}
          options={[
            { value: 'all', label: '全部来源' },
            { value: 'builtin', label: '内置' },
            { value: 'user', label: '用户级' },
            { value: 'workspace', label: '工作区' },
          ]}
          onChange={setOrigin}
        />
        {props.listing.workspaces.length < 2 ? null : (
          <Select
            aria-label="选择工作区"
            value={workspaceId}
            options={props.listing.workspaces.map((workspace) => ({
              value: workspace.id,
              label: workspace.name,
            }))}
            onChange={(nextId) => {
              void props.client.call('workspace.select', { workspaceId: nextId }).then(() => {
                setWorkspaceId(nextId);
              });
            }}
          />
        )}
      </header>
      {notice === undefined ? null : (
        <Alert
          className="skill-notice"
          type={notice.kind}
          showIcon
          closable
          title={notice.text}
          onClose={() => setNotice(undefined)}
        />
      )}
      {loading ? (
        <div className="skill-state" aria-label="正在载入技能目录">
          <Spin />
        </div>
      ) : null}
      {!loading && visible.length === 0 ? (
        <Empty description="没有符合条件的技能。请调整搜索词或筛选条件。" />
      ) : null}
      {!loading && visible.length > 0 ? (
        <section aria-label="技能目录" className="skill-grid" role="list">
          {visible.map((item) => {
            const label = item.displayName ?? item.name;
            return (
              <article className="skill-card" key={item.name} role="listitem">
                <button
                  aria-label={`查看${label}`}
                  className="skill-detail"
                  type="button"
                  onClick={() => void open(item)}
                >
                  <SkillAvatar item={item} service={service} workspaceId={workspaceId} />
                  <span className="skill-copy">
                    <strong>{label}</strong>
                    <span className="skill-description">
                      {item.description ?? '这份技能暂未提供说明。'}
                    </span>
                  </span>
                </button>
                <div className="skill-actions">
                  <Button
                    className="skill-use"
                    type="text"
                    aria-label={`使用${label}发起新对话`}
                    title={`使用${label}发起新对话`}
                    onClick={() => void service.use(item.name)}
                  >
                    <Plus size={18} />
                  </Button>
                  {item.removable === true ? (
                    <OwnedPopconfirm
                      title={`删除技能 ${label}`}
                      description="删除后将移除这份技能；若存在同名的上层版本，将重新显示该版本。"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => remove(item)}
                    >
                      <Button
                        className="skill-remove"
                        type="text"
                        danger
                        aria-label={`删除${label}`}
                      >
                        <Trash size={17} />
                      </Button>
                    </OwnedPopconfirm>
                  ) : null}
                </div>
                <span className="skill-origin">{originLabelOf(originOf(item))}</span>
              </article>
            );
          })}
        </section>
      ) : null}
      <SkillDetail
        item={selected}
        body={body}
        busy={reading}
        onClose={() => setSelected(undefined)}
        onUse={() => {
          if (selected !== undefined) {
            void service.use(selected.name);
          }
        }}
      />
      <SkillInstaller
        open={installer}
        items={items}
        service={service}
        onClose={() => setInstaller(false)}
        onInstalled={(names) => {
          setInstaller(false);
          setNotice({ kind: 'success', text: `已安装：${names.join('、')}` });
          void refresh();
        }}
      />
    </main>
  );
}

async function renderSkillSurface(
  root: Root,
  client: PluginSurfaceClient,
  appearance: SkillSurfaceAppearance,
): Promise<void> {
  const listing = skillWorkspaceListingOf(await client.call('workspace.list'));
  if (listing === null) {
    throw new Error('当前工作区信息不可用。');
  }
  root.render(
    <ConfigProvider
      locale={zhCN}
      theme={antdTheme(appearance.scheme, appearance.typeSize)}
      button={{ autoInsertSpace: false }}
    >
      <SkillCatalog client={client} listing={listing} />
    </ConfigProvider>,
  );
}

export async function mountSkillSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element);
  const ownsClient = providedClient === undefined;
  const client = providedClient ?? (await connectPluginSurface('skills'));
  const appearance = await surfaceAppearanceOf(client);
  if (providedClient === undefined) {
    paintSurfaceRoot(document.documentElement, appearance);
  }
  await renderSkillSurface(root, client, appearance);
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="skills"]');
if (element !== null) {
  void mountSkillSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '技能目录暂时无法打开。请检查插件状态后重试。';
  });
}
