import { useEffect, useState, useRef } from 'react';
import { Progress } from 'antd';
import { ActionButton, TextField } from '@topos/ui/v6.js';
import { AppModal as Modal } from '@topos/ui/shared/ui/AppOverlay.js';
import { errorMessage, objectOf, type ModelAction } from '../model/model-management.js';
interface Pull {
  operationId: string;
  model?: string;
  phase: 'pulling' | 'completed' | 'failed' | 'cancelled';
  progress?: { completed?: number; total?: number };
}
export function ProviderPullDialog(props: {
  channelId: string;
  run: ModelAction;
  onClose(): void;
  onCompleted(): void;
}) {
  const [model, setModel] = useState('');
  const [job, setJob] = useState<Pull>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { run, channelId, onCompleted } = props;
  const generation = useRef(0);
  useEffect(() => {
    let live = true;
    const revision = generation.current;
    void run('model.provider.progress', { channelId }).then(
      (raw) => {
        if (live && revision === generation.current && raw !== null) {
          setJob(objectOf(raw) as unknown as Pull);
          if (typeof objectOf(raw).model === 'string') {
            setModel(String(objectOf(raw).model));
          }
        }
      },
      (cause) => {
        if (live) {
          setError(errorMessage(cause));
        }
      },
    );
    return () => {
      live = false;
    };
  }, [run, channelId]);
  useEffect(() => {
    if (busy || job?.phase !== 'pulling') {
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const revision = generation.current;
      try {
        const next = objectOf(
          await run('model.provider.progress', { channelId, operationId: job.operationId }),
        ) as unknown as Pull;
        if (!live || revision !== generation.current) {
          return;
        }
        setJob(next);
        if (next.phase === 'completed') {
          await run('model.provider.refresh', { channelId });
          onCompleted();
        }
        if (next.phase === 'pulling') {
          timer = setTimeout(() => void poll(), 750);
        }
      } catch (cause) {
        if (live) {
          setError(errorMessage(cause));
          timer = setTimeout(() => void poll(), 1500);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [job?.operationId, job?.phase, run, channelId, onCompleted, busy]);
  const perform = async (method: string, params: Record<string, unknown>) => {
    if (busy) {
      return;
    }
    ++generation.current;
    setBusy(true);
    setError('');
    try {
      setJob(objectOf(await run(method, { channelId, ...params })) as unknown as Pull);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const total = job?.progress?.total;
  const done = job?.progress?.completed;
  const percent =
    typeof total === 'number' && total > 0 && typeof done === 'number'
      ? Math.min(100, Math.floor((done / total) * 100))
      : undefined;
  return (
    <Modal open title="获取模型" onCancel={props.onClose} footer={null} destroyOnHidden>
      <TextField
        label="模型名称"
        value={model}
        disabled={busy || job?.phase === 'pulling'}
        onChange={(event) => setModel(event.target.value)}
      />
      <p>模型由当前服务下载，可能需要网络并占用磁盘空间。</p>
      {job ? (
        <div role="status">
          <p>
            {
              {
                pulling: '正在获取模型',
                completed: '模型已获取',
                failed: '获取失败，请检查模型名称与磁盘空间后重试。',
                cancelled: '已取消获取',
              }[job.phase]
            }
          </p>
          {percent === undefined ? null : <Progress percent={percent} />}
          {typeof total === 'number' ? <p>当前文件 {(total / 1024 ** 3).toFixed(2)} GiB</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {job?.phase === 'pulling' ? (
        <ActionButton
          disabled={busy}
          onClick={() => void perform('model.provider.stop', { operationId: job.operationId })}
        >
          取消获取
        </ActionButton>
      ) : (
        <ActionButton
          disabled={busy || !model.trim()}
          onClick={() => void perform('model.provider.pull', { model: model.trim() })}
        >
          获取模型
        </ActionButton>
      )}
    </Modal>
  );
}
