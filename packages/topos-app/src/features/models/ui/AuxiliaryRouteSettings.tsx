import { t } from '@/shared/i18n/locale.js';
import { Button, Select, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { useScopedRequest } from '@/shared/ui/ScopedRequest.js';
interface Route {
  revision: number;
  value: { enabled: boolean; profileIds: string[] };
}
export function AuxiliaryRouteSettings({ visible }: { visible: boolean }) {
  return (
    <>
      {['title-generation', 'prompt-recommendation'].map((purpose) => (
        <RouteRow key={purpose} purpose={purpose} visible={visible} />
      ))}
    </>
  );
}
function RouteRow(props: { purpose: string; visible: boolean }) {
  const port = useModelSettingsPort();
  const request = useScopedRequest();
  const { run } = port;
  const [route, setRoute] = useState<Route>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [requestId, setRequestId] = useState<string>();
  useEffect(() => {
    let current = true;
    if (props.visible) {
      void run?.('auxiliary.route.get', { purpose: props.purpose }).then(
        (value) => {
          if (current) {
            setRoute(value as Route);
          }
        },
        () => {
          if (current) {
            setError('未能读取辅助模型配置，请重新打开设置后重试。');
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [props.visible, props.purpose, run]);
  const save = async (value: Route['value']) => {
    setBusy(true);
    setError('');
    try {
      const next = await port.run?.('auxiliary.route.set', {
        purpose: props.purpose,
        expectedRevision: route!.revision,
        value,
      });
      if (next) {
        setRoute(next as Route);
        setStatus('');
      }
    } catch {
      setError('配置未保存，请重新读取后重试。');
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    if (!request.session?.ref.sessionId) {
      return;
    }
    const id = crypto.randomUUID();
    setRequestId(id);
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = (await request.call('auxiliary.generate', {
        ...request.session.ref,
        purpose: props.purpose,
        requestId: id,
        healthCheck: true,
      })) as { status: string };
      if (request.active()) {
        setStatus(
          result.status === 'completed'
            ? '真实调用已完成，用量已记录。'
            : '调用状态待核对，不会自动重发。',
        );
      }
    } catch {
      if (request.active()) {
        setError('检查未完成，请核对模型来源后重试。');
      }
    } finally {
      if (request.active()) {
        setBusy(false);
        setRequestId(undefined);
      }
    }
  };
  const title = props.purpose === 'title-generation' ? t('任务标题') : t('下一步推荐');
  const options = port.models
    .filter(
      (model) =>
        !port.channels.some(
          (channel) => channel.id === model.channelId && channel.protocol === 'local-client',
        ),
    )
    .map((model) => ({ value: model.id, label: model.displayName }));
  return (
    <SettingsGroup
      id={props.purpose}
      title={title}
      description={
        props.purpose === 'title-generation'
          ? '仅在首轮完成后生成自动标题，不覆盖手动名称。'
          : '默认关闭；建议只填入草稿，不自动发送。'
      }
    >
      <SettingsRow title={t('启用')} description="保存此选项不会立即发起模型请求。">
        <Switch
          aria-label={`启用${title}`}
          checked={route?.value.enabled ?? false}
          disabled={!route || busy}
          onChange={(enabled) => void save({ ...route!.value, enabled })}
        />
      </SettingsRow>
      <SettingsRow
        title={t('用途模型')}
        description="按选择顺序保存，当前只调用首选；不自动故障转移。"
      >
        <Select
          mode="multiple"
          maxCount={3}
          aria-label={`${title}模型`}
          style={{ width: 280, maxWidth: '100%' }}
          value={route?.value.profileIds ?? []}
          options={options}
          disabled={!route || busy}
          onChange={(profileIds) => void save({ ...route!.value, profileIds })}
        />
      </SettingsRow>
      <SettingsRow
        title={t('检查连接')}
        description={
          request.session?.ref.sessionId
            ? '执行一次真实低成本请求，产生独立用量。'
            : '请先打开一个任务，再执行真实连接检查。'
        }
      >
        <Button
          disabled={busy || !route?.value.profileIds.length || !request.session?.ref.sessionId}
          onClick={() => void check()}
        >
          检查连接
        </Button>
        {error ? <p role="alert">{error}</p> : null}
        {status ? <p role="status">{status}</p> : null}
        {requestId ? (
          <Button
            onClick={() =>
              void request
                .call('auxiliary.cancel', { requestId })
                .then(() => setStatus('已请求取消。'))
            }
          >
            取消
          </Button>
        ) : null}
      </SettingsRow>
    </SettingsGroup>
  );
}
