import { useCallback, useEffect, useRef, useState } from 'react';
import {
  errorMessage,
  modelSettingsOf,
  type ModelAction,
  type ModelSettings,
} from '../model/model-management.js';

/** 失活页不发请求；代际检查避免关闭、换端口后的迟到结果覆盖当前配置。 */
export function useModelSettings(run: ModelAction | undefined, visible = true) {
  const [settings, setSettings] = useState<ModelSettings>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const latestRun = useRef(run);
  latestRun.current = run;
  const reload = useCallback(async () => {
    if (run !== latestRun.current) {
      return;
    }
    const ticket = ++generation.current;
    setLoading(true);
    setError('');
    try {
      if (run === undefined) {
        throw new Error('后台服务未连接，请恢复连接后重试。');
      }
      const next = modelSettingsOf(await run('model.presentation.get', {}));
      if (ticket === generation.current) {
        setSettings(next);
      }
    } catch (cause) {
      if (ticket === generation.current) {
        setError(errorMessage(cause));
      }
    } finally {
      if (ticket === generation.current) {
        setLoading(false);
      }
    }
  }, [run]);
  useEffect(() => {
    if (visible) {
      void reload();
    }
    return () => {
      generation.current += 1;
    };
  }, [reload, visible]);
  const update = async (patch: Record<string, unknown>) => {
    if (run === undefined || settings === undefined) {
      throw new Error('模型配置尚未加载，请刷新后重试。');
    }
    const next = modelSettingsOf(
      await run('model.presentation.update', { ...patch, expectedRevision: settings.revision }),
    );
    if (run === latestRun.current) {
      setSettings(next);
    }
  };
  return { settings, loading, error, reload, update };
}
