import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Input, Modal, Select, Skeleton } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { HubFailure, HubSkill } from '../hub-types.js';
import type { HubInstallReceipt } from '../hub-install.js';
import type { LibraryCall } from './library-client.js';
import { SkillMarkdownBody } from './skill-markdown-body.js';

interface PreviewReply {
  error?: HubFailure;
  previewId: string;
  body: string;
  catalog: { name: string; description?: string; version?: string };
  files: { path: string; bytes: number }[];
}
export function HubDetail(props: {
  readonly item: HubSkill;
  readonly sourceName: string;
  readonly call: LibraryCall;
  readonly client: PluginSurfaceClient;
  readonly scope: string;
  readonly workspaceId: string;
  readonly installed: HubInstallReceipt | undefined;
  readonly onClose: () => void;
  readonly onRefreshCatalog?: (() => void) | undefined;
  readonly onChanged: () => void;
}) {
  const [version, setVersion] = useState<string>();
  const [detail, setDetail] = useState<HubSkill>();
  const [versions, setVersions] = useState<readonly string[]>([]);
  const [versionError, setVersionError] = useState(false);
  const [preview, setPreview] = useState<PreviewReply>();
  const [name, setName] = useState(props.installed?.name ?? '');
  const [failure, setFailure] = useState<HubFailure>();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { sourceId, slug, owner } = props.item;
  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setFailure(undefined);
    setVersionError(false);
    const identity = { sourceId, slug, owner };
    const load = async () => {
      const [item, history] = await Promise.all([
        props.call<HubSkill>('skill.hub.detail', identity),
        props.call<{ versions: readonly string[] }>('skill.hub.versions', identity).catch(() => {
          if (active) {
            setVersionError(true);
          }
          return { versions: [] };
        }),
      ]);
      if (!active) {
        return;
      }
      setDetail(item);
      setVersions(history.versions);
      const selected = version ?? item.version ?? history.versions[0];
      if (!selected) {
        setFailure({
          code: 'HUB_VERSION_MISSING',
          message: '技能没有可安装版本，请刷新来源或选择其他技能。',
        });
        return;
      }
      const reply = await props.call<PreviewReply>('skill.hub.preview', {
        ...identity,
        version: selected,
      });
      if (!active) {
        return;
      }
      if (reply.error) {
        setFailure(reply.error);
        return;
      }
      setPreview(reply);
      setName((current) => current || reply.catalog.name);
    };
    void load().catch((error: HubFailure) => {
      if (active) {
        setFailure(error);
      }
    });
    return () => {
      active = false;
    };
  }, [props.call, sourceId, slug, owner, version, retry]);
  const selectedVersion = version ?? detail?.version ?? versions[0];
  const publisher = detail?.publisherName ?? props.item.publisherName;
  const changed = props.installed !== undefined;
  const current = isInstalledVersion(props.installed, selectedVersion);
  return (
    <>
      <Drawer
        open
        title={
          <div className="skill-hub-heading">
            <h2>{detail?.name ?? props.item.name}</h2>
            <p className="skill-hub-hint">
              来源：{props.sourceName}
              {publisher ? ` · ${publisher}` : ''}
              <HubStatistics item={props.item} detail={detail} />
            </p>
            <div className="skill-hub-heading-meta">
              <label>
                版本
                <Select
                  aria-label="技能版本"
                  disabled={busy}
                  value={selectedVersion ?? null}
                  onChange={setVersion}
                  options={[
                    ...new Set([...(selectedVersion ? [selectedVersion] : []), ...versions]),
                  ].map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </label>
              {versionError ? (
                <p role="status">
                  历史版本暂时无法读取，仍可预览当前版本。
                  <Button onClick={() => setRetry((value) => value + 1)}>重试版本列表</Button>
                </p>
              ) : null}
            </div>
          </div>
        }
        size="min(600px, 100vw)"
        rootClassName="skill-hub-drawer"
        footer={
          <div className="skill-hub-footer">
            <HubReadNotice loading={preview === undefined} failed={failure !== undefined} />
            {busy ? (
              <p role="status" className="skill-hub-hint">
                正在处理，请稍候…
              </p>
            ) : null}
            <div className="skill-hub-row-actions">
              {props.installed ? (
                <span className="skill-resource-status">已安装 · {props.installed.version}</span>
              ) : null}

              <>
                {current ? null : (
                  <Button
                    type="primary"
                    loading={busy}
                    data-hub-install
                    disabled={!preview || !name.trim() || failure !== undefined}
                    onClick={() => {
                      if (!preview || failure) {
                        return;
                      }
                      setBusy(true);
                      setFailure(undefined);
                      void props
                        .call('skill.hub.install', {
                          previewId: preview.previewId,
                          scope: props.scope,
                          workspaceId: props.workspaceId,
                          name,
                          update: changed,
                        })
                        .then(props.onChanged)
                        .catch((error: HubFailure) => setFailure(error))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {changed ? `更新到 ${selectedVersion ?? '所选版本'}` : '安装'}
                  </Button>
                )}
                {props.installed ? (
                  <Button
                    className="skill-hub-uninstall"
                    disabled={busy || preview === undefined}
                    onClick={() => setRemoving(true)}
                  >
                    卸载
                  </Button>
                ) : null}
              </>
              <Button disabled={busy} onClick={props.onClose}>
                关闭
              </Button>
            </div>
          </div>
        }

        onClose={props.onClose}
        closable={{ placement: 'end', disabled: busy }}
        mask={{ closable: !busy }}
        keyboard={!busy}
      >
        <div className="skill-hub-detail">
          <p className="skill-hub-hint">请先检查说明与文件；安装不会执行包内程序。</p>
          {preview === undefined && failure === undefined ? (
            <Skeleton active={false} title paragraph={{ rows: 8 }} aria-label="正在读取技能包" />
          ) : null}
          {failure ? (
            <HubPreviewFailure
              failure={failure}
              item={props.item}
              detail={detail}
              showSummary={preview === undefined}
            />
          ) : null}
          {failure ? (
            <div className="skill-hub-row-actions">
              <Button
                data-hub-retry
                onClick={() => {
                  if (props.onRefreshCatalog) {
                    props.onRefreshCatalog();
                  } else {
                    setRetry((value) => value + 1);
                  }
                }}
              >
                刷新目录
              </Button>
              {failure.host ? (
                <Button
                  onClick={() => {
                    void props.client
                      .call('network.authorize', { host: failure.host })
                      .then((value) => {
                        if ((value as { authorized?: boolean }).authorized) {
                          setRetry((n) => n + 1);
                        }
                      })
                      .catch((error: Error) =>
                        setFailure({
                          code: 'NETWORK_AUTHORIZATION_FAILED',
                          message: error.message,
                        }),
                      );
                  }}
                >
                  授权访问 {failure.host}
                </Button>
              ) : null}
            </div>
          ) : null}

          {preview ? (
            <>
              <article className="skill-hub-preview">
                <p>{preview.catalog.description ?? detail?.summary ?? props.item.summary}</p>
                <SkillMarkdownBody
                  text={markdownWithoutHeader(preview.body)}
                  imagePolicy="text-only"
                  files={preview.files.map((one) => one.path)}
                />
              </article>
              <h3>文件清单</h3>
              <ul className="skill-hub-files">
                {preview.files.map((file) => (
                  <li key={file.path}>
                    <span>{file.path}</span>
                    <span>{file.bytes.toLocaleString()} 字节</span>
                  </li>
                ))}
              </ul>
              <label>
                安装名称
                <Input
                  value={name}
                  disabled={busy || changed}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={64}
                />
              </label>
              <p className="skill-hub-hint">
                安装到：{props.scope === 'workspace' ? '当前工作区' : '当前用户'}
              </p>
            </>
          ) : null}
        </div>
      </Drawer>
      <Modal
        open={removing}
        title="卸载本地技能？"
        okText="卸载"
        cancelText="取消"
        confirmLoading={busy}
        closable={!busy}
        mask={{ closable: !busy }}
        onCancel={() => setRemoving(false)}
        onOk={async () => {
          if (!props.installed) {
            return;
          }
          setBusy(true);
          try {
            await props.call('skill.hub.uninstall', {
              scope: props.scope,
              workspaceId: props.workspaceId,
              name: props.installed.name,
            });
            setRemoving(false);
            props.onChanged();
          } catch (error) {
            setRemoving(false);
            setFailure(error as HubFailure);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>将删除所选范围的本地副本，来源配置会保留。</p>
      </Modal>
    </>
  );
}

function markdownWithoutHeader(text: string): string {
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') {
    return text;
  }
  const end = lines.findIndex((line, index) => index > 0 && ['---', '...'].includes(line.trim()));
  return end < 0 ? text : lines.slice(end + 1).join('\n');
}

function HubStatistics({ item, detail }: { item: HubSkill; detail: HubSkill | undefined }) {
  const downloads = detail?.downloads ?? item.downloads;
  const installs = detail?.installs ?? item.installs;
  return (
    <span className="skill-hub-stats">
      {downloads === undefined ? null : <span>下载 {downloads.toLocaleString()}</span>}
      {!installs ? null : <span>安装 {installs.toLocaleString()}</span>}
    </span>
  );
}

function HubPreviewFailure(props: {
  failure: HubFailure;
  item: HubSkill;
  detail: HubSkill | undefined;
  showSummary: boolean;
}) {
  return (
    <>
      {props.showSummary ? (
        <p>{props.detail?.summary || props.item.summary || '该来源尚未提供技能简介。'}</p>
      ) : null}
      <Alert
        type="error"
        role="alert"
        description={props.failure.message || '技能预览未完成，请刷新目录后重试。'}
      />
    </>
  );
}

function HubReadNotice(props: { loading: boolean; failed: boolean }) {
  if (!props.loading && !props.failed) {
    return null;
  }
  return (
    <p className="skill-hub-hint">{props.failed ? '请先查看上方提示' : '正在读取技能内容…'}</p>
  );
}

function isInstalledVersion(
  installed: HubInstallReceipt | undefined,
  selected: string | undefined,
): boolean {
  return installed !== undefined && (selected === undefined || installed.version === selected);
}
