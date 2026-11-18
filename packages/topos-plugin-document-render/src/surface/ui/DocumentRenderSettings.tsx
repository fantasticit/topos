import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
/**
 * 「文档渲染」配置二级页（`topos-office-render` design §十二 S-DR-02，v2 已确认初稿）。
 *
 * 两节：「LibreOffice」（状态块 + 下载页 + 重新检测）与「安装位置」（自定义路径，留空即自动查找）。
 * 页标题、返回与面包屑由平台的二级页框架画（`topos-plugin-config-subpage`），这里不画。
 *
 * 状态块问的是本插件自己的渲染器（与运行装配、卡片上的就绪自报同一个实例），判据只有那一处；
 * 状态由图标形状 + 文字表达，不只靠颜色。可用态只显示版本与落点，不给操作。
 *
 * Tab 顺序即 DOM 顺序：下载页 → 重新检测 → 路径输入 → 保存 → 清空。Esc 不归本页（平台裁决）。
 */
import { CheckCircle, WarningCircle } from '@phosphor-icons/react';
import { Button, Input } from '@topos/ui/controls.js';
import { useCallback, useEffect, useId, useState } from 'react';

import type {
  DocumentRenderSettingsView,
  ExecutablePathProblem,
  RenderStatusView,
  RenderUnavailableReason,
} from '../../settings.js';
import type { DocumentRenderSettingsPort } from '../settings-port.js';
import styles from './document-render-settings.module.css';

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly view: DocumentRenderSettingsView };

/**
 * 输入框下那一行。两个来源 × 两种问题，穷举成表：已保存的值有问题（渲染器不会改用别处），
 * 或这一次没存进去（原值不变）。
 */
const PROBLEM_LINES: Readonly<
  Record<'saved' | 'rejected', Readonly<Record<ExecutablePathProblem, string>>>
> = {
  saved: {
    'not-absolute':
      '已保存的路径不是完整路径，因此没有改用其他位置的 LibreOffice。请更正路径，或清空以恢复自动查找。',
    'not-executable':
      '已保存的路径不存在或不可执行，因此没有改用其他位置的 LibreOffice。请更正路径，或清空以恢复自动查找。',
  },
  rejected: {
    'not-absolute':
      '未保存：该路径不是完整路径。请填写 LibreOffice 可执行文件的完整路径，或清空以恢复自动查找。',
    'not-executable': '未保存：该路径不存在或不可执行。请更正路径，或清空以恢复自动查找。',
  },
};

interface ShownProblem {
  readonly problem: ExecutablePathProblem;
  readonly source: 'saved' | 'rejected';
}

function shownProblemOf(
  state: SaveState,
  saved: DocumentRenderSettingsView,
): ShownProblem | undefined {
  if (state.kind === 'rejected') {
    return { problem: state.problem, source: 'rejected' };
  }
  return saved.problem === undefined ? undefined : { problem: saved.problem, source: 'saved' };
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== ''
    ? error.message
    : '文档渲染的配置暂时无法读取。请稍后重试。';
}

export function DocumentRenderSettings(props: { readonly port: DocumentRenderSettingsPort }) {
  const { port } = props;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const load = useCallback(() => {
    setPhase({ kind: 'loading' });
    port.read().then(
      (view) => setPhase({ kind: 'ready', view }),
      (error: unknown) => setPhase({ kind: 'failed', message: messageOf(error) }),
    );
  }, [port]);
  useEffect(load, [load]);
  const update = useCallback(
    (view: DocumentRenderSettingsView) => setPhase({ kind: 'ready', view }),
    [],
  );

  return (
    <main className={styles.page} data-document-render-settings={phase.kind}>
      {phase.kind === 'loading' ? (
        <p className={styles.state} role="status">
          正在检测 LibreOffice…
        </p>
      ) : null}
      {phase.kind === 'failed' ? (
        <div className={styles.state} role="alert" data-document-render-settings-error="true">
          <p>{phase.message}</p>
          <Button onClick={load}>重试</Button>
        </div>
      ) : null}
      {phase.kind === 'ready' ? (
        <>
          <LibreOfficeSection port={port} view={phase.view} onChange={update} />
          <PathSection port={port} initial={phase.view} onSaved={update} />
        </>
      ) : null}
    </main>
  );
}

