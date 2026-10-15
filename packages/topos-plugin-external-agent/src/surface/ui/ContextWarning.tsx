import { useEffect, useState } from 'react';
import { Alert } from 'antd';
import type { ExternalAgentPort } from '../model/types.js';
import type { ContextPolicy, ExternalObservation } from '../model/monitor.js';
import { contextWarning } from '../model/context-warning.js';

export function ContextWarning(props: {
  port: ExternalAgentPort;
  observation: ExternalObservation | undefined;
}) {
  const [policy, setPolicy] = useState<ContextPolicy>();
  useEffect(() => {
    let active = true;
    void props.port
      .list()
      .then((catalog) => {
        if (active) {
          setPolicy(catalog.continuation);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [props.port]);
  const warning = contextWarning(props.observation, policy);
  if (!warning) {
    return null;
  }
  return (
    <Alert
      type="warning"
      title={
        warning === 'context'
          ? '上下文占用已达到提醒阈值。自动续接会在安全轮次边界执行。'
          : '最近模型输入量已达到提醒阈值。这是近似依据，实际窗口占用未提供。'
      }
    />
  );
}
