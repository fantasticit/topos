import { useCallback } from 'react';
import { RestartReadinessNotice } from '@/shared/ui/RestartReadinessNotice.js';
import { ActionButton, EditorDialog, SettingsGroup, SettingsRow, TextField } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PluginInstallFlow } from '@/features/capabilities/model/plugin-install-flow.js';
import type {
  PluginManagementBridge,
  PluginInstallReceipt,
  PluginPackageAction,
  PluginInstallPreview,
} from '@/features/capabilities/model/plugin-management.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import { PluginDeclarations } from './PluginDeclarations.js';
import styles from './plugin-management.module.css';

export function installationPhaseLabel(phase: PluginInstallReceipt['phase']): string {
  return {
    inspecting: '检查尚未完成',
    'preview-ready': '等待确认',
    queued: '等待本机维护，可撤销此操作',
    superseded: '此操作已由较新的操作替代',
    removed: '已卸载，重新打开应用后生效',
    prepared: '安装等待恢复，请关闭应用后重新打开',
    committed: '安装完成，重新打开应用后生效',
    cancelled: '已取消安装',
    rejected: '安装未通过检查，请重新选择目录',
    'rolled-back': '未完成的安装已回退，可重新检查',
    'recovery-required': '安装需要恢复，请保留原目录并重新打开应用',
  }[phase];
}
export function PluginInstallDialog(props: {
  readonly bridge: PluginManagementBridge;
  readonly onClose: () => void;
  readonly onChanged: () => void;
  readonly action?: PluginPackageAction | undefined;
  readonly target?: string | undefined;
  readonly initialPreview?: PluginInstallPreview | undefined;
  readonly dependencyTitles?: ReadonlyMap<string, string> | undefined;
}) {
  const { bridge } = props;
  const readReadiness = useCallback(() => bridge.call('desktop.restart.readiness', {}), [bridge]);
  const pick = useFolderPickerWithError();
  const flow = useMemo(() => new PluginInstallFlow(props.bridge), [props.bridge]);
  const lifecycle = useMemo(() => ({ active: true, owner: flow }), [flow]);
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const [picking, setPicking] = useState(false);
  const [source, setSource] = useState('');
  const action = props.action ?? props.initialPreview?.action ?? 'install';
  const label = { install: '安装', upgrade: '更新', uninstall: '卸载', restore: '恢复' }[action];
  const [pickFailed, setPickFailed] = useState(false);
  useEffect(() => {
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
      if (flow.getSnapshot().phase !== 'result') {
        void flow.cancel();
      }
    };
  }, [flow, lifecycle]);
  useEffect(() => {
    if (props.initialPreview) {
      flow.adopt(props.initialPreview);
    } else if (props.target) {
      void flow.inspect(props.target, action);
    }
  }, [flow, props.initialPreview, props.target, action]);
  const choose = async () => {
    if (pick === undefined || picking) {
      return;
    }
    setPicking(true);
    setPickFailed(false);
    try {
      const source = await pick();
      if (source !== undefined && lifecycle.active) {
        await flow.inspect(source, action);
      }
    } catch {
      setPickFailed(true);
    } finally {
      setPicking(false);
    }
  };
  const close = async () => {
    await flow.cancel();
    if (flow.getSnapshot().phase === 'idle') {
      props.onClose();
    }
  };
  const busy = state.phase === 'confirming' || state.phase === 'cancelling';
  const preview = state.preview;
  const choosing = state.phase === 'idle' || state.phase === 'error';
  if ((state.phase === 'preview' || state.phase === 'confirming') && preview !== undefined) {
    return (
      <EditorDialog
        open
        title={`${label}插件`}
        onClose={() => {
          if (flow.getSnapshot().phase === 'preview') {
            void close();
          }
        }}
        submitLabel={`确认${label}`}
        disabled={!preview.canInstall}
        onSubmit={async () => {
          await flow.confirm();
          if (
            ['committed', 'queued', 'removed'].includes(flow.getSnapshot().receipt?.phase ?? '')
          ) {
            props.onChanged();
          }
          // 结果必须留在本层显示，不能让编辑原语提前关闭。
          if (flow.getSnapshot().phase === 'uncertain') {
            throw new Error('INSTALL_UNCERTAIN');
          }
        }}
      >
        <div className={styles.form}>
          <div>
            <h3>{preview.title}</h3>
            <p>本机内容 · {preview.version}</p>
          </div>
          <SettingsGroup title="安装范围">
            <SettingsRow
              title="当前数据目录的全部工作区"
              description={`重新打开应用后生效 · ${preview.defaultEnabled ? '默认启用' : '默认停用'}`}
            >
              {null}
            </SettingsRow>
          </SettingsGroup>
          <PluginDeclarations value={preview.declarations} />
          <SettingsGroup title="依赖与检查">
            <SettingsRow
              title={
                preview.dependencies.length === 0
                  ? '未声明插件依赖'
                  : `声明 ${preview.dependencies.length} 项依赖`
              }
            >
              {null}
            </SettingsRow>
            {preview.dependencies.map((dependency) => (
              <SettingsRow
                key={dependency.id}
                title={props.dependencyTitles?.get(dependency.id) ?? '尚未装配的依赖'}
                description={`${dependency.required ? '必需' : '可选'} · ${dependency.range}`}
              >
                {null}
              </SettingsRow>
            ))}
            {preview.issues.map((_issue, index) => (
              <SettingsRow
                key={`issue-${index}`}
                title="需要处理"
                description="此项未通过兼容性或依赖检查，请使用与当前应用及已安装插件兼容的本机发行内容。"
              >
                {null}
              </SettingsRow>
            ))}
            {preview.optionalIssues.map((_issue, index) => (
              <SettingsRow
                key={`optional-${index}`}
                title="部分能力受限"
                description="缺少兼容的可选依赖，部分能力将不可用。"
              >
                {null}
              </SettingsRow>
            ))}
          </SettingsGroup>
          <p>
            操作仅使用已检查的本机内容。更新和卸载等待维护条件满足后生效；卸载不会删除插件数据。
          </p>
          <code className={styles.digest}>{preview.digest}</code>
        </div>
      </EditorDialog>
    );
  }
  return (
    <AppModal
      open
      title={`${label}本机插件`}
      onCancel={() => {
        if (!busy) {
          void close();
        }
      }}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: false }}
      footer={null}
    >
      <div className={styles.form}>
        <RestartReadinessNotice
          active={state.receipt?.phase === 'committed'}
          read={readReadiness}
        />
        {choosing && props.target ? (
          <ActionButton onClick={() => void flow.inspect(props.target!, action)}>
            重新检查
          </ActionButton>
        ) : null}
        {choosing && !props.target ? (
          <>
            <p>选择已构建的插件目录，或输入本机 ZIP 包的完整路径。不会下载依赖或执行安装脚本。</p>
            <TextField
              label="插件目录或 ZIP 包路径"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
            <ActionButton
              disabled={!source.trim() || picking}
              onClick={() => void flow.inspect(source.trim(), action)}
            >
              检查本机内容
            </ActionButton>
            <ActionButton
              disabled={pick === undefined || picking}
              loading={picking}
              onClick={() => void choose()}
            >
              选择插件目录
            </ActionButton>
            {pick === undefined ? <p role="status">当前环境无法选择目录，请使用桌面端。</p> : null}
          </>
        ) : null}
        {pickFailed || state.phase === 'error' ? (
          <p role="alert">无法完成检查。请确认本机内容可读、完整，且当前用户有权维护该内容。</p>
        ) : null}
        {state.phase === 'inspecting' ? <p role="status">正在检查插件内容与依赖…</p> : null}
        {busy ? <p role="status">正在核对安装结果，请保留当前窗口…</p> : null}
        {state.phase === 'uncertain' ? (
          <>
            <p role="alert">尚未确认安装结果，请重新读取记录，避免重复安装。</p>
            <ActionButton onClick={() => void flow.reconcile()}>读取安装结果</ActionButton>
          </>
        ) : null}
        {state.receipt === undefined ? null : (
          <div role="status" data-install-phase={state.receipt.phase}>
            <h3>{state.receipt.title}</h3>
            <p>{installationPhaseLabel(state.receipt.phase)}</p>
          </div>
        )}
        <div className={styles.actions}>
          {state.receipt?.phase === 'queued' ? (
            <ActionButton onClick={props.onClose}>保留并关闭</ActionButton>
          ) : null}
          <ActionButton disabled={busy} onClick={() => void close()}>
            {state.phase === 'result' && state.receipt?.phase !== 'queued' ? '完成' : '撤销操作'}
          </ActionButton>
        </div>
      </div>
    </AppModal>
  );
}