/** 不可用四类各自的标题；说明句除「未安装」「路径无效」外取渲染器给卡片的那句话。 */
const UNAVAILABLE_TITLES: Readonly<Record<RenderUnavailableReason, string>> = {
  'not-installed': '尚未找到 LibreOffice',
  'configured-invalid': '配置的 LibreOffice 路径不可用',
  'unsupported-version': 'LibreOffice 版本过低',
  'cannot-run': 'LibreOffice 无法启动',
};

function unavailableWhyOf(
  status: Extract<RenderStatusView, { readonly available: false }>,
  view: DocumentRenderSettingsView,
): string {
  if (status.reason === 'not-installed') {
    return `渲染文档需要本机安装 LibreOffice ${view.minimumVersion ?? ''} 或更高版本；未安装时，对话中无法渲染文档。`;
  }
  if (status.reason === 'configured-invalid' && view.problem !== undefined) {
    return '下方填写的路径不存在或不可执行，因此没有改用其他位置的 LibreOffice。';
  }
  return status.message;
}

function LibreOfficeSection(props: {
  readonly port: DocumentRenderSettingsPort;
  readonly view: DocumentRenderSettingsView;
  readonly onChange: (view: DocumentRenderSettingsView) => void;
}) {
  const headingId = useId();
  const { status } = props.view;
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        LibreOffice
      </h2>
      <p className={styles.hint}>Office 文档先由 LibreOffice 转换，再逐页渲染成图片。</p>
      {status === undefined ? null : (
        <StatusBlock
          status={status}
          view={props.view}
          port={props.port}
          onChange={props.onChange}
        />
      )}
    </section>
  );
}

function StatusBlock(props: {
  readonly status: RenderStatusView;
  readonly view: DocumentRenderSettingsView;
  readonly port: DocumentRenderSettingsPort;
  readonly onChange: (view: DocumentRenderSettingsView) => void;
}) {
  const { status } = props;
  if (status.available) {
    return (
      <div className={styles.status} data-document-render-status="available">
        <CheckCircle className={styles.glyphOk} size={20} weight="regular" aria-hidden="true" />
        <div className={styles.statusBody}>
          <p className={styles.what}>已找到 LibreOffice {status.version}</p>
          <p className={`${styles.why} ${styles.location}`}>{status.executable}</p>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.status} data-document-render-status={status.reason}>
      <WarningCircle className={styles.glyphWarn} size={20} weight="regular" aria-hidden="true" />
      <div className={styles.statusBody}>
        <p className={styles.what}>{UNAVAILABLE_TITLES[status.reason]}</p>
        <p className={styles.why}>{unavailableWhyOf(status, props.view)}</p>
        <NextSteps port={props.port} onChange={props.onChange} />
      </div>
    </div>
  );
}

