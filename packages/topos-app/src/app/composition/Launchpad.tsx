import { useState } from 'react';
import { IdentityAvatar } from '@topos/ui/v6.js';
import { Button, Select } from 'antd';
import avatar from '@/assets/meyli/meyli-portrait-256.png';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import styles from '@/shared/ui/panes.module.css';
import { useTaskRuntime } from '@/features/conversation/index.js';
import { useBriefing } from './use-briefing.js';
import local from './launchpad-v6.module.css';
const logo = new URL('../../assets/meyli/logos/meyli-wordmark-ink.svg', import.meta.url).href;
const darkLogo = new URL('../../assets/meyli/logos/meyli-wordmark-white.svg', import.meta.url).href;
const labels = {
  working: '进行中',
  decision: '待你决定',
  delivered: '已交付 · 待验收',
  failed: '失败',
};

export function Launchpad(_props: { userName?: string | undefined }) {
  const runtime = useTaskRuntime();
  const [workspaceError, setWorkspaceError] = useState('');
  const workspaceAction = async (action: () => Promise<void>) => {
    setWorkspaceError('');
    try {
      await action();
    } catch (reason) {
      setWorkspaceError(reason instanceof Error ? reason.message : '工作区无法打开，请重试。');
    }
  };
  const briefing = useBriefing(runtime.bridge, runtime.workspaceId);
  const { source, result, loading, error } = briefing;
  const rows =
    !source?.stale && result?.revision === source?.revision ? result?.items : source?.items;
  const workspace = runtime.workspaces.find((one) => one.id === runtime.workspaceId);
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <div className={local.brand}>
        <IdentityAvatar src={avatar} name={BRAND_NAME} size={36} />
        <span className={local.wordmark}>
          <img src={logo} className={local.light} alt={BRAND_NAME} />
          <img src={darkLogo} className={local.dark} alt="" aria-hidden="true" />
        </span>
      </div>
      {workspaceError ? <p role="alert">{workspaceError}</p> : null}
      <div className={local.briefing} data-briefing aria-busy={loading}>
        <header className={local.briefingHeader}>
          <h1>交班简报</h1>
          {runtime.workspaceId ? (
            <Button
              data-briefing-refresh
              disabled={loading}
              onClick={() => void briefing.refresh()}
            >
              刷新简报
            </Button>
          ) : null}
        </header>
        {runtime.workspaceId ? (
          <p className={local.note}>
            范围：{workspace?.name ?? '当前工作区'}
            。简报使用已配置的主模型，所选事件摘要会发送给该模型。
          </p>
        ) : (
          <div className={local.onboarding}>
            <p>先选择工作区，再描述需要完成的任务。</p>
            {runtime.workspaces.length ? (
              <Select
                aria-label="选择工作区"
                options={runtime.workspaces.map((one) => ({ value: one.id, label: one.name }))}
                onChange={(id) => void workspaceAction(() => runtime.select(id))}
              />
            ) : (
              <Button
                onClick={() => void workspaceAction(() => runtime.create(crypto.randomUUID()))}
              >
                新建工作区
              </Button>
            )}
          </div>
        )}
        {source?.modelReady === false ? (
          <div data-briefing-setup>
            <p>{source.modelError}</p>
            <Button onClick={runtime.configureModel}>配置主模型</Button>
          </div>
        ) : null}
        {loading ? <p role="status">正在根据本机记录生成简报，您可以继续输入。</p> : null}
        {error ? (
          <p role="alert" data-briefing-error>
            简报未生成：{error} 输入仍可使用，请重试或打开原记录。
          </p>
        ) : null}
        {source && (source.issues.length > 0 || source.truncated) ? (
          <p role="status">
            部分记录未读取，当前显示 {source.scanned} / 共 {source.total}{' '}
            个会话范围内的可用事实。请查看任务记录核对。
          </p>
        ) : null}
        {result ? (
          <p className={local.note}>
            生成于 {new Date(result.generatedAt).toLocaleString()}
            {result.revision !== source?.revision || source?.stale
              ? ' · 已过期，正在显示当前事实'
              : ''}
          </p>
        ) : null}
        {rows?.length ? (
          <ul className={local.briefingList}>
            {rows.map((one) => (
              <li key={one.ref} data-briefing-kind={one.kind}>
                <span>{labels[one.kind]}</span>
                <Button
                  type="text"
                  data-briefing-source
                  onClick={() => runtime.open(one.workspaceId, one.sessionId)}
                >
                  {one.title}
                </Button>
                {one.text ? <p>{one.text}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {!rows?.length && source && !loading ? (
          <p data-briefing-empty>
            当前没有可汇报的活动。选择工作区、配置主模型后，在下方交代第一项任务。
          </p>
        ) : null}
        {source?.items.some((one) => ['delivered', 'failed'].includes(one.kind)) ? (
          <Button data-briefing-ack disabled={loading} onClick={() => void briefing.acknowledge()}>
            本次已阅
          </Button>
        ) : null}
      </div>
    </section>
  );
}
