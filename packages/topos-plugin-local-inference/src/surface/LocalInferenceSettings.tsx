import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Progress } from 'antd';
import {
  ActionButton,
  DangerConfirmation,
  EditorDialog,
  SettingsGroup,
  SettingsRow,
  TextField,
} from '@topos/ui/v6.js';
import {
  InferenceController,
  type InferencePort,
  type LocalModel,
  type PullJob,
} from './inference-controller.js';
import './settings.css';
export function LocalInferenceSettings({ client }: { client: InferencePort }) {
  const controller = useMemo(() => new InferenceController(client), [client]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    void controller.read();
    return () => controller.dispose();
  }, [controller]);
  usePullStatus(controller, state.job);
  return (
    <div className="inference-settings">
      <header className="inference-toolbar">
        <h2>Ollama</h2>
        <span>{state.models ? '已连接本机服务' : '连接尚未验证'}</span>
      </header>
      {state.error ? (
        <div role="alert">
          <p>{state.error}</p>
          <ActionButton disabled={state.pending} onClick={() => void controller.read()}>
            重新读取配置
          </ActionButton>
        </div>
      ) : null}
      {!state.config && !state.error ? <p role="status">正在读取本机配置…</p> : null}
      <ConnectionPanel controller={controller} />
      <ModelsPanel models={state.models} controller={controller} />
      <PullPanel controller={controller} />
      <p className="inference-note">
        仅管理您已安装的本机服务，不安装服务程序。模型列表不代表已配置为对话来源；请在模型来源中添加对应连接后使用。收藏仍在模型来源的「全部来源」中管理。
      </p>
    </div>
  );
}
function usePullStatus(controller: InferenceController, job: PullJob | undefined) {
  useEffect(() => {
    if (job?.phase === 'completed') {
      void controller.probe();
    }
    if (job?.phase !== 'pulling') {
      return undefined;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await controller.status();
      if (active) {
        timer = setTimeout(() => void poll(), 750);
      }
    };
    timer = setTimeout(() => void poll(), 750);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [controller, job?.operationId, job?.phase]);
}
function ConnectionPanel({ controller }: { controller: InferenceController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [endpoint, setEndpoint] = useState('');
  useEffect(() => setEndpoint(state.config?.endpoint ?? ''), [state.config]);
  const busy = state.pending || state.job?.phase === 'pulling';
  return (
    <SettingsGroup title="连接设置">
      <SettingsRow title="服务地址" description="仅接受本机 HTTP 根地址，保存后需显式检查连接。">
        <TextField
          label="本机服务地址"
          value={endpoint}
          disabled={busy}
          placeholder="http://127.0.0.1:11434"
          onChange={(event) => setEndpoint(event.target.value)}
        />
      </SettingsRow>
      <div className="inference-toolbar">
        <ActionButton
          disabled={busy || !state.config || !endpoint.trim()}
          onClick={() => void controller.configure(endpoint.trim())}
        >
          保存地址
        </ActionButton>
        <ActionButton
          disabled={state.pending || !state.config?.endpoint}
          onClick={() => void controller.probe()}
        >
          检查连接
        </ActionButton>
      </div>
    </SettingsGroup>
  );
}
function ModelsPanel({
  models,
  controller,
}: {
  models: LocalModel[] | undefined;
  controller: InferenceController;
}) {
  const [removing, setRemoving] = useState<string>();
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return (
    <>
      <SettingsGroup title="已安装模型">
        {models === undefined ? <p>尚未读取模型。保存本机地址后，选择「检查连接」。</p> : null}
        {models?.length === 0 ? <p>此服务尚未安装模型。可在下方输入准确名称并拉取。</p> : null}
        {models?.map((model) => (
          <SettingsRow
            key={model.name}
            title={model.name}
            description={
              typeof model.size === 'number'
                ? `${(model.size / 1024 ** 3).toFixed(2)} GiB`
                : '大小未记录'
            }
          >
            <ActionButton
              disabled={state.pending || state.job?.phase === 'pulling'}
              onClick={() => setRemoving(model.name)}
            >
              移除
            </ActionButton>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <DangerConfirmation
        open={removing !== undefined}
        title="移除本机模型？"
        confirmLabel="确认移除"
        onClose={() => setRemoving(undefined)}
        onConfirm={async () => {
          if (!removing || !(await controller.remove(removing))) {
            throw new Error('REMOVE_NOT_CONFIRMED');
          }
        }}
      >
        <p>
          {removing} 将从当前本机服务移除。服务会重新检查占用状态；正在使用或状态未知时不能移除。
        </p>
      </DangerConfirmation>
    </>
  );
}
function PullPanel({ controller }: { controller: InferenceController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [model, setModel] = useState('');
  const [confirming, setConfirming] = useState(false);
  const job = state.job;
  const progress = job?.progress;
  const total = progress?.total;
  const completed = progress?.completed;
  const percent =
    typeof total === 'number' && total > 0 && typeof completed === 'number'
      ? Math.min(100, Math.max(0, Math.floor((completed / total) * 100)))
      : undefined;
  return (
    <SettingsGroup
      title="拉取模型"
      description="由本机服务从其配置的来源获取，可能需要网络并占用磁盘空间。"
    >
      <TextField
        label="拉取模型名称"
        value={model}
        disabled={state.pending || job?.phase === 'pulling'}
        onChange={(event) => setModel(event.target.value)}
      />
      <ActionButton
        disabled={
          !model.trim() || !state.config?.endpoint || state.pending || job?.phase === 'pulling'
        }
        onClick={() => setConfirming(true)}
      >
        拉取模型
      </ActionButton>
      {job ? (
        <div role="status">
          <p>
            {
              {
                pulling: '正在拉取',
                completed: '拉取完成',
                failed: '拉取失败，可重新发起',
                cancelled: '已取消拉取',
              }[job.phase]
            }
          </p>
          {percent === undefined ? null : (
            <Progress percent={percent} strokeColor="currentColor" status="normal" />
          )}
          {job.phase === 'pulling' ? (
            <ActionButton disabled={state.pending} onClick={() => void controller.cancel()}>
              取消拉取
            </ActionButton>
          ) : null}
        </div>
      ) : null}
      <EditorDialog
        open={confirming}
        title="确认拉取模型"
        submitLabel="确认拉取"
        onClose={() => setConfirming(false)}
        onSubmit={async () => {
          if (!(await controller.pull(model.trim()))) {
            throw new Error('PULL_NOT_STARTED');
          }
        }}
      >
        <p>将通过当前本机服务获取 {model}。请确认模型名称、来源授权与可用磁盘空间。</p>
      </EditorDialog>
    </SettingsGroup>
  );
}
