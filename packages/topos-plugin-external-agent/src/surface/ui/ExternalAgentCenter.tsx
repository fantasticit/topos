import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useEffect, useState } from 'react';
import { Dropdown, Popover, Tooltip } from 'antd';
import { Button, Input, Switch } from '@topos/ui/controls.js';
import { OperationError } from './OperationError.js';
import { RuntimeCatalogSkeleton } from './RuntimeCatalogSkeleton.js';
import { RunGrantButton } from './RunGrantButton.js';
import { shortMoment, fullMoment, statusOf } from './profile-status.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Check,
  DotsThree,
  Info,
  Trash,
} from '@phosphor-icons/react';
import { BRAND_NAME } from '../shared/brand.js';
import { operationFailure } from '../model/recovery.js';
import { ProviderIcon } from '../shared/ProviderIcon.js';
import { EXTERNAL_PROVIDER_ICONS } from '../shared/provider-brand-icons.js';
import {
  EXTERNAL_PROVIDER_NAMES,
  EXTERNAL_PROVIDER_GUIDES,
  type ExternalAgentPort,
  type ExternalCheck,
  type ExternalAgentCatalog,
  type ExternalProfile,
  type Availability,
} from '../model/types.js';
import styles from './external-agent.module.css';

export function ExternalAgentCenter(props: {
  port: ExternalAgentPort;
  initialCatalog?: Promise<ExternalAgentCatalog> | undefined;
}) {
  const [profiles, setProfiles] = useState<readonly ExternalProfile[]>([]);
  const [checks, setChecks] = useState<readonly ExternalCheck[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let disposed = false;
    let version = 0;
    const refresh = (initial = false) => {
      const request = ++version;
      const catalog = initial && retry === 0 ? props.initialCatalog : undefined;
      void (catalog ?? props.port.list())
        .then((catalog) => {
          if (!disposed && request === version) {
            setProfiles(catalog.profiles);
            setChecks(catalog.checks);
            setError('');
          }
        })
        .catch((failure: unknown) => {
          if (!disposed) {
            setError(String(failure));
          }
        })
        .finally(() => {
          if (!disposed && request === version) {
            setLoading(false);
          }
        });
    };
    refresh(true);
    const unsubscribe = props.port.watchCatalog?.(refresh);
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [props.initialCatalog, props.port, retry]);
  return (
    <section className={styles.center}>
      <header className={styles.centerHeading}>
        {/*
         * **这里不再重复一遍标题。** 这一屏只从「插件 → Agent 运行时」那个页签进得来，
         * 页签上已经写着同一个名字；正文顶上再摆一个 h2 是同一份内容在同一时刻
         * 出现两次（`control/rules/ux-design-principles.md` §4.1）。
         * 可访问名由页签面板承担，这里只留那句说明。
         */}
        <div>
          <p>在对话中 @ 选择 Agent，使用本机登录配置。</p>
        </div>
        <Popover
          trigger="click"
          open={helpOpen}
          onOpenChange={setHelpOpen}
          title="使用说明"
          content={
            <div className={styles.helpContent}>
              <p>模型留空时使用 CLI 配置。模型不兼容时，请更换模型或更新程序。</p>
              <p>
                检查状态与执行任务分别授权本机程序。首次执行前，请在对应档案中选择「授权运行」。
              </p>
              <p>
                直接 @ 发送即授权本次任务。外部程序通过自身工具操作，项目目录与 Git
                工作树不构成强制沙箱。
              </p>
            </div>
          }
        >
          <Button
            type="text"
            className={styles.iconButton ?? ''}
            aria-label="Agent 运行时使用说明"
            aria-expanded={helpOpen}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setHelpOpen(false);
              }
            }}
            icon={<Info size={16} />}
          />
        </Popover>
      </header>
      {loading ? <RuntimeCatalogSkeleton /> : null}
      {!loading && error ? (
        <OperationError
          title="运行时配置未能加载或更新"
          error={error}
          guidance="请重新加载配置，再重试刚才的操作。"
          retry={() => setRetry((value) => value + 1)}
        />
      ) : null}
      {!loading ? (
        <div className={styles.grid}>
          {profiles.map((profile) => (
            <ProfileCard
              key={profile.id}
              profile={profile}
              lastCheck={checks.find((check) => check.profileId === profile.id)}
              port={props.port}
              onRemove={() =>
                setProfiles((items) => items.filter((item) => item.id !== profile.id))
              }
            />
          ))}
        </div>
      ) : null}
      {!loading && profiles.length === 0 && !error ? (
        <p>暂无 Agent 运行时档案。可恢复内置档案后指定程序路径。</p>
      ) : null}
      {!loading ? (
        <div className={styles.actions}>
          {(['codex', 'claude', 'antigravity', 'gemini'] as const)
            .filter((provider) => !profiles.some((item) => item.id === provider))
            .map((provider) => (
              <Button
                key={provider}
                onClick={() => {
                  const profile: ExternalProfile = {
                    id: provider,
                    provider,
                    name: EXTERNAL_PROVIDER_NAMES[provider],
                    command: provider === 'antigravity' ? 'agy' : provider,
                    enabled: true,
                  };
                  void props.port
                    .upsert(profile)
                    .then(() => setProfiles((items) => [...items, profile]))
                    .catch((failure: unknown) => setError(String(failure)));
                }}
              >
                恢复 {EXTERNAL_PROVIDER_NAMES[provider]} 档案
              </Button>
            ))}
        </div>
      ) : null}
    </section>
  );
}

