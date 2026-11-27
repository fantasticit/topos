import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { SettingsGroup, SettingsRow, DangerConfirmation } from '@topos/ui/v6.js';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  object,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import styles from './workbench.module.css';
interface Record {
  id: string;
  createdAt: number;
  value: { baseOid?: string; oid?: string; state?: string; excluded?: string[] };
}
interface Preview {
  id: string;
  revision: string;
  diff: string;
  excluded: string[];
}
const states: { [key: string]: string } = {
  creating: '创建中',
  attached: '可用',
  removed: '已回收',
  failed: '失败',
  'waiting-for-release': '仍有任务引用，已保留',
};
export function WorkspaceDevelopment({ client, workspaceId, workspaceName }: Scope) {
  const list = useResource(
    async () =>
      (
        (await client.callControl('development.records', { workspaceId })) as {
          id: string;
          document: Record;
        }[]
      ).map((one) => ({ ...one.document, id: one.id })),
    [client, workspaceId],
  );
  const sessions = useResource(
    async () =>
      (object(await client.call('conversation.list')).conversations ?? []) as {
        workspaceId: string;
        sessionId: string;
        title?: string;
      }[],
    [client, workspaceId],
  );
  const [target, setTarget] = useState<string>();
  const [attached, setAttached] = useState<{
    id: string;
    leases: { id: string; sessionId: string }[];
  }>();
  const [baseRef, setBase] = useState('HEAD');
  const [preview, setPreview] = useState<Preview>();
  const [confirm, setConfirm] = useState(false);
  const [release, setRelease] = useState<string>();
  const [notice, setNotice] = useState('');
  const operation = useOperation();
  return (
    <>
      <header className={styles.header}>
        <h2>{workspaceName}</h2>
        <Button onClick={list.reload}>刷新资料</Button>
      </header>
      <Feedback
        error={list.error || sessions.error || operation.error}
        loading={list.loading}
        retry={list.reload}
      />
      <SettingsGroup
        title="隔离开发目录"
        description="从当前仓库创建独立目录；有任务引用或未提交改动时保留目录。"
      >
        <SettingsRow title="基准分支或提交">
          <Input
            aria-label="隔离目录基准"
            value={baseRef}
            disabled={operation.pending}
            onChange={(event) => setBase(event.target.value)}
          />
        </SettingsRow>
        <Button
          disabled={!baseRef.trim() || operation.pending}
          onClick={() =>
            void operation.run(async () => {
              await client.callControl('checkout.create', { workspaceId, baseRef });
              list.reload();
            })
          }
        >
          创建隔离目录
        </Button>
        {(list.value ?? [])
          .filter((one) => one.value.baseOid)
          .map((one) => (
            <SettingsRow
              key={one.id}
              title={`隔离目录 · ${new Date(one.createdAt).toLocaleString()}`}
              description={states[one.value.state ?? ''] ?? '状态不可用'}
            >
              <Button
                disabled={operation.pending}
                onClick={() =>
                  void operation.run(async () => {
                    setAttached(
                      (await client.callControl('checkout.inspect', {
                        workspaceId,
                        id: one.id,
                      })) as typeof attached,
                    );
                  })
                }
              >
                管理任务引用
              </Button>
              <Button
                disabled={operation.pending || one.value.state === 'removed'}
                onClick={() => setRelease(one.id)}
              >
                回收目录
              </Button>
            </SettingsRow>
          ))}
      </SettingsGroup>
      {attached ? (
        <SettingsGroup title="任务引用">
          <Select
            aria-label="引用隔离目录的任务"
            value={target ?? null}
            options={(sessions.value ?? [])
              .filter((one) => one.workspaceId === workspaceId)
              .map((one) => ({ value: one.sessionId, label: one.title || '未命名任务' }))}
            onChange={(value: string) => setTarget(value)}
          />
          <Button
            disabled={!target || operation.pending}
            onClick={() =>
              void operation.run(async () => {
                await client.callControl('checkout.acquire', {
                  workspaceId,
                  id: attached.id,
                  sessionId: target,
                });
                setAttached(
                  (await client.callControl('checkout.inspect', {
                    workspaceId,
                    id: attached.id,
                  })) as typeof attached,
                );
              })
            }
          >
            建立任务引用
          </Button>
          {attached.leases.map((lease) => (
            <SettingsRow
              key={lease.id}
              title={
                sessions.value?.find((one) => one.sessionId === lease.sessionId)?.title ||
                '任务不可访问'
              }
            >
              <Button
                disabled={operation.pending}
                onClick={() =>
                  void operation.run(async () => {
                    await client.callControl('checkout.release-lease', {
                      workspaceId,
                      id: attached.id,
                      leaseId: lease.id,
                    });
                    setAttached(
                      (await client.callControl('checkout.inspect', {
                        workspaceId,
                        id: attached.id,
                      })) as typeof attached,
                    );
                  })
                }
              >
                释放引用
              </Button>
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup title="文件安全点" description="仅保护 Git 已跟踪文件，恢复不修改暂存区。">
        <Button
          disabled={operation.pending}
          onClick={() =>
            void operation.run(async () => {
              await client.callControl('savepoint.create', { workspaceId });
              list.reload();
            })
          }
        >
          创建安全点
        </Button>
        {(list.value ?? [])
          .filter((one) => one.value.oid)
          .map((one) => (
            <SettingsRow
              key={one.id}
              title={`安全点 · ${new Date(one.createdAt).toLocaleString()}`}
              description={
                one.value.excluded?.length
                  ? `不包含 ${one.value.excluded.length} 个未跟踪文件`
                  : '仅包含已跟踪文件'
              }
            >
              <Button
                disabled={operation.pending}
                onClick={() =>
                  void operation.run(async () => {
                    setPreview(
                      (await client.callControl('savepoint.preview', {
                        workspaceId,
                        id: one.id,
                      })) as Preview,
                    );
                  })
                }
              >
                预览恢复
              </Button>
            </SettingsRow>
          ))}
      </SettingsGroup>
      {!list.loading && list.value?.length === 0 ? (
        <p role="status">尚无隔离目录或安全点。</p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {preview ? (
        <section className={styles.pane}>
          <h3>恢复预览</h3>
          <pre className={styles.output}>{preview.diff || '没有可恢复的文本差异。'}</pre>
          <p>未跟踪文件不在恢复范围内：{preview.excluded.join('、') || '无'}</p>
          <Button onClick={() => setConfirm(true)}>确认恢复工作文件</Button>
          <Button onClick={() => setPreview(undefined)}>关闭预览</Button>
        </section>
      ) : null}
      {confirm && preview ? (
        <DangerConfirmation
          open
          title="恢复工作文件"
          confirmLabel="恢复"
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await client.callControl('savepoint.restore', {
              workspaceId,
              id: preview.id,
              expectedRevision: preview.revision,
              confirmed: true,
            });
            setConfirm(false);
            setPreview(undefined);
            setNotice('工作文件已恢复，暂存区保持原样。');
            list.reload();
          }}
        >
          <p>当前已跟踪工作文件将被安全点内容替换。请确认预览，未跟踪文件不受影响。</p>
        </DangerConfirmation>
      ) : null}
      {release ? (
        <DangerConfirmation
          open
          title="回收隔离目录"
          confirmLabel="回收"
          onClose={() => setRelease(undefined)}
          onConfirm={async () => {
            const result = object(
              await client.callControl('checkout.release', { workspaceId, id: release }),
            );
            setNotice(states[String(result.state)] ?? '请刷新查看目录状态。');
            setRelease(undefined);
            list.reload();
          }}
        >
          <p>仅回收没有任务引用且没有未提交改动的目录。</p>
        </DangerConfirmation>
      ) : null}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('workspace-development', WorkspaceDevelopment, element, client, false);
