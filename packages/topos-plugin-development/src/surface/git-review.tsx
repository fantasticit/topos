import { useEffect, useState } from 'react';
import { Button, Input, Segmented, Checkbox } from 'antd';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import styles from './workbench.module.css';
export interface Repository {
  revision: string;
  status: string;
  working: string;
  staged: string;
  head: string;
  untracked: string[];
}
/** porcelain -z 的重命名会多占一个路径字段，必须保持文件选择与仓库快照一致。 */
export function changedFiles(status: string) {
  const fields = status.split('\0');
  const result: { path: string; index: string; working: string }[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    if (field.length < 4) {
      continue;
    }
    result.push({ path: field.slice(3), index: field[0]!, working: field[1]! });
    if (field[0] === 'R' || field[0] === 'C' || field[1] === 'R' || field[1] === 'C') {
      i++;
    }
  }
  return result;
}
export function GitReview({ client, workspaceId }: Scope) {
  const data = useResource(
    async () => (await client.callControl('repository.status', { workspaceId })) as Repository,
    [client, workspaceId],
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [tab, setTab] = useState('working');
  const [message, setMessage] = useState('');
  const operation = useOperation();
  const mutate = async (method: string) => {
    await client.callControl(method, {
      workspaceId,
      expectedRevision: data.value?.revision,
      paths: selected,
      message,
    });
    setSelected([]);
    data.reload();
  };
  useEffect(() => {
    if (!data.loading) {
      void client.report({ active: !data.error }).catch(() => undefined);
    }
  }, [client, data.loading, data.error]);
  const hasChanges = data.value !== undefined && changedFiles(data.value.status).length > 0;
  return (
    <>
      <header className={styles.header}>
        <Button
          disabled={operation.pending}
          onClick={() => {
            setSelected([]);
            data.reload();
          }}
        >
          刷新仓库
        </Button>
      </header>
      <Feedback error={data.error || operation.error} loading={data.loading} retry={data.reload} />
      {hasChanges ? (
        <p className={styles.note}>
          以当前仓库快照执行整文件操作。冲突或外部改动后，请刷新并重新选择文件。
        </p>
      ) : null}
      {data.value && !hasChanges ? <p role="status">工作区没有待审查改动。</p> : null}
      {data.value && hasChanges ? (
        <>
          {changedFiles(data.value.status).map((file) => (
            <Checkbox
              key={file.path}
              disabled={operation.pending}
              checked={selected.includes(file.path)}
              onChange={(event) =>
                setSelected(
                  event.target.checked
                    ? [...selected, file.path]
                    : selected.filter((one) => one !== file.path),
                )
              }
            >
              {file.path} · {file.index !== ' ' && file.index !== '?' ? '已暂存' : '未暂存'}
            </Checkbox>
          ))}
          <div className={styles.actions}>
            <Button
              disabled={!selected.length || operation.pending}
              onClick={() => void operation.run(() => mutate('repository.stage'))}
            >
              暂存所选文件
            </Button>
            <Button
              disabled={!selected.length || operation.pending}
              onClick={() => void operation.run(() => mutate('repository.unstage'))}
            >
              取消暂存
            </Button>
          </div>
          <Segmented
            aria-label="差异范围"
            value={tab}
            options={[
              { value: 'working', label: '工作区差异' },
              { value: 'staged', label: '暂存区差异' },
            ]}
            onChange={setTab}
          />
          <pre className={styles.output}>
            {(tab === 'working' ? data.value.working : data.value.staged) ||
              '没有文本差异。未跟踪文件须暂存后查看完整差异。'}
          </pre>
          <Input.TextArea
            aria-label="提交说明"
            rows={3}
            value={message}
            disabled={operation.pending}
            onChange={(event) => setMessage(event.target.value)}
          />
          <Button
            disabled={!message.trim() || !data.value.staged || operation.pending}
            onClick={() =>
              void operation.run(async () => {
                await mutate('repository.commit');
                setMessage('');
              })
            }
          >
            提交已暂存改动
          </Button>
          <p className={styles.note}>保留仓库 hooks 与签名检查，不推送远程。</p>
        </>
      ) : null}
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('git-review', GitReview, element, client);
