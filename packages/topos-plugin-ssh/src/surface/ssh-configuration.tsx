import { useState } from 'react';
import { Button, Input, InputNumber } from 'antd';
import { EditorDialog, SettingsRow } from '@topos/ui/v6.js';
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
interface Host {
  label: string;
  hostname: string;
  username: string;
  port: number;
  publicKey?: string;
}
interface Document {
  id: string;
  revision: number;
  value: Host;
}
const blank = (): Host => ({ label: '', hostname: '', username: '', port: 22 });
export function SshConfiguration({ client }: Scope) {
  const data = useResource(
    async () =>
      (
        (await client.callControl('ssh-config.list')) as {
          hosts: { id: string; document: Document }[];
        }
      ).hosts.map((one) => ({ ...one.document, id: one.id })),
    [client],
  );
  const [selected, setSelected] = useState<Document>();
  const [draft, setDraft] = useState<Host>();
  const [fingerprint, setFingerprint] = useState('');
  const operation = useOperation();
  const edit = (one?: Document) => {
    setSelected(one);
    setDraft(one ? { ...one.value } : blank());
    setFingerprint('');
  };
  return (
    <>
      <header className={styles.header}>
        <h2>本机主机</h2>
        <Button onClick={() => edit()}>添加主机</Button>
      </header>
      <p role="status" className={styles.note}>
        未连接。仅管理本机配置和公钥检查，不读取私钥、不探测或连接远程主机。
      </p>
      <Feedback error={data.error || operation.error} loading={data.loading} retry={data.reload} />
      <section aria-label="主机记录">
        {!data.loading && data.value?.length === 0 ? (
          <p role="status">暂无主机配置。添加主机后可保留本机连接参数。</p>
        ) : null}
        {(data.value ?? []).map((one) => (
          <SettingsRow
            key={one.id}
            title={one.value.label}
            description={`${one.value.hostname}:${one.value.port}`}
          >
            <Button aria-label="编辑主机" onClick={() => edit(one)}>
              编辑
            </Button>
            <Button
              danger
              disabled={operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('ssh-config.remove', {
                    id: one.id,
                    expectedRevision: one.revision,
                  });
                  data.reload();
                })
              }
            >
              删除
            </Button>
          </SettingsRow>
        ))}
      </section>
      {draft ? (
        <EditorDialog
          open
          title={selected ? '编辑主机' : '添加主机'}
          submitLabel="保存本机配置"
          onClose={() => setDraft(undefined)}
          onSubmit={async () => {
            await client.callControl('ssh-config.save', {
              ...draft,
              id: selected?.id ?? crypto.randomUUID(),
              expectedRevision: selected?.revision ?? 0,
              ...(draft.publicKey?.trim()
                ? { publicKey: draft.publicKey.trim() }
                : { publicKey: undefined }),
            });
            setDraft(undefined);
            data.reload();
          }}
        >
          <div className={styles.pane}>
            <Input
              aria-label="主机名称"
              placeholder="主机名称"
              autoFocus
              value={draft.label}
              onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            />
            <Input
              aria-label="主机地址"
              placeholder="主机地址"
              value={draft.hostname}
              onChange={(event) => setDraft({ ...draft, hostname: event.target.value })}
            />
            <Input
              aria-label="用户名"
              placeholder="用户名"
              value={draft.username}
              onChange={(event) => setDraft({ ...draft, username: event.target.value })}
            />
            <InputNumber
              aria-label="端口"
              min={1}
              max={65535}
              value={draft.port}
              onChange={(port) => setDraft({ ...draft, port: port ?? 0 })}
            />
            <Input.TextArea
              aria-label="公钥"
              rows={3}
              value={draft.publicKey ?? ''}
              onChange={(event) => {
                setDraft({ ...draft, publicKey: event.target.value });
                setFingerprint('');
              }}
            />
            <Button
              disabled={!draft.publicKey?.trim() || operation.pending}
              onClick={() =>
                void operation.run(async () => {
                  const value = object(
                    await client.callControl('public-key.inspect', { publicKey: draft.publicKey }),
                  );
                  setFingerprint(String(value.fingerprint ?? ''));
                })
              }
            >
              检查公钥
            </Button>
            {fingerprint ? <p>公钥指纹：{fingerprint}</p> : null}
          </div>
        </EditorDialog>
      ) : null}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('ssh-configuration', SshConfiguration, element, client, false);
