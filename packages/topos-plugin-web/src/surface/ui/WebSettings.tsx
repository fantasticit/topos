import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
/**
 * 「网页访问」配置二级页里本插件的两节（`openspec/changes/topos-web-config-ui` S-WEB-02 ～ 07，v1.1 已确认）。
 *
 * 页标题、返回、面包屑与上方「模型」一节由平台的二级页框架画（`topos-plugin-config-subpage`），这里不画。
 * 两节一次保存（同一个命名空间、一次写入）；任一项校验不过整页不落盘，状态行仍反映已保存的值，不预演未保存的输入。
 * 状态行在进入页面与本页保存成功后重读；上方「模型」一节保存后不自动重算（没有跨节通知的口子，已知口子）。
 *
 * Tab 顺序即 DOM 顺序：搜索端点 →（确认框）→ 代理地址 → 不经代理的地址 → fake-ip 开关 → 保存 → 放弃更改。
 */
import { Button } from '@topos/ui/controls.js';
import { useCallback, useEffect, useState } from 'react';

import type {
  WebSettingsForm,
  WebSettingsRejection,
  WebSettingsSaveResult,
} from '../../settings-contract.js';
import type { WebSettingsPort } from '../settings-port.js';
import { NetworkSection, SearchSection, type Draft } from './sections.js';
import styles from './web-settings.module.css';

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly view: WebSettingsSaveResult };

type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'rejected'; readonly rejection: WebSettingsRejection }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * 失败一律用固定的三段式句子；原始异常信息（可能是系统错误原文）最多放进括号里当原因，不当整句显示。
 */
function reasonOf(error: unknown): string {
  return error instanceof Error && error.message.trim() !== '' ? `（${error.message.trim()}）` : '';
}

const readFailed = (error: unknown) =>
  `网页访问的当前设置暂时无法读取${reasonOf(error)}。请稍后点击「重试」；如果仍然失败，请返回「插件」页检查该插件的状态。`;
const saveFailed = (error: unknown) =>
  `设置未保存。配置文件无法写入${reasonOf(error)}。请检查用户配置文件 config.json 的权限后重试。`;

export function draftOf(form: WebSettingsForm): Draft {
  return {
    endpoint: form.endpoint ?? '',
    allowOtherChannel: form.allowOtherChannel,
    proxy: form.proxy ?? '',
    noProxy: form.noProxy.join(', '),
    allowFakeIp: form.allowFakeIp,
  };
}

function blankToNull(text: string): string | null {
  return text.trim() === '' ? null : text.trim();
}

export function formOf(draft: Draft): WebSettingsForm {
  return {
    endpoint: blankToNull(draft.endpoint),
    allowOtherChannel: draft.allowOtherChannel,
    proxy: blankToNull(draft.proxy),
    noProxy: draft.noProxy.split(/[,，\s]+/u).filter((one) => one !== ''),
    allowFakeIp: draft.allowFakeIp,
  };
}

export function WebSettings(props: { readonly port: WebSettingsPort }) {
  const { port } = props;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const load = useCallback(() => {
    setPhase({ kind: 'loading' });
    port.read().then(
      (view) => setPhase({ kind: 'ready', view }),
      (error: unknown) => setPhase({ kind: 'failed', message: readFailed(error) }),
    );
  }, [port]);
  useEffect(load, [load]);

  return (
    <main className={styles.page} data-web-settings={phase.kind}>
      {phase.kind === 'loading' ? (
        <p className={styles.state} role="status">
          正在读取当前设置…
        </p>
      ) : null}
      {phase.kind === 'failed' ? (
        <div className={styles.state} role="alert" data-web-settings-error="true">
          <p>{phase.message}</p>
          <Button onClick={load}>重试</Button>
        </div>
      ) : null}
      {phase.kind === 'ready' ? <SettingsForm port={port} initial={phase.view} /> : null}
    </main>
  );
}

function SettingsForm(props: {
  readonly port: WebSettingsPort;
  readonly initial: WebSettingsSaveResult;
}) {
  const { port } = props;
  const [view, setView] = useState(props.initial);
  const [draft, setDraft] = useState(() => draftOf(props.initial.form));
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const [resetting, setResetting] = useState(false);
  const rejection = state.kind === 'rejected' ? state.rejection : {};
  const dirty = JSON.stringify(formOf(draft)) !== JSON.stringify(view.form);

  const edit = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (state.kind !== 'saving') {
      setState({ kind: 'idle' });
    }
  };

  const save = () => {
    setState({ kind: 'saving' });
    port.save(formOf(draft)).then(
      (result) => {
        setView(result);
        if (result.rejected === undefined) {
          setDraft(draftOf(result.form));
          setState({ kind: 'saved' });
        } else {
          setState({ kind: 'rejected', rejection: result.rejected });
        }
      },
      (error: unknown) => setState({ kind: 'failed', message: saveFailed(error) }),
    );
  };

  const resetProvider = () => {
    setResetting(true);
    port.resetProvider().then(
      (result) => {
        setResetting(false);
        setView(result);
      },
      (error: unknown) => {
        setResetting(false);
        setState({ kind: 'failed', message: saveFailed(error) });
      },
    );
  };

  return (
    <>
      <SearchSection
        view={view}
        draft={draft}
        rejection={rejection}
        onEdit={edit}
        onResetProvider={resetProvider}
        resetting={resetting}
      />
      <NetworkSection view={view} draft={draft} rejection={rejection} onEdit={edit} />
      <div className={styles.buttons}>
        <WaitButton
          type="primary"
          data-web-save="true"
          waiting={state.kind === 'saving'}
          disabled={!dirty}
          onClick={save}
        >
          保存
        </WaitButton>
        <Button
          data-web-discard="true"
          disabled={!dirty || state.kind === 'saving'}
          onClick={() => {
            setDraft(draftOf(view.form));
            setState({ kind: 'idle' });
          }}
        >
          放弃更改
        </Button>
        {state.kind === 'saved' ? (
          <span className={styles.note} role="status" data-web-saved="true">
            已保存。
          </span>
        ) : (
          <span className={styles.note}>
            保存「搜索服务」与「网络连接」两节；上方「模型」一节单独保存。
          </span>
        )}
      </div>
      {state.kind === 'failed' ? (
        <p className={styles.error} role="alert" data-web-save-failed="true">
          {state.message}
        </p>
      ) : null}
    </>
  );
}
