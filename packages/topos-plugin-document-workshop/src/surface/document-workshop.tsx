import { MarkdownBody } from '@topos/ui/shared/ui/MarkdownBody.js';
import { useRef, useState } from 'react';
import { Button, Input, Segmented, Select } from 'antd';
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
  name: string;
  format: 'markdown' | 'html';
  body: string;
}
interface Document {
  id: string;
  revision: number;
  value: Draft;
}
export function DocumentWorkshop({ client, workspaceId }: Scope) {
  const fresh = (): Document => ({
    id: crypto.randomUUID(),
    revision: 0,
    value: { workspaceId, name: '', format: 'markdown', body: '' },
  });
  const [document, setDocument] = useState<Document>(fresh);
  const [instruction, setInstruction] = useState('');
  const [tab, setTab] = useState('source');
  const [published, setPublished] = useState(false);
  const list = useResource(
    async () =>
      (
        (await client.callControl('document-draft.list', { workspaceId })) as {
          id: string;
          document: Document;
        }[]
      ).map((one) => ({ ...one.document, id: one.id })),
    [client, workspaceId],
  );
  const operation = useOperation();
  const publication = useRef(crypto.randomUUID());
  const patch = (value: Partial<Draft>) => {
    setDocument({ ...document, value: { ...document.value, ...value } });
    setPublished(false);
    publication.current = crypto.randomUUID();
  };
  const save = async () => {
    const result = (await client.callControl('document-draft.save', {
      ...document.value,
      id: document.id,
      expectedRevision: document.revision,
    })) as Document;
    const saved = { ...result, id: document.id };
    setDocument(saved);
    list.reload();
    return saved;
  };
  return (
    <>
      <header className={styles.header}>
        <h2>文档制作</h2>
        <div className={styles.actions}>
          <Button
            disabled={operation.pending}
            onClick={() => {
              setDocument(fresh());
              setPublished(false);
              publication.current = crypto.randomUUID();
            }}
          >
            新建文档
          </Button>
          <Button
            disabled={!document.value.name || operation.pending}
            onClick={() => void operation.run(save)}
          >
            保存草稿
          </Button>
          <Button
            disabled={!document.value.name || operation.pending || published}
            onClick={() =>
              void operation.run(async () => {
                const saved = await save();
                await client.callControl('document-draft.publish', {
                  workspaceId,
                  id: saved.id,
                  expectedRevision: saved.revision,
                  requestId: publication.current,
                });
                setDocument({
                  ...((await client.callControl('document-draft.read', {
                    workspaceId,
                    id: saved.id,
                  })) as Document),
                  id: saved.id,
                });
                setPublished(true);
              })
            }
          >
            保存副本
          </Button>
        </div>
      </header>
      <Feedback
        error={list.error || operation.error}
        loading={list.loading || operation.pending}
        retry={list.reload}
      />
      {published ? <p role="status">独立副本已保存到工作区。</p> : null}
      <Select
        aria-label="选择文档草稿"
        value={list.value?.some((one) => one.id === document.id) ? document.id : null}
        placeholder="打开已保存文档"
        disabled={operation.pending}
        options={(list.value ?? []).map((one) => ({ value: one.id, label: one.value.name }))}
        onChange={(id: string) =>
          void operation.run(async () => {
            setDocument({
              ...((await client.callControl('document-draft.read', {
                workspaceId,
                id,
              })) as Document),
              id,
            });
            setPublished(false);
            publication.current = crypto.randomUUID();
          })
        }
      />
      <SettingsGroup title="文档">
        <SettingsRow title="文件名称" description="Markdown 使用 .md，HTML 使用 .html。">
          <Input
            aria-label="文档文件名称"
            value={document.value.name}
            disabled={operation.pending}
            onChange={(event) => patch({ name: event.target.value })}
          />
        </SettingsRow>
        <SettingsRow title="格式">
          <Segmented
            aria-label="文档格式"
            value={document.value.format}
            disabled={operation.pending}
            options={[
              { value: 'markdown', label: 'Markdown' },
              { value: 'html', label: 'HTML' },
            ]}
            onChange={(format: 'markdown' | 'html') => patch({ format })}
          />
        </SettingsRow>
      </SettingsGroup>
      <Segmented
        aria-label="文档视图"
        value={tab}
        options={[
          { value: 'source', label: '源文件' },
          { value: 'read', label: '阅读' },
          { value: 'pdf', label: 'PDF 预览' },
        ]}
        onChange={setTab}
      />
      {tab === 'source' ? (
        <Input.TextArea
          aria-label="文档正文"
          rows={14}
          value={document.value.body}
          disabled={operation.pending}
          onChange={(event) => patch({ body: event.target.value })}
        />
      ) : null}
      {tab === 'read' && document.value.format === 'markdown' ? (
        <MarkdownBody live={false} text={document.value.body || '暂无正文。'} />
      ) : null}
      {tab === 'read' && document.value.format === 'html' ? (
        <iframe
          title="文档阅读"
          sandbox=""
          srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;">${document.value.body}`}
        />
      ) : null}
      {tab === 'pdf' ? (
        <p role="status">PDF 预览不可用。当前渲染能力尚不支持此源格式，可先保存源文件副本。</p>
      ) : null}
      <Input.TextArea
        aria-label="文档生成要求"
        rows={2}
        placeholder="填写基于当前正文的生成要求"
        value={instruction}
        disabled={operation.pending}
        onChange={(event) => setInstruction(event.target.value)}
      />
      <Button
        disabled={
          !document.value.name ||
          !document.value.body.trim() ||
          !instruction.trim() ||
          operation.pending
        }
        onClick={() =>
          void operation.run(async () => {
            const saved = await save();
            setDocument({
              ...((await client.callControl('document-draft.generate', {
                workspaceId,
                id: saved.id,
                instruction,
              })) as Document),
              id: saved.id,
            });
            publication.current = crypto.randomUUID();
            setPublished(false);
          })
        }
      >
        根据正文生成
      </Button>
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('document-workshop', DocumentWorkshop, element, client);
