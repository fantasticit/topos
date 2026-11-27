import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import styles from './workbench.module.css';
interface Draft {
  workspaceId: string;
  to: string;
  subject: string;
  body: string;
}
interface Document {
  id: string;
  revision: number;
  value: Draft;
}
export function MailDraft({ client, workspaceId }: Scope) {
  const list = useResource(
    async () =>
      (
        (await client.callControl('mail-draft.list', { workspaceId })) as {
          id: string;
          document: Document;
        }[]
      ).map((one) => ({ ...one.document, id: one.id })),
    [client, workspaceId],
  );
  const [document, setDocument] = useState<Document>(() => ({
    id: crypto.randomUUID(),
    revision: 0,
    value: { workspaceId, to: '', subject: '', body: '' },
  }));
  const [saved, setSaved] = useState(false);
  const operation = useOperation();
  const patch = (value: Partial<Draft>) => {
    setDocument({ ...document, value: { ...document.value, ...value } });
    setSaved(false);
  };
  return (
    <>
      <header className={styles.header}>
        <h2>邮件草稿</h2>
        <Button
          disabled={operation.pending}
          onClick={() => {
            setDocument({
              id: crypto.randomUUID(),
              revision: 0,
              value: { workspaceId, to: '', subject: '', body: '' },
            });
            setSaved(false);
          }}
        >
          新建草稿
        </Button>
      </header>
      <p role="status" className={styles.note}>
        未连接。草稿仅保存在本机，当前不能发送邮件。
      </p>
      <Feedback error={list.error || operation.error} loading={list.loading} retry={list.reload} />
      <Select
        aria-label="选择邮件草稿"
        value={list.value?.some((one) => one.id === document.id) ? document.id : null}
        placeholder="打开已保存草稿"
        disabled={operation.pending}
        options={(list.value ?? []).map((one) => ({
          value: one.id,
          label: one.value.subject || '未命名草稿',
        }))}
        onChange={(id: string) =>
          void operation.run(async () => {
            const result = (await client.callControl('mail-draft.read', {
              workspaceId,
              id,
            })) as Document | null;
            if (!result) {
              throw new Error('草稿不可用');
            }
            setDocument({ ...result, id });
            setSaved(false);
          })
        }
      />
      <SettingsGroup title="草稿内容">
        <SettingsRow title="收件人">
          <Input
            aria-label="收件人"
            value={document.value.to}
            disabled={operation.pending}
            onChange={(event) => patch({ to: event.target.value })}
          />
        </SettingsRow>
        <SettingsRow title="主题">
          <Input
            aria-label="邮件主题"
            value={document.value.subject}
            disabled={operation.pending}
            onChange={(event) => patch({ subject: event.target.value })}
          />
        </SettingsRow>
        <Input.TextArea
          aria-label="邮件正文"
          rows={12}
          value={document.value.body}
          disabled={operation.pending}
          onChange={(event) => patch({ body: event.target.value })}
        />
      </SettingsGroup>
      <Button
        disabled={operation.pending}
        loading={operation.pending}
        onClick={() =>
          void operation.run(async () => {
            const result = (await client.callControl('mail-draft.save', {
              ...document.value,
              id: document.id,
              expectedRevision: document.revision,
            })) as Document;
            setDocument({ ...result, id: document.id });
            setSaved(true);
            list.reload();
          })
        }
      >
        保存本机草稿
      </Button>
      {saved ? <p role="status">草稿已保存。</p> : null}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('mail-draft', MailDraft, element, client);
