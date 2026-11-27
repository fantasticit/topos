import { useState } from 'react';
import { Button, Input, InputNumber, Switch } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  object,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
import styles from './workbench.module.css';
interface Probe {
  available: boolean;
  document: { revision: number; value: { enabled: boolean } } | null;
}
export function CodeIntelligence({ client, workspaceId }: Scope) {
  const data = useResource(
    async () => (await client.callControl('code-intelligence.probe', { workspaceId })) as Probe,
    [client, workspaceId],
  );
  const [file, setFile] = useState('');
  const [line, setLine] = useState(1);
  const [offset, setOffset] = useState(1);
  const [result, setResult] = useState('');
  const operation = useOperation();
  return (
    <>
      <Feedback error={data.error || operation.error} loading={data.loading} retry={data.reload} />
      <SettingsGroup
        title="TypeScript 语言服务"
        description="仅使用当前工作区已安装的服务，不下载工具链。"
      >
        <SettingsRow
          title="启用代码智能"
          description={
            data.value?.available
              ? '已发现本机服务。'
              : '服务不可用，请在项目安装 TypeScript 并检查本机执行授权。'
          }
        >
          <Switch
            aria-label="启用代码智能"
            checked={data.value?.document?.value.enabled ?? false}
            disabled={!data.value?.available || operation.pending}
            onChange={(enabled) =>
              void operation.run(async () => {
                await client.callControl('code-intelligence.configure', {
                  workspaceId,
                  enabled,
                  expectedRevision: data.value?.document?.revision ?? 0,
                });
                data.reload();
              })
            }
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="查询类型信息">
        <Input
          aria-label="文件相对路径"
          placeholder="工作区内文件相对路径"
          value={file}
          onChange={(event) => setFile(event.target.value)}
        />
        <SettingsRow title="行">
          <InputNumber
            aria-label="行"
            min={1}
            value={line}
            onChange={(value) => setLine(value ?? 1)}
          />
        </SettingsRow>
        <SettingsRow title="列">
          <InputNumber
            aria-label="列"
            min={1}
            value={offset}
            onChange={(value) => setOffset(value ?? 1)}
          />
        </SettingsRow>
        <Button
          disabled={!file || !data.value?.document?.value.enabled || operation.pending}
          onClick={() =>
            void operation.run(async () => {
              const value = await client.callControl('code-intelligence.quick-info', {
                workspaceId,
                path: file,
                line,
                offset,
              });
              const result = object(value);
              setResult(
                [result.displayString, result.documentation]
                  .filter((one) => typeof one === 'string')
                  .join('\n\n') || '该位置没有类型说明。',
              );
            })
          }
        >
          查询类型
        </Button>
        {result ? <pre className={styles.output}>{result}</pre> : null}
      </SettingsGroup>
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('code-intelligence', CodeIntelligence, element, client, false);
