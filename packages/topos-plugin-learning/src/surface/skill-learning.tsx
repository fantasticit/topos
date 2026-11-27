import { DiffView } from '@topos/ui/shared/file-preview/ui/DiffView.js';
import { useRef, useState } from 'react';
import { Button, Input, Select, Checkbox } from 'antd';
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
interface Proposal {
  state: string;
  name?: string;
  source: string;
  files?: { path: string; body: string }[];
}
interface Document {
  id: string;
  revision: number;
  createdAt: number;
  value: Proposal;
}
interface Review {
  changes: { path: string; before: string | null; after: string }[];
  removed: string[];
}
const labels: Record<string, string> = {
  generating: '生成中',
  'awaiting-review': '待审阅',
  applied: '已应用',
  cancelled: '已取消',
  failed: '生成失败',
  conflict: '内容冲突，请重新审阅',
  interrupted: '已中断，请重新生成',
};
export function SkillLearning({ client, workspaceId }: Scope) {
  const list = useResource(
    async () =>
      (
        (await client.callControl('learning.list', { workspaceId })) as {
          id: string;
          document: Document;
        }[]
      ).map((one) => ({ ...one.document, id: one.id })),
    [client, workspaceId],
  );
  const [source, setSource] = useState('');
  const [document, setDocument] = useState<Document>();
  const [review, setReview] = useState<Review>();
  const [confirmed, setConfirmed] = useState(false);
  const request = useRef(crypto.randomUUID());
  const application = useRef(crypto.randomUUID());
  const operation = useOperation();
  const read = async (id: string) => {
    const result = (await client.callControl('learning.read', { workspaceId, id })) as Document;
    setDocument(result);
    list.reload();
  };
  return (
    <>
      <header className={styles.header}>
        <h2>整理为技能</h2>
        <Button
          disabled={operation.pending}
          onClick={() => {
            setDocument(undefined);
            setReview(undefined);
            setConfirmed(false);
            request.current = crypto.randomUUID();
          }}
        >
          新建提案
        </Button>
      </header>
      <p className={styles.note}>
        仅根据您明确粘贴的资料生成提案。完整审阅文件变更后，才能应用到技能目录。
      </p>
      <Feedback error={list.error || operation.error} loading={list.loading} retry={list.reload} />
      <Select
        aria-label="选择技能提案"
        value={list.value?.some((one) => one.id === document?.id) ? document!.id : null}
        placeholder="打开已保存的提案"
        disabled={operation.pending}
        options={(list.value ?? []).map((one) => ({
          value: one.id,
          label: `${one.value.name || '未命名提案'} · ${new Date(one.createdAt).toLocaleString()}`,
        }))}
        onChange={(id: string) =>
          void operation.run(async () => {
            await read(id);
            setReview(undefined);
            setConfirmed(false);
            application.current = crypto.randomUUID();
          })
        }
      />
      {!document ? (
        <>
          <Input.TextArea
            aria-label="技能来源资料"
            rows={10}
            value={source}
            disabled={operation.pending}
            onChange={(event) => setSource(event.target.value)}
          />
          <Button
            disabled={!source.trim() || operation.pending}
            onClick={() =>
              void operation.run(async () => {
                const result = object(
                  await client.callControl('learning.start', {
                    workspaceId,
                    sourceText: source,
                    requestId: request.current,
                  }),
                );
                await read(String(result.id));
              })
            }
          >
            生成技能提案
          </Button>
        </>
      ) : (
        <>
          <p role="status">{labels[document.value.state] ?? '状态不可用'}</p>
          <div className={styles.actions}>
            <Button
              disabled={operation.pending}
              onClick={() => void operation.run(() => read(document.id))}
            >
              刷新提案
            </Button>
            <Button
              disabled={
                operation.pending ||
                !['generating', 'awaiting-review', 'conflict', 'failed', 'interrupted'].includes(
                  document.value.state,
                )
              }
              onClick={() =>
                void operation.run(async () => {
                  await client.callControl('learning.discard', { workspaceId, id: document.id });
                  setReview(undefined);
                  setConfirmed(false);
                  await read(document.id);
                })
              }
            >
              取消并丢弃提案
            </Button>
            <Button
              disabled={
                operation.pending || !['awaiting-review', 'conflict'].includes(document.value.state)
              }
              onClick={() =>
                void operation.run(async () => {
                  setReview(
                    (await client.callControl('learning.preview', {
                      workspaceId,
                      id: document.id,
                    })) as Review,
                  );
                  setConfirmed(false);
                })
              }
            >
              审阅完整差异
            </Button>
          </div>
          {review ? (
            <>
              {review.changes.map((change) => (
                <section key={change.path}>
                  <h3>{change.path}</h3>
                  <DiffView before={change.before ?? ''} after={change.after} textual />
                </section>
              ))}
              {review.removed.length ? <p>将删除的文件：{review.removed.join('、')}</p> : null}
              <Checkbox
                checked={confirmed}
                disabled={operation.pending}
                onChange={(event) => setConfirmed(event.target.checked)}
              >
                已审阅全部文件变更
              </Checkbox>
              <Button
                disabled={!confirmed || operation.pending}
                onClick={() =>
                  void operation.run(async () => {
                    try {
                      await client.callControl('learning.apply', {
                        workspaceId,
                        id: document.id,
                        requestId: application.current,
                      });
                      await read(document.id);
                      setReview(undefined);
                    } catch (error) {
                      setConfirmed(false);
                      setReview(undefined);
                      await read(document.id);
                      throw error;
                    }
                  })
                }
              >
                应用提案
              </Button>
            </>
          ) : null}
        </>
      )}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('skill-learning', SkillLearning, element, client);
