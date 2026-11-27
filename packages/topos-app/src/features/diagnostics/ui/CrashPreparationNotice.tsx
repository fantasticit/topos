import { useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import { Notice } from './SystemPrimitives.js';
export function CrashPreparationNotice(props: { visible: boolean; onPrepare(): void }) {
  const { port } = useSystemSettings();
  const state = useSystemResource<{ observedAt: number } | null>(
    'diagnostics.crash-preparation.read',
    {},
    props.visible && port !== undefined,
  );
  const [error, setError] = useState(false);
  const clear = async () => {
    try {
      await port?.request('diagnostics.crash-preparation.clear');
      await state.reload();
    } catch {
      setError(true);
    }
  };
  if (!state.data) {
    return null;
  }
  return (
    <Notice>
      检测到上次异常退出的本机标记。可以先准备报告再决定是否导出，没有自动上传。
      <ActionButton onClick={props.onPrepare}>准备诊断</ActionButton>
      <ActionButton onClick={() => void clear()}>清除提示</ActionButton>
      {error ? <span role="alert">清除未完成，请恢复连接后重试。</span> : null}
    </Notice>
  );
}
