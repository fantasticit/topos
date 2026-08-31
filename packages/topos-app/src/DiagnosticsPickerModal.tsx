import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, Modal } from 'antd';
import { Search, X } from 'lucide-react';

import type {
  DiagnosticsSelectionView,
  DiagnosticsSessionTargetView,
  DiagnosticsTargetsView,
  DiagnosticsResourceTargetView,
} from './diagnostics-view.js';
import { cx } from './cx.js';
import { timeTextOf } from './moment-text.js';
import styles from './diagnostics-picker.module.css';

export function DiagnosticsPickerModal(props: {
  readonly open: boolean;
  readonly onClose: () => void;

  readonly onLoad: () => Promise<DiagnosticsTargetsView>;
  readonly onConfirm: (selection: DiagnosticsSelectionView) => void;
}) {
  const [targets, setTargets] = useState<DiagnosticsTargetsView | null>(null);
  const [error, setError] = useState('');
  const [resourceKeys, setResourceKeys] = useState<readonly string[]>([]);
  const [sessionIds, setSessionIds] = useState<readonly string[]>([]);
  const [needle, setNeedle] = useState('');

  const [today] = useState(() => Date.now());

  const { open, onLoad } = props;
  useEffect(() => {
    if (!open) {
      return;
    }

    setTargets(null);
    setError('');
    setResourceKeys([]);
    setSessionIds([]);
    setNeedle('');
    let alive = true;
    void onLoad().then(
      (next) => {
        if (alive) {
          setTargets(next);
        }
      },
      (reason: unknown) => {
        // 读不出来要说出来：一片空白与"这台机器上什么都没有"在屏幕上分不开。
        if (alive) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      },
    );
    return () => {
      // 关掉之后回来的那一份不许再往 state 里写：用户已经看不到这个弹窗了。
      alive = false;
    };
  }, [open, onLoad]);

  const shown = useMemo(() => filterOf(targets, needle), [targets, needle]);
  const picked = resourceKeys.length + sessionIds.length;

  return (
    <Modal open={props.open} footer={null} closable={false} width={620} centered destroyOnHidden>
      <div className={styles.box} data-diagnostics-picker="">
        <header className={styles.head}>
          <h3 className={styles.title}>选择要导出的内容</h3>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <p className={styles.notice} data-diagnostics-picker-notice="">
          导出的文件包含所选插件资源、关联运行过程与所选对话的完整内容。请在确认可以共享后再发送给他人。
        </p>
        {error === '' ? null : (
          // 诊断页存在的理由就是产出一段能贴进报障里的文字，得让人抄得走。
          <p className={styles.error} data-diagnostics-picker-error="" data-selectable role="alert">
            无法读取可导出的内容：{error}
            <br />
            请关闭本窗口后重试；若仍然如此，请退出并重新打开应用。
          </p>
        )}

        {targets === null && error === '' ? (
          <p className={styles.hint}>正在读取这台设备上的插件资源与对话……</p>
        ) : null}
        {targets === null ? null : (
          <>
            <Input
              size="small"
              allowClear
              value={needle}
              prefix={<Search size={13} />}
              placeholder="按名称或内容筛选"
              aria-label="筛选可导出的内容"
              data-diagnostics-picker-filter=""
              onChange={(event) => {
                setNeedle(event.target.value);
              }}
            />
            {targets.unreadableWorkspaces.length === 0 ? null : (
              <p className={styles.rowFault} data-diagnostics-picker-unreadable="" data-selectable>
                以下工作区无法打开，其中的对话未能列出：
                {targets.unreadableWorkspaces.join('、')}。
              </p>
            )}
            <div className={styles.body}>
              <Group
                title="插件资源"
                total={shown.resources.length}
                ids={shown.resources.map((one) => resourceKey(one))}
                picked={resourceKeys}
                onPick={setResourceKeys}
                empty={emptyTextOf(targets.resources.length, needle, '插件资源')}
              >
                {shown.resources.map((resource) => (
                  <ResourceRow
                    key={resourceKey(resource)}
                    resource={resource}
                    checked={resourceKeys.includes(resourceKey(resource))}
                    onToggle={() => {
                      setResourceKeys(toggled(resourceKeys, resourceKey(resource)));
                    }}
                  />
                ))}
              </Group>
              <Group
                title="对话"
                total={shown.sessions.length}
                ids={shown.sessions.map((one) => one.sessionId)}
                picked={sessionIds}
                onPick={setSessionIds}
                empty={emptyTextOf(targets.sessions.length, needle, '对话')}
              >
                {shown.sessions.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    today={today}
                    resourceName={nameOf(targets.resources, session)}
                    checked={sessionIds.includes(session.sessionId)}
                    onToggle={() => {
                      setSessionIds(toggled(sessionIds, session.sessionId));
                    }}
                  />
                ))}
              </Group>
            </div>
          </>
        )}
        <footer className={styles.foot}>
          <span className={styles.tally} data-diagnostics-picker-tally="">
            {picked === 0 ? '尚未选择任何内容' : `已选择 ${String(picked)} 项`}
          </span>
          <div className={styles.actions}>
            <Button size="small" data-diagnostics-picker-cancel="" onClick={props.onClose}>
              取消
            </Button>
            <Button
              size="small"
              type="primary"
              // 导一份空包没有意义，而它与一次失败在屏幕上分不开。
              disabled={picked === 0}
              data-diagnostics-picker-confirm=""
              onClick={() => {
                props.onConfirm({
                  plugins: pluginsOf(targets?.resources ?? [], resourceKeys),
                  sessionIds,
                });
              }}
            >
              导出
            </Button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}