function ProfileCard(props: {
  profile: ExternalProfile;
  /**
   * 上一次检查的结论（宿主存着的那一份）。
   *
   * **它是初值，不是受控值**：这一格从此只由这张卡自己往前推——当场再查一次、或者改了
   * 程序路径把它撤下来。让它跟着 props 走的话，一次无关的列表刷新会把用户刚查出来的
   * 结论换成落盘那一版。
   */
  lastCheck: ExternalCheck | undefined;
  port: ExternalAgentPort;
  onRemove: () => void;
}) {
  const [profile, setProfile] = useState(props.profile);
  const [persisted, setPersisted] = useState(props.profile);
  const [availability, setAvailability] = useState<Availability | undefined>(props.lastCheck);
  const [operation, setOperation] = useState<'check' | 'run-grant' | 'save' | 'remove'>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [runGranted, setRunGranted] = useState(false);
  const busy = operation !== undefined;
  const showRemoving = useWaitIndicator(operation === 'remove');
  const dirty =
    profile.command !== persisted.command ||
    profile.model !== persisted.model ||
    profile.enabled !== persisted.enabled;
  useEffect(() => {
    const next = props.lastCheck;
    if (
      !dirty &&
      !operation &&
      props.profile.command === persisted.command &&
      props.profile.model === persisted.model &&
      next &&
      (next.checkedAt ?? 0) > (availability?.checkedAt ?? -1)
    ) {
      setAvailability(next);
    }
  }, [
    props.lastCheck,
    props.profile.command,
    props.profile.model,
    persisted.command,
    persisted.model,
    dirty,
    operation,
    availability?.checkedAt,
  ]);
  const perform = async (kind: NonNullable<typeof operation>, action: () => Promise<void>) => {
    setOperation(kind);
    setError('');
    setSaved(false);
    try {
      await action();
    } catch (failure) {
      const outcome = operationFailure(failure);
      setError(outcome.error);
      setAvailability((current) => outcome.availability ?? current);
    } finally {
      setOperation(undefined);
    }
  };
  const guide = EXTERNAL_PROVIDER_GUIDES[profile.provider];
  const update = (next: ExternalProfile) => {
    if (next.command !== profile.command || next.model !== profile.model) {
      setAvailability(undefined);
      setRunGranted(false);
    }
    setSaved(false);
    setProfile(next);
  };
  const save = async () => {
    await props.port.upsert(profile);
    setPersisted(profile);
  };
  return (
    <article className={`${styles.card} ${styles.profileCard}`}>
      <header className={styles.profileHeader}>
        <div className={styles.profileBrand}>
          <span className={styles.profileLogo} data-provider={profile.provider} aria-hidden="true">
            <ProviderIcon
              provider={profile.provider}
              icon={EXTERNAL_PROVIDER_ICONS[profile.provider]}
              size={40}
            />
          </span>
          <div className={styles.profileIdentity}>
            <h3>{profile.name}</h3>
            <ProfileStatus
              profile={profile}
              availability={availability}
              checking={operation === 'check'}
            />
          </div>
        </div>
        <Tooltip title={profile.enabled ? '已启用，修改后保存' : '已停用，修改后保存'}>
          <Switch
            size="small"
            aria-label={`启用 ${profile.name}`}
            checked={profile.enabled}
            disabled={busy}
            onChange={(enabled) => update({ ...profile, enabled })}
          />
        </Tooltip>
      </header>
      <label className={styles.field}>
        程序路径
        <Input
          aria-label={`${profile.name} 程序路径`}
          value={profile.command}
          disabled={busy}
          onChange={(event) => update({ ...profile, command: event.target.value })}
        />
      </label>
      <label className={styles.field}>
        模型
        <Input
          aria-label={`${profile.name} 模型`}
          placeholder="跟随 CLI 默认"
          value={profile.model ?? ''}
          disabled={busy}
          onChange={(event) => {
            const next = { ...profile };
            delete next.model;
            update(event.target.value ? { ...next, model: event.target.value } : next);
          }}
        />
      </label>
      {error && !confirmRemove ? (
        <OperationError
          title="运行时操作未完成"
          error={error}
          guidance="请检查程序配置或连接，再重试刚才的操作。具体原因可在错误详情中查看。"
        />
      ) : null}
      <footer className={styles.profileFooter}>
        <div className={styles.profileSecondaryActions}>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                {
                  key: 'guide',
                  icon: <ArrowSquareOut size={14} />,
                  label: (
                    <a href={guide} target="_blank" rel="noreferrer">
                      安装与登录
                    </a>
                  ),
                },
                { type: 'divider' },
                {
                  key: 'remove',
                  icon: <Trash size={14} />,
                  label: '移除配置',
                  onClick: () => setConfirmRemove(true),
                },
              ],
            }}
          >
            <Button
              type="text"
              className={styles.iconButton ?? ''}
              disabled={busy}
              aria-label={`${profile.name} 更多操作`}
              icon={<DotsThree size={16} />}
            />
          </Dropdown>
          <Tooltip title="保存并检查状态">
            <Button
              type="text"
              className={styles.iconButton ?? ''}
              aria-label={`检查 ${profile.name} 状态`}
              aria-busy={operation === 'check'}
              aria-disabled={operation === 'check'}
              disabled={(busy && operation !== 'check') || !profile.command.trim()}
              icon={
                <RefreshIcon waiting={operation === 'check'}>
                  <ArrowsClockwise size={16} />
                </RefreshIcon>
              }
              onClick={() =>
                void perform('check', async () => {
                  await save();
                  if (props.port.authorize && !(await props.port.authorize(profile, 'check'))) {
                    return;
                  }
                  setAvailability(await props.port.check(profile.id));
                })
              }
            />
          </Tooltip>
          {props.port.authorize ? (
            <RunGrantButton
              disabled={busy || !profile.command.trim()}
              loading={operation === 'run-grant'}
              granted={runGranted}
              onClick={() =>
                void perform('run-grant', async () => {
                  await save();
                  if (await props.port.authorize?.(profile, 'run')) {
                    setRunGranted(true);
                  }
                })
              }
            />
          ) : null}
        </div>
        <WaitButton
          type={dirty ? 'primary' : 'default'}
          aria-label={`保存 ${profile.name} 配置`}
          disabled={
            (busy && operation !== 'save') ||
            (!dirty && operation !== 'save') ||
            !profile.command.trim()
          }
          waiting={operation === 'save'}
          onClick={() =>
            void perform('save', async () => {
              await save();
              setSaved(true);
            })
          }
        >
          保存
        </WaitButton>
      </footer>
      {saved ? (
        <span className={styles.saveFeedback} role="status">
          <Check size={13} />
          已保存
        </span>
      ) : null}
      <AppModal
        open={confirmRemove}
        title={`移除 ${profile.name} 配置？`}
        okText="移除"
        cancelText="取消"
        confirmLoading={showRemoving}
        okButtonProps={{ 'aria-busy': operation === 'remove', disabled: busy }}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        mask={{ closable: !busy }}
        onCancel={() => {
          if (!busy) {
            setConfirmRemove(false);
          }
        }}
        onOk={() =>
          void perform('remove', async () => {
            await props.port.remove(profile.id);
            setConfirmRemove(false);
            props.onRemove();
          })
        }
      >
        <p>{`此操作仅移除${BRAND_NAME}中的配置，不会卸载程序或删除已有任务。`}</p>
        {error ? (
          <OperationError
            title="尚未确认移除配置"
            error={error}
            guidance="请求未成功完成，请重试移除操作或取消返回。"
          />
        ) : null}
      </AppModal>
    </article>
  );
}

