import { useEffect, useState } from 'react';
import { Alert, Spin } from 'antd';
import type { ExternalAgentCatalog, ExternalAgentPort } from '../model/types.js';
import { ContextPolicyForm } from './ContextPolicyForm.js';
import { IncrementalContextSetting } from './IncrementalContextSetting.js';
import styles from './monitor.module.css';

export function AgentConversationSettings({ port }: { port: ExternalAgentPort }) {
  const [catalog, setCatalog] = useState<ExternalAgentCatalog>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void port
      .list()
      .then((value) => {
        if (active) {
          setCatalog(value);
        }
      })
      .catch((failure: unknown) => {
        if (active) {
          setError(String(failure));
        }
      });
    return () => {
      active = false;
    };
  }, [port]);
  if (error) {
    return <Alert type="error" title={error} />;
  }
  if (!catalog) {
    return <Spin aria-label="加载对话设置" />;
  }
  return (
    <div className={styles.settings}>
      <p className={styles.muted}>
        适用于本机配置的外部运行时。设置在后续轮次生效，不中断正在执行的任务。
      </p>
      {catalog.continuation ? (
        <ContextPolicyForm policy={catalog.continuation} port={port} />
      ) : null}
      {catalog.incrementalContext === undefined ? null : (
        <IncrementalContextSetting enabled={catalog.incrementalContext} port={port} />
      )}
    </div>
  );
}
