import { useEffect, useState } from 'react';
import { Alert, Button, Input, Switch } from 'antd';
import { RefreshCw } from 'lucide-react';
import {
  AVAILABILITY_LABELS,
  type ExternalAgentPort,
  type ExternalProfile,
  type Availability,
} from '../model/types.js';
import styles from './external-agent.module.css';

export function ExternalAgentCenter(props: { port: ExternalAgentPort }) {
  const [profiles, setProfiles] = useState<readonly ExternalProfile[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    void props.port
      .list()
      .then((items) => {
        if (!disposed) {
          setProfiles(items);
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
  }, [props.port]);
  return (
    <section className={styles.center}>
      <header>
        <h2>外部 Agent</h2>
        <p>在对话中 @ 选择执行者，发送后直接执行本次任务。使用程序自身的登录态。</p>
      </header>
      {error ? <Alert type="error" title={error} /> : null}
      <div className={styles.grid}>
        {profiles.map((profile) => (
          <ProfileCard
            key={profile.id}
            profile={profile}
            port={props.port}
            onRemove={() => setProfiles((items) => items.filter((item) => item.id !== profile.id))}
          />
        ))}
      </div>
      {profiles.length === 0 && !error ? (
        <p>暂无外部 Agent 档案。可恢复内置档案后指定程序路径。</p>
      ) : null}
      <div className={styles.actions}>
        {(['codex', 'claude'] as const)
          .filter((provider) => !profiles.some((item) => item.id === provider))
          .map((provider) => (
            <Button
              key={provider}
              onClick={() => {
                const profile: ExternalProfile = {
                  id: provider,
                  provider,
                  name: provider === 'codex' ? 'Codex' : 'Claude Code',
                  command: provider,
                  enabled: true,
                };
                void props.port
                  .upsert(profile)
                  .then(() => setProfiles((items) => [...items, profile]))
                  .catch((failure: unknown) => setError(String(failure)));
              }}
            >
              恢复 {provider === 'codex' ? 'Codex' : 'Claude Code'} 档案
            </Button>
          ))}
      </div>
      <p>
        直接 @ 发送即授予本次任务执行权限。外部程序通过自身工具操作，项目目录与 Git
        工作树不构成强制沙箱。
      </p>
    </section>
  );
}

function ProfileCard(props: {
  profile: ExternalProfile;
  port: ExternalAgentPort;
  onRemove: () => void;
}) {
  const [profile, setProfile] = useState(props.profile);
  const [availability, setAvailability] = useState<Availability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await action();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  const guide =
    profile.provider === 'codex'
      ? 'https://developers.openai.com/codex/cli'
      : 'https://code.claude.com/docs/en/quickstart';
  return (
    <article className={styles.card}>
      <header className={styles.actions}>
        <h3>{profile.name}</h3>
        <span role="status">
          {availability ? AVAILABILITY_LABELS[availability.state] : '尚未检查'}{' '}
          {availability?.version}
        </span>
      </header>
      <label className={styles.field}>
        程序路径
        <Input
          aria-label={`${profile.name} 程序路径`}
          value={profile.command}
          onChange={(event) => setProfile({ ...profile, command: event.target.value })}
        />
      </label>
      <label className={styles.field}>
        模型（可选）
        <Input
          aria-label={`${profile.name} 模型`}
          placeholder="使用 CLI 默认模型"
          value={profile.model ?? ''}
          onChange={(event) => {
            const next = { ...profile };
            delete next.model;
            setProfile(event.target.value ? { ...next, model: event.target.value } : next);
          }}
        />
      </label>
      <label className={styles.actions}>
        <span>启用此 Agent</span>
        <Switch
          aria-label={`启用 ${profile.name}`}
          checked={profile.enabled}
          onChange={(enabled) => setProfile({ ...profile, enabled })}
        />
      </label>
      <p>模型留空时使用 CLI 配置。遇到模型不兼容错误，请指定兼容模型或更新程序后重试。</p>
      {availability?.detail ? <p>{availability.detail}</p> : null}
      {error ? <Alert type="error" title={error} /> : null}
      {saved ? <p role="status">配置已保存，将用于新建任务。</p> : null}
      <div className={styles.actions}>
        <a href={guide} target="_blank" rel="noreferrer">
          安装与登录指引
        </a>
        <Button
          aria-label={`检查 ${profile.name} 状态`}
          loading={busy}
          icon={<RefreshCw size={14} />}
          onClick={() =>
            void perform(async () => {
              await props.port.upsert(profile);
              setAvailability(await props.port.check(profile.id));
            })
          }
        >
          检查状态
        </Button>
        <Button
          type="primary"
          aria-label={`保存 ${profile.name} 配置`}
          disabled={!profile.command.trim()}
          loading={busy}
          onClick={() =>
            void perform(async () => {
              await props.port.upsert(profile);
              setSaved(true);
            })
          }
        >
          保存配置
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await props.port.remove(profile.id);
              props.onRemove();
            })
          }
        >
          移除档案
        </Button>
      </div>
    </article>
  );
}