function NextSteps(props: {
  readonly port: DocumentRenderSettingsPort;
  readonly onChange: (view: DocumentRenderSettingsView) => void;
}) {
  const [openFailed, setOpenFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState<string | undefined>(undefined);
  return (
    <>
      <div className={styles.actions}>
        <Button
          type="primary"
          data-document-render-download="true"
          onClick={() => {
            setOpenFailed(false);
            props.port.openDownloadPage().catch(() => setOpenFailed(true));
          }}
        >
          前往 LibreOffice 下载页
        </Button>
        <Button
          data-document-render-redetect="true"
          icon={
            <RefreshIcon waiting={checking}>
              <ArrowsClockwise size={14} />
            </RefreshIcon>
          }
          aria-busy={checking}
          aria-disabled={checking}
          onClick={() => {
            if (checking) {
              return;
            }
            setChecking(true);
            setCheckFailed(undefined);
            props.port.redetect().then(
              (view) => {
                setChecking(false);
                props.onChange(view);
              },
              (error: unknown) => {
                setChecking(false);
                setCheckFailed(messageOf(error));
              },
            );
          }}
        >
          重新检测
        </Button>
        <span className={styles.note}>安装完成后无需重启应用。</span>
      </div>
      {openFailed ? (
        <p className={styles.error} role="alert" data-document-render-download-failed="true">
          系统浏览器当前无法打开。请在浏览器中访问 LibreOffice 官网的下载页面。
        </p>
      ) : null}
      {checkFailed === undefined ? null : (
        <p className={styles.error} role="alert" data-document-render-redetect-failed="true">
          {checkFailed}
        </p>
      )}
    </>
  );
}

type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'rejected'; readonly problem: ExecutablePathProblem }
  | { readonly kind: 'failed'; readonly message: string };

function PathSection(props: {
  readonly port: DocumentRenderSettingsPort;
  readonly initial: DocumentRenderSettingsView;
  readonly onSaved: (view: DocumentRenderSettingsView) => void;
}) {
  const headingId = useId();
  const inputId = useId();
  const errorId = useId();
  const [saved, setSaved] = useState(props.initial);
  const [draft, setDraft] = useState(props.initial.executablePath ?? '');
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const savedText = saved.executablePath ?? '';
  const problem = shownProblemOf(state, saved);

  const submit = (value: string | null) => {
    setState({ kind: 'saving' });
    props.port.save(value).then(
      (result) => {
        setSaved(result);
        props.onSaved(result);
        if (result.rejected === undefined) {
          setDraft(result.executablePath ?? '');
          setState({ kind: 'saved' });
        } else {
          setState({ kind: 'rejected', problem: result.rejected });
        }
      },
      (error: unknown) => setState({ kind: 'failed', message: messageOf(error) }),
    );
  };

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        安装位置
      </h2>
      <div className={styles.field}>
        <div>
          <label htmlFor={inputId} className={styles.label}>
            LibreOffice 路径
          </label>
          <p className={styles.hint}>
            留空时自动查找常见安装位置。仅当 LibreOffice 安装在其他位置时填写。
          </p>
        </div>
        <div className={styles.control}>
          <Input
            id={inputId}
            className={styles.input}
            value={draft}
            placeholder="自动查找"
            spellCheck={false}
            autoComplete="off"
            status={problem === undefined ? '' : 'warning'}
            aria-invalid={problem !== undefined}
            {...(problem === undefined ? {} : { 'aria-describedby': errorId })}
            data-document-render-path="true"
            onChange={(event) => {
              setDraft(event.target.value);
              if (state.kind !== 'saving') {
                setState({ kind: 'idle' });
              }
            }}
          />
          {problem === undefined ? null : (
            <p
              id={errorId}
              className={styles.error}
              data-document-render-path-problem={problem.problem}
              data-document-render-path-problem-source={problem.source}
            >
              {PROBLEM_LINES[problem.source][problem.problem]}
            </p>
          )}
        </div>
      </div>
      <div className={styles.buttons}>
        <WaitButton
          type="primary"
          data-document-render-save="true"
          waiting={state.kind === 'saving'}
          disabled={draft.trim() === savedText}
          onClick={() => submit(draft)}
        >
          保存
        </WaitButton>
        <Button
          data-document-render-clear="true"
          disabled={state.kind === 'saving' || (savedText === '' && draft === '')}
          onClick={() => {
            setDraft('');
            submit(null);
          }}
        >
          清空
        </Button>
        {state.kind === 'saved' ? (
          <span className={styles.note} role="status" data-document-render-saved="true">
            已保存，无需重启应用。
          </span>
        ) : null}
      </div>
      {state.kind === 'failed' ? (
        <p className={styles.error} role="alert" data-document-render-save-failed="true">
          {state.message}
        </p>
      ) : null}
    </section>
  );
}