function ProfileStatus(props: {
  profile: ExternalProfile;
  availability: Availability | undefined;
  checking: boolean;
}) {
  const { profile, availability, checking } = props;
  const [open, setOpen] = useState(false);
  const state = statusOf(profile.enabled, availability, checking);
  const said = profile.enabled && !checking ? (availability?.detail ?? state.detail) : state.detail;
  /*
   * 详情里把观测时刻说全。卡片那一格是给"扫一眼"的，这一段是给"要动手了"的——
   * 而要动手的人需要知道这句话有多旧。
   */
  const detail =
    availability?.checkedAt === undefined || checking
      ? said
      : `${said}（检查于 ${fullMoment(availability.checkedAt)}）`;
  const version = availability?.version;
  // 检查中不摆时刻：那一刻显示的是上一次的时间，读起来像是"这次已经查完了"。
  const checkedAt = checking ? undefined : availability?.checkedAt;
  const compactVersion = version?.match(/\d+\.\d+\.\d+(?:[-+][\w.-]+)?/)?.[0] ?? version;
  return (
    <div className={styles.profileMeta}>
      <Popover
        trigger="click"
        open={open}
        onOpenChange={setOpen}
        title={state.label}
        content={<div className={styles.helpContent}>{detail}</div>}
      >
        <Button
          type="text"
          size="small"
          className={styles.healthButton ?? ''}
          aria-label={`${profile.name} 状态详情`}
          aria-expanded={open}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <span
            role="status"
            className={styles.healthStatus}
            data-availability={availability?.state}
            data-evidence={availability?.evidence}
          >
            <i aria-hidden="true" className={styles.healthDot} data-tone={state.tone} />
            {state.label}
          </span>
        </Button>
      </Popover>
      {version ? (
        <span className={styles.profileVersion} title={version}>
          v{compactVersion}
        </span>
      ) : null}
      {checkedAt === undefined ? null : (
        <span
          className={styles.profileVersion}
          data-checked-at={String(checkedAt)}
          title={fullMoment(checkedAt)}
        >
          {`${availability?.evidence === 'execution' ? '调用成功于' : '检查于'} ${shortMoment(availability?.successfulAt ?? checkedAt)}`}
        </span>
      )}
    </div>
  );
}
