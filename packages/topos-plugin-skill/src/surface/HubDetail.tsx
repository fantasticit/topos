import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Input, Modal, Select, Spin } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { HubFailure, HubSkill } from '../hub-types.js';
import type { HubInstallReceipt } from '../hub-install.js';
import type { LibraryCall } from './library-client.js';
import { SkillMarkdownBody } from './skill-markdown-body.js';

interface PreviewReply {
  error?: HubFailure;
  previewId: string;
  body: string;
  catalog: { name: string };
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
  readonly onChanged: () => void;
}) {
  const [version, setVersion] = useState(props.item.version);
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
    void props
      .call<{ versions: readonly string[] }>('skill.hub.versions', { sourceId, slug, owner })
      .then((reply) => {
        if (active) {
          setVersions(reply.versions);
          setVersion((value) => value ?? reply.versions[0]);
        }
      })
      .catch(() => {
        if (active) {
          setVersionError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [props.call, sourceId, slug, owner]);
  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setFailure(undefined);
    void props
      .call<PreviewReply>('skill.hub.preview', {
        sourceId,
        slug,
        owner,
        ...(version === undefined ? {} : { version }),
      })
      .then((reply) => {
        if (active) {
          if (reply.error) {
            setFailure(reply.error);
            return;
          }
          setPreview(reply);
          setName((current) => current || reply.catalog.name);
        }
      })
      .catch((error: HubFailure) => {
        if (active) {
          setFailure(error);
        }
      });
    return () => {
      active = false;
    };
  }, [props.call, sourceId, slug, owner, version, retry]);
  const changed = props.installed !== undefined;
  const current = changed && props.installed.version === version;
  return (
    <>
      <Drawer
        open
        title={props.item.name}
        size={760}
        onClose={props.onClose}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
      >
        <div className="skill-hub-detail">
          <p className="skill-hub-hint">
            来源：{props.sourceName} · {props.item.slug}
          </p>
          <p>
            请先阅读技能说明及附带文件，再确认安装。技能可能包含指令与脚本，安装过程不会执行包内程序。
          </p>
          <label>
            版本
            <Select
              aria-label="技能版本"
              disabled={busy}
              value={version ?? null}
              onChange={setVersion}
              options={[...new Set([...(version ? [version] : []), ...versions])].map((value) => ({
                value,
                label: value,
              }))}
            />
          </label>
          {versionError ? <p role="status">历史版本暂时无法读取，仍可预览当前版本。</p> : null}
          {failure ? (
            <Alert
              type="error"
              role="alert"
              description={
                <>
                  <p>{failure.message || '技能预览未完成，请重试。'}</p>
                  <Button onClick={() => setRetry((value) => value + 1)}>重试预览</Button>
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
                </>
              }
            />
          ) : null}
          {preview === undefined && failure === undefined ? (
            <Spin aria-label="正在读取技能包" />
          ) : null}
          {preview ? (
            <>
              <article className="skill-hub-preview">
                <SkillMarkdownBody
                  text={preview.body}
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
              <div className="skill-hub-row-actions">
                <Button
                  type="primary"
                  loading={busy}
                  disabled={current || !name.trim()}
                  onClick={() => {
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
                  {installLabel(current, changed)}
                </Button>
                {props.installed ? (
                  <Button danger disabled={busy} onClick={() => setRemoving(true)}>
                    卸载
                  </Button>
                ) : null}
              </div>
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

function installLabel(current: boolean, changed: boolean): string {
  if (current) {
    return '已安装此版本';
  }
  return changed ? '确认更新' : '确认安装';
}
