import { ExecutionLogTimeline } from './ExecutionLogTimeline.js';
import { ExternalTurnInfo } from './ExternalTurnInfo.js';
import { ExternalContext } from './ExternalContext.js';
import { HandoffControl } from './HandoffControl.js';
import { useInspectedTask } from '../application/use-inspected-task.js';
import { retryTextOf, retryDisabled } from '../model/task-view.js';
import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Tabs } from 'antd';
import { AppDrawer as Drawer } from '@/shared/ui/AppOverlay.js';
import {
  TASK_STATUS_LABELS,
  type ExternalAgentPort,
  type ExternalTaskView,
  type ExternalLog,
  type ExternalDiff,
} from '../model/types.js';
import styles from './external-agent.module.css';
const FILE_STATES: Readonly<Record<string, string>> = {
  added: '新增',
  modified: '已修改',
  deleted: '已删除',
  'type-changed': '类型变更',
};

export function ExternalTaskDetails(props: {
  initialTab?: 'input' | 'usage' | 'context';
  open?: boolean;
  instructionId?: string | undefined;
  port: ExternalAgentPort;
  task: ExternalTaskView;
  sessionId: string;
  onClose: () => void;
  /**
   * 重试这一轮：**把同一句指令再发一次给同一个任务**（用户裁定的语义）。
   *
   * 走的是**与追加指令同一条提交路径**（`onSend` → `sendLive`），不新造一条 RPC：
   * 那条路已经处理了会话绑定、目录、排队与失败回填，另开一条等于把它们再实现一遍，
   * 而其中任何一处的差别都会让"重试"与"手动再发一遍"跑出不同的结果。
   *
   * 不给这一格即不摆那个按钮——摆一个点了没反应的按钮比不摆更糟。
   */
  onRetry?: ((text: string) => void) | undefined;
}) {
  const [tab, setTab] = useState<string>(props.initialTab ?? 'input');
  const [logs, setLogs] = useState<readonly ExternalLog[]>([]);
  const [preview, setPreview] = useState<ExternalDiff>();
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const { port, sessionId } = props;
  const { task, refresh: refreshTask } = useInspectedTask(
    port,
    sessionId,
    props.task,
    props.open !== false,
  );
  const active = ['running', 'queued', 'awaiting-authorization'].includes(task.status);
  /*
   * **失败的原因取任务上那一份**（`task.error`），不取本地那次操作的报错：后者说的是
   * "我刚才那次点击失败了"，而这扇窗第一屏要答的是"这一轮为什么砸的"。
   */
  const failure = task.status === 'failed' ? (task.error ?? '执行未完成。') : undefined;
  /** 重试发的是**这一轮那句原话**——它在轮次上，不在任务标题上。 */
  const retryText = retryTextOf(task);
  useEffect(() => {
    let disposed = false;
    if (tab !== 'logs' || props.open === false) {
      return;
    }
    void port
      .logs(sessionId, task.id)
      .then((items) => {
        if (!disposed) {
          setLogs(items);
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setError(String(failure));
        }
      });
    return () => {
      disposed = true;
    };
  }, [port, sessionId, task.id, tab, props.open]);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (failure) {
      setError(String(failure));
      setReviewed(false);
    } finally {
      setBusy(false);
    }
  };
  const refresh = () =>
    perform(async () => {
      setReviewed(false);
      setPreview(await port.diff(sessionId, task.id));
    });
  return (
    <Drawer
      open={props.open ?? true}
      title={`${task.profile.name} · ${TASK_STATUS_LABELS[task.status] ?? task.status}`}
      size="large"
      styles={{ wrapper: { maxWidth: '100vw' } }}
      /*
       * 关上就卸载。任务卡片那一排随根组件每帧重渲，而底层抽屉关着时默认不销毁内容：
       * 开过一次之后，这几页（轮次、最多三十张步骤卡）在关着的状态下照样每帧重画。
       * 代价是再打开时日志页的滚动位置不再保留——它本来就会随新日志往下走。
       */
      destroyOnHidden

      onClose={props.onClose}
    >
      <div className={styles.center}>
        {/*
         * **第一屏答"它干了什么"。**
         *
         * 这里此前第一屏是「本轮指令」＋「实际发送内容」，而那个 tab 叫「交付内容」——
         * 名不副实：里面装的是**发出去的东西**，实测那一幕是同一句「你好」被摆了两遍。
         * 用户打开这扇窗要知道的是：在哪儿干的、花了多少、改动能不能审。
         *
         * 溯源那几段（发送内容、日志、差异）没有删，降为下面的次级区——需要审计时才去看。
         */}
        {/*
         * **失败时第一屏只答两件事**：为什么砸的、现在能做什么。用量与日志退到下面
         * ——排障时才展开。摆在最上面而不是原来那个夹在中间的 `Alert`：一次没跑成的
         * 执行，用户打开这扇窗要找的就是它。
         */}
        {failure === undefined || retryText === '' ? null : (
          <section className={styles.center} data-external-failure={task.id}>
            <Alert type="error" title={failure} />
            <div className={styles.actions}>
              <Button
                type="primary"
                data-external-retry={task.id}
                disabled={retryDisabled(props.onRetry, task, port)}
                onClick={() => props.onRetry?.(retryText)}
              >
                重试这一轮
              </Button>
            </div>
          </section>
        )}
        <ExternalDelivery task={task} onReview={() => setTab('files')} />
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'input', label: '发送内容' },
            { key: 'usage', label: '用量' },
            { key: 'context', label: '上下文' },
            { key: 'logs', label: '执行日志' },
            ...(task.directory.git ? [{ key: 'files', label: '文件差异' }] : []),
          ]}
        />
        <ExternalTurnInfo
          port={port}
          sessionId={sessionId}
          task={task}
          instructionId={props.instructionId}
          section={tab}
        />
        {tab === 'context' ? (
          <ExternalContext
            port={port}
            sessionId={sessionId}
            task={task}
            refresh={refreshTask}
            onInput={() => setTab('input')}
          />
        ) : null}

        {/*
         * **执行日志是一条时间线，不是一份原始记录的转储。**
         *
         * 此前这里是 `logs.map(logText)` 倒进一个 `<pre>`：整条任务的内部记录原样摆出来，
         * 一个想知道"它做了什么"的人读到的是标识、指纹、时间戳和进程号。那些字段没有被
         * 删掉——它们退到每一步的「原始记录」里，排障时展开即是逐条原文。
         */}
        <div hidden={tab !== 'logs'} data-external-logs={task.id}>
          <ExecutionLogTimeline
            logs={logs}
            provider={task.profile.provider}
            taskStatus={task.status}
            busy={busy}
            {...(logs.length === 0
              ? {}
              : {
                  onLoadMore: () => {
                    void perform(async () => {
                      const next = await port.logs(sessionId, task.id, logs.at(-1)?.seq);
                      setLogs((current) => [...current, ...next]);
                    });
                  },
                })}
          />
        </div>
        {task.queue.length > 0 ? (
          <details className={styles.details} open>
            <summary>排队指令（{task.queue.length}）</summary>
            <ol>
              {task.queue.map((item) => (
                <li key={item.id}>{item.text}</li>
              ))}
            </ol>
          </details>
        ) : null}
        <div className={styles.actions}>
          <HandoffControl
            port={port}
            task={task}
            sessionId={sessionId}
            busy={busy}
            perform={perform}
            refresh={refreshTask}
          />
          {active ? (
            <Button danger onClick={() => void perform(() => port.cancel(sessionId, task.id))}>
              停止执行并取消排队指令
            </Button>
          ) : null}
          {task.directory.git && tab === 'files' ? (
            <Button disabled={active} loading={busy} onClick={() => void refresh()}>
              查看或刷新差异
            </Button>
          ) : null}
        </div>
        {preview && tab === 'files' ? (
          <section className={styles.center}>
            <h3>差异与手动合入</h3>
            <p>
              目标：{preview.targetBranch ?? '未检出分支'} · {preview.targetHead.slice(0, 12)}
            </p>
            {!preview.cleanTarget ? (
              <Alert
                type="warning"
                title="目标工作区存在未提交内容。请先提交或保存，再刷新差异。"
              />
            ) : null}
            {!preview.targetBranch ? (
              <Alert
                type="warning"
                title="源目录尚未检出分支，请选择合入目标。确认合入时才会检出该分支。"
              />
            ) : null}
            {preview.detachedTarget ? (
              <label className={styles.field}>
                合入目标分支
                <select
                  aria-label="合入目标分支"
                  disabled={busy}
                  value={preview.targetBranch ?? ''}
                  onChange={(event) => {
                    const branch = event.target.value;
                    void perform(async () => {
                      setReviewed(false);
                      setPreview(await port.diff(sessionId, task.id, branch || undefined));
                    });
                  }}
                >
                  <option value="">选择目标分支</option>
                  {(preview.availableBranches ?? []).map((branch) => (
                    <option key={branch} value={branch}>
                      {branch}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <ul>
              {preview.files.map((file) => (
                <li key={file.path}>
                  {file.path} · {FILE_STATES[file.status] ?? '变更'} · {file.bytes} 字节
                  {file.binary ? ' · 二进制文件' : ''}
                </li>
              ))}
            </ul>
            <pre className={styles.code}>{preview.patch || '当前没有文件差异。'}</pre>
            {preview.truncated ? (
              <Alert
                type="warning"
                title="预览过长，未显示全部内容。请在任务工作树中完成完整审阅后继续。"
              />
            ) : null}
            <Checkbox checked={reviewed} onChange={(event) => setReviewed(event.target.checked)}>
              我已审阅本次差异，同意提交任务修改并合入目标分支。
            </Checkbox>
            <p>提交与合并会正常运行 Git hooks，不自动推送。内容或目标变化后需要重新审阅。</p>
            <Button
              type="primary"
              loading={busy}
              disabled={!reviewed || !preview.cleanTarget || !preview.targetBranch || active}
              onClick={() =>
                void perform(async () => {
                  const result = await port.merge(
                    sessionId,
                    task.id,
                    preview.fingerprint,
                    preview.targetBranch,
                  );
                  setReviewed(false);
                  setPreview(undefined);
                  setMessage(
                    result.conflict
                      ? `合入发生冲突，Git 现场已保留。请在 ${task.directory.git?.repository ?? task.directory.project} 处理冲突。`
                      : '修改已合入，任务工作树已保留。',
                  );
                })
              }
            >
              提交并合入
            </Button>
          </section>
        ) : null}
        {error ? <Alert type="error" title={error} /> : null}
        {message ? <Alert type="info" title={message} /> : null}
      </div>
    </Drawer>
  );
}
/**
 * 交付概览：**这一轮在哪儿干的、花了多少、改动能不能审**。
 *
 * 文件清单要先拉一次 `diff` 才有，而那会在本机起 git 进程——**不为了填一屏就自动起**。
 * 因此这里给的是"去哪儿看"的入口；真正的清单与合入仍在「文件差异」那一段，一个字没动。
 *
 * **没有工作树时要说清为什么没有差异**：非 Git 目录、以及一个还没有任何提交的仓库，
 * 都没有 Git 差异；独立任务目录仍保留产物，不自动合入源目录。
 */
function ExternalDelivery(props: { task: ExternalTaskView; onReview: () => void }) {
  const turn = props.task.turns?.at(-1);
  const usage = turn?.usage;
  return (
    <section className={styles.center} data-external-delivery={props.task.id}>
      <h3>交付</h3>
      {/*
       * **元信息在整扇窗里只出现这一次。** 它此前既在这儿、又在每个 tab 的底部——
       * 三个 tab 就是三遍，而根因是新的主线与旧的那份 `<dl>` 并列着，两套都在。
       */}
      <dl className={styles.details} data-external-detail-cwd={props.task.directory.cwd}>
        <dt>执行目录</dt>
        <dd>{props.task.directory.cwd}</dd>
        {usage === undefined ? null : (
          <>
            <dt>用量</dt>
            <dd>
              ↑ {usage.inputTokens.toLocaleString()} · ↓ {usage.outputTokens.toLocaleString()}
            </dd>
          </>
        )}
      </dl>
      {props.task.directory.git ? (
        <p>
          本轮在隔离工作树中执行，改动可在「文件差异」中审阅并合入。
          <Button type="link" onClick={props.onReview}>
            去审阅
          </Button>
        </p>
      ) : (
        <p>
          {props.task.directory.isolated
            ? '产物保留在本任务独立目录，不自动合并到原项目；非 Git 任务不提供文件差异合入。'
            : '本轮使用原共享目录，没有 Git 工作树，因此没有可比对的文件差异。'}
        </p>
      )}
    </section>
  );
}
