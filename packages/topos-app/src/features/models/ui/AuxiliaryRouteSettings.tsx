import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';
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
  const [readAttempt, setReadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [requestId, setRequestId] = useState<string>();
  useEffect(() => {
    let current = true;
    if (props.visible) {
      setError('');
      setRoute(undefined);
      void run?.('auxiliary.route.get', { purpose: props.purpose }).then(
        (value) => {
          if (current) {
            setRoute(value as Route);
          }
        },
        () => {
          if (current) {
            setError('未能读取辅助模型配置，请重新读取后重试。');
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [props.visible, props.purpose, run, readAttempt]);
  const save = async (value: Route['value']) => {
    setBusy(true);
    setError('');
    try {
      const next = await port.run?.('auxiliary.route.set', {
        purpose: props.purpose,
        expectedRevision: route!.revision,
        value,
      });
      if (!next) {
        throw new Error('辅助模型配置未返回。');
      }
      setRoute(next as Route);
      setStatus('');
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
        setStatus('检查失败');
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
        isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS) &&
        !model.interactiveOnly &&
        !port.channels.some(
          (channel) => channel.id === model.channelId && channel.protocol === 'local-client',
        ),
    )
    .map((model) => ({ value: model.id, label: model.displayName }));
  const unavailable = !route || busy || !run || options.length === 0;
  const validSelection = options.some((one) => one.value === route?.value.profileIds[0]);
  let checkDescription = '执行一次真实低成本请求，产生独立用量。';
  if (options.length === 0) {
    checkDescription = '请先添加可用模型。';
  } else if (!request.session?.ref.sessionId) {
    checkDescription = '请先打开一个任务，再执行真实连接检查。';
  } else if (!route?.value.enabled || !validSelection) {
    checkDescription = '请先启用此用途并选择可用模型。';
  }
  let enableDescription = '保存此选项不会立即发起模型请求。';
  if (!run) {
    enableDescription = '后台服务尚未连接，请恢复连接。';
  } else if (!route) {
    enableDescription = error || '正在读取用途配置…';
  } else if (options.length === 0) {
    enableDescription = '请先添加支持此用途的远端模型；本机客户端模型不支持辅助用途。';
  }
  return (
    <SettingsGroup
      id={props.purpose}
      title={title}
      description={
        props.purpose === 'title-generation'
          ? '首轮对话完成后自动生成任务标题，保留您手动设置的名称。'
          : '根据当前会话历史，在空输入框中显示下一步建议；按 Tab 填入草稿，不自动发送。'
      }
    >
      <SettingsRow title={t('启用')} description={enableDescription}>
        <Switch
          aria-label={`启用${title}`}
          checked={route?.value.enabled ?? false}
          disabled={unavailable}
          onChange={(enabled) => void save({ ...route!.value, enabled })}
        />
      </SettingsRow>
      <SettingsRow
        title={t('用途模型')}
        description="选择后自动保存；启用后用于此项功能，不改变对话模型。"
      >
        <Select
          placeholder="选择模型"
          aria-label={`${title}模型`}
          style={{ width: 280, maxWidth: '100%' }}
          value={route?.value.profileIds[0] ?? null}
          options={options}
          disabled={unavailable}
          onChange={(profileId: string) => void save({ ...route!.value, profileIds: [profileId] })}
        />
      </SettingsRow>
      <SettingsRow title="连接状态" description={checkDescription}>
        <Button
          disabled={
            unavailable ||
            !route?.value.enabled ||
            !validSelection ||
            !request.session?.ref.sessionId
          }
          onClick={() => void check()}
        >
          检查连接
        </Button>
        {error ? <p role="alert">{error}</p> : null}
        {error && run && !busy ? (
          <Button onClick={() => setReadAttempt((value) => value + 1)}>重新读取</Button>
        ) : null}
        <p role="status">{status || '未检查'}</p>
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
