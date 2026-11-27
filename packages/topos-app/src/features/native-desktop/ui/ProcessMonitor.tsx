import { useEffect, useState } from 'react';
import { Button, Space, Table } from 'antd';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { ExternalLink as ArrowSquareOut, Undo2 as ArrowUUpLeft } from '@topos/ui/icons.js';
import { useResource as usePreferenceResource } from '@/shared/ui/use-resource.js';
import type { NativeCall, ProcessEntry, ProcessSnapshot } from '../model/native-port.js';
import { NativeEmpty, NativeState } from './NativeState.js';
import styles from './native-desktop.module.css';
import { useMonitorOwnership } from './use-monitor-ownership.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';

/** 只提交宿主凭据，进程标识和系统编号不能充当结束权限。 */
export function ProcessMonitor(props: { call: NativeCall; visible: boolean; detached?: boolean }) {
  const ownership = useMonitorOwnership(props.call, props.detached === true);
  const resource = usePreferenceResource<ProcessSnapshot>(
    props.call,
    'desktop.processes.read',
    {},
    props.visible && ownership.owns,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ token: string; expiresAt: number } | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  useWindowDraft(false, pending ? 1 : 0);
  const [error, setError] = useState('');
  const snapshot = resource.value;
  const refresh = resource.refresh;
  const entry = snapshot?.entries.find((item) => item.opaqueRef === selected);
  const actionable =
    ownership.owns &&
    props.visible &&
    !resource.loading &&
    !resource.error &&
    snapshot?.state === 'ready' &&
    !snapshot.stale &&
    entry?.canTerminate === true;
  useEffect(() => {
    setConfirmation(null);
    setSelected(null);
  }, [props.call]);
  useEffect(() => {
    if (!props.visible || !ownership.owns) {
      setConfirmation(null);
      return;
    }
    // 确认期间冻结采样修订，避免新样本让确认凭据无效。
    if (confirmation || pending) {
      return;
    }
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(timer);
  }, [props.visible, ownership.owns, confirmation, pending, refresh]);
  const preview = async () => {
    if (!actionable || !entry || !snapshot || pending) {
      return;
    }
    setPending(true);
    setError('');
    try {
      setConfirmation(
        (await props.call('desktop.processes.termination-preview', {
          opaqueRef: entry.opaqueRef,
          sampleRevision: snapshot.revision,
        })) as { token: string; expiresAt: number },
      );
    } catch {
      setError('所选进程已变化或不可结束，请刷新后重试。');
    } finally {
      setPending(false);
    }
  };
  const terminate = async () => {
    if (
      !confirmation ||
      pending ||
      !ownership.owns ||
      !props.visible ||
      confirmation.expiresAt <= Date.now()
    ) {
      return;
    }
    const token = confirmation.token;
    setConfirmation(null);
    setPending(true);
    setError('');
    try {
      await props.call('desktop.processes.terminate', { token, force: true });
      await resource.refresh();
      setSelected(null);
    } catch {
      setError('操作未能完成，请刷新后重新选择进程。');
    } finally {
      setPending(false);
    }
  };
  return (
    <section className={styles.panel} aria-label="资源监视器">
      <header className={styles.header}>
        <strong>资源监视器</strong>
        {ownership.native && ownership.owns ? (
          <Button
            type="text"
            aria-label={props.detached ? '移回主窗口' : '在独立窗口打开'}
            title={props.detached ? '移回主窗口' : '在独立窗口打开'}
            icon={props.detached ? <ArrowUUpLeft /> : <ArrowSquareOut />}
            loading={ownership.busy}
            disabled={!ownership.canMove || pending || Boolean(confirmation)}
            onClick={() => void ownership.move()}
          />
        ) : null}
        <Button
          loading={resource.loading}
          disabled={!ownership.owns || pending || Boolean(confirmation)}
          onClick={() => void refresh()}
        >
          刷新
        </Button>
      </header>
      {ownership.error ? <p role="alert">{ownership.error}</p> : null}
      {!ownership.owns ? (
        <>
          <NativeEmpty
            description={
              ownership.moving ? '正在交接工作面…' : '工作面已在其他窗口打开，移回后可继续查看。'
            }
          />
          <Button disabled={ownership.moving} onClick={() => void ownership.reveal()}>
            显示所在窗口
          </Button>
        </>
      ) : (
        <>
          <p className={styles.note}>
            仅显示本应用启动的进程及其子进程。应用自身只读；首次采样不估算 CPU。
          </p>
          <NativeState {...resource} retry={resource.refresh} />
          {snapshot?.state === 'hidden' ? (
            <NativeEmpty description="工作内容已隐藏，恢复后重新读取。" />
          ) : (
            <Table<ProcessEntry>
              size="small"
              pagination={false}
              rowKey="opaqueRef"
              dataSource={snapshot?.entries ?? []}
              locale={{
                emptyText: (
                  <NativeEmpty
                    description={
                      snapshot?.state === 'unavailable'
                        ? '当前系统的进程采样不可用。'
                        : '当前没有可观察的进程。'
                    }
                  />
                ),
              }}
              rowClassName={(item) => (item.opaqueRef === selected ? (styles.selected ?? '') : '')}
              onRow={(item) => ({
                tabIndex: 0,
                'aria-selected': item.opaqueRef === selected,
                onClick: () => setSelected(item.opaqueRef),
                onKeyDown: (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelected(item.opaqueRef);
                  }
                },
              })}
              columns={[
                { title: '进程', key: 'name', render: (_, item) => item.displayName ?? '本机命令' },
                { title: '进程号', dataIndex: 'pid' },
                {
                  title: 'CPU',
                  dataIndex: 'cpuPercent',
                  render: (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`),
                },
                {
                  title: '内存',
                  dataIndex: 'rssBytes',
                  render: (value: number | null) =>
                    value === null ? '—' : `${(value / 1048576).toFixed(1)} MiB`,
                },
                { title: '进程数', dataIndex: 'processCount' },
              ]}
              scroll={{ x: 420 }}
            />
          )}
          {snapshot?.stale ? <p role="status">采样失败，保留上次数据；结束操作已暂停。</p> : null}
          {error ? <p role="alert">{error}</p> : null}
          {actionable ? (
            <Space>
              <Button loading={pending} onClick={() => void preview()}>
                结束所选进程
              </Button>
            </Space>
          ) : null}
        </>
      )}
      <AppModal
        title="结束所选进程？"
        open={confirmation !== null && ownership.owns && props.visible}
        onCancel={() => setConfirmation(null)}
        footer={
          <Space>
            <Button autoFocus onClick={() => setConfirmation(null)}>
              取消
            </Button>
            <Button danger loading={pending} onClick={() => void terminate()}>
              结束进程
            </Button>
          </Space>
        }
      >
        <p>这将结束所选进程及其子进程，相关任务可能失败。未保存的进程输出可能丢失。</p>
      </AppModal>
    </section>
  );
}
