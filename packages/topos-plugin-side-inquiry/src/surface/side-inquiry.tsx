import { useState } from 'react';
import { Button, Input, Select } from 'antd';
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
export function SideInquiry({ client, workspaceId, sessionId }: Scope) {
  const list = useResource(
    async () =>
      (await client.callControl('inquiry.list', { workspaceId, parentSessionId: sessionId })) as {
        id: string;
        document: { value: { question: string } };
      }[],
    [client, workspaceId, sessionId],
  );
  const [source, setSource] = useState('');
  const [question, setQuestion] = useState('');
  const [id, setId] = useState<string>();
  const [state, setState] = useState('idle');
  const [answer, setAnswer] = useState('');
  const [settled, setSettled] = useState(false);
  const [requestId, setRequest] = useState(() => crypto.randomUUID());
  const operation = useOperation();
  const read = async (target = id) => {
    const data = object(await client.callControl('inquiry.read', { workspaceId, id: target }));
    const outcome = data.outcome ? object(data.outcome) : undefined;
    const value = object(data.value);
    setSource(String(value.sourceText ?? ''));
    setQuestion(String(value.question ?? ''));
    setState(String(value.state));
    setSettled(
      value.state !== 'cancelled' && outcome?.settled === true && outcome.status === 'succeeded',
    );
    setAnswer(typeof outcome?.text === 'string' ? outcome.text : '');
  };
  return (
    <>
      <header className={styles.header}>
        <h2>侧边追问</h2>
        <Button
          disabled={operation.pending}
          onClick={() => {
            setId(undefined);
            setState('idle');
            setSettled(false);
            setAnswer('');
            setRequest(crypto.randomUUID());
          }}
        >
          新建追问
        </Button>
      </header>
      <p className={styles.note}>
        明确粘贴来源，追问使用独立上下文。引用回原任务时只填入草稿，不自动发送。
      </p>
      <Feedback error={operation.error || list.error} loading={list.loading} retry={list.reload} />
      <Select
        aria-label="选择追问"
        value={list.value?.some((one) => one.id === id) ? id! : null}
        placeholder="打开原任务的已保存追问"
        options={(list.value ?? []).map((one) => ({
          value: one.id,
          label: one.document.value.question,
        }))}
        onChange={(next: string) =>
          void operation.run(async () => {
            setId(next);
            await read(next);
          })
        }
      />
      <Input.TextArea
        aria-label="追问来源"
        placeholder="粘贴明确选定的来源内容"
        rows={4}
        value={source}
        disabled={id !== undefined}
        onChange={(event) => setSource(event.target.value)}
      />
      <Input.TextArea
        aria-label="追问问题"
        placeholder="填写问题"
        rows={2}
        value={question}
        disabled={id !== undefined}
        onChange={(event) => setQuestion(event.target.value)}
      />
      <div className={styles.actions}>
        <Button
          disabled={!source.trim() || !question.trim() || id !== undefined || operation.pending}
          onClick={() =>
            void operation.run(async () => {
              const data = object(
                await client.callControl('inquiry.create', {
                  workspaceId,
                  parentSessionId: sessionId,
                  sourceText: source,
                  question,
                  requestId,
                }),
              );
              setId(String(data.id));
              setState(String(data.state));
              list.reload();
            })
          }
        >
          开始追问
        </Button>
        <Button disabled={!id || operation.pending} onClick={() => void operation.run(read)}>
          刷新结果
        </Button>
        <Button
          disabled={!id || settled || state === 'cancelled' || operation.pending}
          onClick={() =>
            void operation.run(async () => {
              await client.callControl('inquiry.cancel', { workspaceId, id });
              setState('cancelled');
            })
          }
        >
          取消追问
        </Button>
        <Button
          disabled={!settled || operation.pending}
          onClick={() =>
            void operation.run(async () => {
              const result = object(
                await client.callControl('inquiry.return-reference', { workspaceId, id }),
              );
              if (
                result.targetSessionId !== sessionId ||
                typeof result.text !== 'string' ||
                result.draftOnly !== true
              ) {
                throw new Error('来源已变化');
              }
              await client.call('composer.insertText', { text: result.text });
            })
          }
        >
          引用回原任务
        </Button>
      </div>
      <p role="status">
        {settled
          ? '已完成'
          : ({
              idle: '尚无追问。填写来源与问题后开始。',
              creating: '创建中',
              submitted: '已提交，可刷新结果。',
              cancelled: '已取消',
              failed: '失败，请新建追问后重试。',
            }[state] ?? '结果尚不可用')}
      </p>
      {answer ? <pre className={styles.output}>{answer}</pre> : null}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('side-inquiry', SideInquiry, element, client);
