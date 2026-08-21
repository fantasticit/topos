import { useState } from 'react';
import { Button, Modal } from 'antd';
import { X } from 'lucide-react';

import type { Appearance } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import type { ListedModel } from './live-state.js';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import type { ReplaySessionRef } from './ReplayCenter.js';
import { ModelCenter } from './ModelCenter.js';
import { UserCenter } from './UserCenter.js';
import { ThemeCenter } from './ThemeCenter.js';
import { ProfileCenter } from './ProfileCenter.js';
import { DiagnosticsCenter } from './DiagnosticsCenter.js';
import type { DoctorReport, StatsOverview } from './observability-commands.js';
import type { RunRecord } from './run-ledger.js';
import { NATIVE_SKIN, type SkinManifest } from './skin.js';
import nav from './nav-item.module.css';
import styles from './app-settings.module.css';

type SettingsPane = 'appearance' | 'model' | 'user' | 'profile' | 'diagnostics';

/** 每一格的标题。**一处定义**：导航按钮与右侧表头各写一遍必然漂移。 */
const PANE_TITLES: Readonly<Record<SettingsPane, string>> = {
  appearance: '外观',
  model: '模型',
  user: '称呼',
  profile: '资料',
  diagnostics: '诊断',
};

export function AppSettings(props: {
  scheme: AppState['scheme'];
  font?: Appearance['font'];
  typeSize?: Appearance['typeSize'];
  skin?: SkinManifest;
  skins?: readonly SkinManifest[];
  dispatch: (action: AppAction) => void;
  models?: readonly ListedModel[];
  /** 这一刻在用的那个模型档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  lastError?: string;
  onSaveModel?: (draft: Record<string, unknown>) => void;
  /** 当前指定给看图用的模型档案；`onPickVision` 不给即不摆那个入口。 */
  visionId?: string | null | undefined;
  onPickVision?: ((profileId: string | null) => void) | undefined;
  /** 当前指定给生图用的模型档案；`onPickImageGen` 不给即不摆那个入口。 */
  imageGenId?: string | null | undefined;
  onPickImageGen?: ((profileId: string | null) => void) | undefined;
  /**
   * 用户希望被怎么称呼，与保存它的口子。
   *
   * **`onSaveName` 不给就不摆这一格**：摆一个存不下去的输入框，比没有这一格糟得多。
   */
  displayName?: string | undefined;
  onSaveName?: ((displayName: string) => void) | undefined;
  /**
   * 去问一次使用统计。**不给就不摆「资料」那一格**——同上一条：摆一个永远转圈的
   * 页面，比没有那一格糟得多。没连上宿主时它本来就答不出任何数字。
   */
  onLoadStats?: (() => Promise<StatsOverview>) | undefined;
  /** 跑一遍环境自检。不给即不摆「诊断」那一格。 */
  onCheckDoctor?: (() => Promise<DoctorReport>) | undefined;
  /** 按 `runId` 取一次运行的明细。 */
  onInspectRun?: ((query: { sessionId: string; runId: string }) => Promise<RunDetail>) | undefined;
  /** 这个客户端见过的、没能好好收场的运行。 */
  failedRuns?: readonly RunRecord[] | undefined;
  /** 把一条会话摊成它的每一次运行。**不给就不摆诊断页那第四段**。 */
  onReplaySession?: ((query: { sessionId: string }) => Promise<SessionReplay>) | undefined;
  /** 回放那一段挑得出来的会话，按宿主给的顺序。 */
  replaySessions?: readonly ReplaySessionRef[] | undefined;
}) {
  const models = props.models ?? [];
  const [pane, setPane] = useState<SettingsPane>('appearance');
  /*
   * **摆得出来的那几格**。少了这张表，导航按钮与右侧内容各判各的可用性，
   * 而判歪的那一次形态是：按钮在、点进去一片空白。
   */
  const panes: readonly SettingsPane[] = [
    'appearance',
    'model',
    ...(props.onSaveName === undefined ? [] : (['user'] as const)),
    ...(props.onLoadStats === undefined ? [] : (['profile'] as const)),
    ...(props.onCheckDoctor === undefined || props.onInspectRun === undefined
      ? []
      : (['diagnostics'] as const)),
  ];
  return (
    <Modal
      open
      footer={null}
      closable={false}
      width={880}
      centered
      classNames={{ container: styles.shell ?? '' }}
      styles={{ container: { padding: 0, overflow: 'hidden' } }}
    >
      <div data-overlay="settings" className={styles.overlay}>
        <aside className={styles.nav}>
          {panes.map((item) => (
            <Button
              key={item}
              type="text"
              block
              className={nav.item ?? ''}
              data-settings-pane={item}
              data-active={String(pane === item)}
              onClick={() => {
                setPane(item);
              }}
            >
              {PANE_TITLES[item]}
            </Button>
          ))}
        </aside>
        <section className={styles.body}>
          {/*
           * 标题与关闭按钮**在滚动区外面**。此前它们和正文同住一块 `overflow-y: auto`
           * 里，于是内容一长，用户往下滚就再也够不着那枚关闭按钮了。
           */}
          <header className={styles.header} data-settings-header="true">
            <strong>{PANE_TITLES[pane]}</strong>
            <Button
              type="text"
              aria-label="关闭设置"
              data-close-settings="true"
              icon={<X size={16} />}
              onClick={() => {
                props.dispatch({ type: 'close-settings' });
              }}
            />
          </header>
          <div className={styles.content} data-settings-scroll="true">
            {pane === 'appearance' ? (
              <ThemeCenter
                scheme={props.scheme}
                font={props.font ?? 'ui-sans-serif, system-ui, sans-serif'}
                typeSize={props.typeSize ?? 15}
                skin={props.skin ?? NATIVE_SKIN}
                skins={props.skins ?? []}
                dispatch={props.dispatch}
              />
            ) : null}
            {pane === 'model' ? (
              <ModelCenter
                models={models}
                {...(props.currentModelId === undefined
                  ? {}
                  : { currentModelId: props.currentModelId })}
                {...(props.onSaveModel === undefined ? {} : { onSaveModel: props.onSaveModel })}
                {...(props.visionId === undefined ? {} : { visionId: props.visionId })}
                {...(props.onPickVision === undefined ? {} : { onPickVision: props.onPickVision })}
                {...(props.imageGenId === undefined ? {} : { imageGenId: props.imageGenId })}
                {...(props.onPickImageGen === undefined
                  ? {}
                  : { onPickImageGen: props.onPickImageGen })}
              />
            ) : null}
            {pane === 'user' && props.onSaveName !== undefined ? (
              <UserCenter
                {...(props.displayName === undefined ? {} : { displayName: props.displayName })}
                onSaveName={props.onSaveName}
              />
            ) : null}
            {pane === 'profile' && props.onLoadStats !== undefined ? (
              <ProfileCenter onLoad={props.onLoadStats} />
            ) : null}
            {pane === 'diagnostics' &&
            props.onCheckDoctor !== undefined &&
            props.onInspectRun !== undefined ? (
              <DiagnosticsCenter
                onCheck={props.onCheckDoctor}
                onInspect={props.onInspectRun}
                failedRuns={props.failedRuns ?? []}
                sessions={props.replaySessions ?? []}
                {...(props.onReplaySession === undefined
                  ? {}
                  : { onReplay: props.onReplaySession })}
              />
            ) : null}
          </div>
        </section>
      </div>
    </Modal>
  );
}
