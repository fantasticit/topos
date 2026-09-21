import { useEffect, useState } from 'react';
import { Alert, Button, Input } from 'antd';
import { AppModal as Modal } from '@/shared/ui/AppOverlay.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { canPickFolderPath, pickFolderPath } from '@/platform/desktop/pick-folder.js';
import type {
  ExternalAgentPort,
  ExternalProfile,
  ExternalSelection,
  ExternalCheck,
} from '../model/types.js';
import { unavailableReason } from '../model/availability.js';
import styles from './external-agent.module.css';

export function NewEngineSession(props: {
  port: ExternalAgentPort | undefined;
  onCancel: () => void;
  onCreate: (engine: ExternalSelection | undefined, text: string) => Promise<void>;
}) {
  const [profiles, setProfiles] = useState<readonly ExternalProfile[]>([]);
  const [checks, setChecks] = useState<readonly ExternalCheck[]>([]);
  const [agent, setAgent] = useState('topos');
  const [project, setProject] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let disposed = false;
    void props.port
      ?.list()
      .then((catalog) => {
        if (!disposed) {
          setProfiles(catalog.profiles.filter((item) => item.enabled));
          setChecks(catalog.checks);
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
  const create = async () => {
    const reason = unavailableReason(checks.find((check) => check.profileId === agent));
    if (agent !== 'topos' && reason !== undefined) {
      setError(`所选程序${reason}。请在 Agent 运行时配置中处理后重新检查。`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await props.onCreate(
        agent === 'topos' ? undefined : { agent, project: project.trim() },
        text,
      );
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title="开始新的会话" onCancel={props.onCancel} footer={null} width={680}>
      <form
        className={styles.center}
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <label className={styles.field}>
          执行引擎
          <select
            autoFocus
            aria-label="执行引擎"
            value={agent}
            onChange={(event) => setAgent(event.target.value)}
          >
            <option value="topos">{BRAND_NAME}</option>
            {profiles.map((profile) => {
              const reason = unavailableReason(
                checks.find((check) => check.profileId === profile.id),
              );
              return (
                <option key={profile.id} value={profile.id} disabled={reason !== undefined}>
                  {profile.name}
                  {reason === undefined ? '' : ` · ${reason}`}
                </option>
              );
            })}
          </select>
        </label>
        {agent === 'topos' ? (
          <p>使用 {BRAND_NAME} 主模型与已启用的插件。</p>
        ) : (
          <>
            <p>复用本机 CLI 的登录状态和模型配置，无需配置 {BRAND_NAME} 主模型。</p>
            <label className={styles.field}>
              项目目录
              <div className={styles.actions}>
                <Input
                  aria-label="项目目录"
                  value={project}
                  onChange={(event) => setProject(event.target.value)}
                />
                {canPickFolderPath(window) ? (
                  <Button
                    onClick={() => {
                      void pickFolderPath(window)
                        .then((value) => {
                          if (value) {
                            setProject(value);
                          }
                        })
                        .catch((failure: unknown) => setError(String(failure)));
                    }}
                  >
                    选择目录
                  </Button>
                ) : null}
              </div>
            </label>
            <p>
              会话创建后引擎与目录固定。Git 项目从当前 HEAD
              创建独立工作树，不复制原目录未提交的修改；发送后仍需授权执行。
            </p>
          </>
        )}
        <label className={styles.field}>
          任务内容
          <Input.TextArea
            aria-label="任务内容"
            rows={4}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="可先创建会话，再输入任务"
          />
        </label>
        {error ? <Alert type="error" title={error} /> : null}
        <div className={styles.actions}>
          <Button onClick={props.onCancel}>返回</Button>
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={agent !== 'topos' && !project.trim()}
          >
            创建会话
          </Button>
        </div>
      </form>
    </Modal>
  );
}
