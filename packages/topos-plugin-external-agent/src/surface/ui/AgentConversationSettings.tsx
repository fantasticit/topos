import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { useEffect, useState } from 'react';
import { OperationError } from './OperationError.js';
import type { ExternalAgentCatalog, ExternalAgentPort } from '../model/types.js';
import { ContextPolicyForm } from './ContextPolicyForm.js';
import { IncrementalContextSetting } from './IncrementalContextSetting.js';
import styles from './monitor.module.css';

export function AgentConversationSettings({ port }: { port: ExternalAgentPort }) {
  const [catalog, setCatalog] = useState<ExternalAgentCatalog>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setCatalog(undefined);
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
  }, [port, retry]);
  if (error) {
    return (
      <OperationError
        title="无法读取对话设置"
        error={error}
        guidance="尚未取得设置内容，请重新加载。此操作不会执行或重放任务。"
        retry={() => setRetry((value) => value + 1)}
      />
    );
  }
  if (!catalog) {
    return <WaitSkeleton label="正在读取对话设置" />;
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