function Group(props: {
  readonly title: string;
  readonly total: number;
  readonly ids: readonly string[];
  readonly picked: readonly string[];
  readonly onPick: (next: readonly string[]) => void;
  readonly empty: string;
  readonly children: React.ReactNode;
}) {
  const chosen = props.ids.filter((id) => props.picked.includes(id)).length;
  return (
    <section className={styles.group} data-diagnostics-picker-group={props.title}>
      <div className={styles.groupHead}>
        <h4 className={styles.groupTitle}>
          {props.title}（{props.total}）
        </h4>
        {props.total === 0 ? null : (
          <span data-diagnostics-picker-all="">
            <Checkbox
              checked={chosen === props.total}
              indeterminate={chosen > 0 && chosen < props.total}
              onChange={(event) => {
                const rest = props.picked.filter((id) => !props.ids.includes(id));
                props.onPick(event.target.checked ? [...rest, ...props.ids] : rest);
              }}
            >
              全选
            </Checkbox>
          </span>
        )}
      </div>
      {props.total === 0 ? (
        <p className={styles.empty}>{props.empty}</p>
      ) : (
        <div className={styles.rows}>{props.children}</div>
      )}
    </section>
  );
}

function ResourceRow(props: {
  readonly resource: DiagnosticsResourceTargetView;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  const { resource } = props;
  return (
    <div className={styles.row} data-diagnostics-picker-resource={resource.resourceId}>
      <Checkbox className={cx(styles.rowCheck)} checked={props.checked} onChange={props.onToggle}>
        <span className={styles.rowBody}>
          <span className={styles.rowTitle}>{resource.label}</span>
          <span className={styles.rowMeta}>
            <span data-selectable>{resource.detail}</span>
          </span>
        </span>
      </Checkbox>
    </div>
  );
}

function SessionRow(props: {
  readonly session: DiagnosticsSessionTargetView;
  readonly today: number;

  readonly resourceName: string;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  const { session } = props;
  const untitled = session.title === '';
  return (
    <div className={styles.row} data-diagnostics-picker-session={session.sessionId}>
      <Checkbox className={cx(styles.rowCheck)} checked={props.checked} onChange={props.onToggle}>
        <span className={styles.rowBody}>
          <span className={styles.rowTitle} data-untitled={String(untitled)}>
            {untitled ? session.sessionId : session.title}
          </span>
          <span className={styles.rowMeta}>
            {session.createdAt === 0 ? null : (
              <span>{timeTextOf(session.createdAt, props.today)}</span>
            )}
            <span>{session.workspaceId}</span>

            {props.resourceName === '' ? null : <span>关联资源：{props.resourceName}</span>}
          </span>
        </span>
      </Checkbox>
    </div>
  );
}

function nameOf(
  resources: readonly DiagnosticsResourceTargetView[],
  session: DiagnosticsSessionTargetView,
): string {
  return resources
    .filter((one) =>
      one.sessionRefs.some(
        (ref) => ref.sessionId === session.sessionId && ref.workspaceId === session.workspaceId,
      ),
    )
    .map((one) => one.label)
    .join('、');
}

function resourceKey(resource: DiagnosticsResourceTargetView): string {
  return JSON.stringify([resource.owner, resource.resourceId]);
}

function pluginsOf(
  resources: readonly DiagnosticsResourceTargetView[],
  keys: readonly string[],
): Readonly<Record<string, readonly string[]>> {
  const plugins: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const resource of resources) {
    if (keys.includes(resourceKey(resource))) {
      (plugins[resource.owner] ??= []).push(resource.resourceId);
    }
  }
  return plugins;
}

function toggled(current: readonly string[], id: string): readonly string[] {
  return current.includes(id) ? current.filter((one) => one !== id) : [...current, id];
}

function emptyTextOf(total: number, needle: string, what: string): string {
  if (total === 0) {
    // 插件资源是"创建"出来的，对话不是——同一个动词套两处，有一处必然别扭。
    return `${what}：暂无可导出的内容。`;
  }
  return `没有${what}与「${needle}」匹配。`;
}

function filterOf(
  targets: DiagnosticsTargetsView | null,
  needle: string,
): {
  readonly resources: readonly DiagnosticsResourceTargetView[];
  readonly sessions: readonly DiagnosticsSessionTargetView[];
} {
  if (targets === null) {
    return { resources: [], sessions: [] };
  }
  const key = needle.trim().toLowerCase();
  if (key === '') {
    return targets;
  }
  const hit = (...fields: readonly string[]): boolean =>
    fields.some((one) => one.toLowerCase().includes(key));
  return {
    resources: targets.resources.filter((one) => hit(one.label, resourceKey(one))),
    sessions: targets.sessions.filter((one) => hit(one.title, one.sessionId, one.workspaceId)),
  };
}
