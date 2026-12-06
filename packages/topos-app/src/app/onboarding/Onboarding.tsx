import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { ActionButton } from '@topos/ui/v6.js';
import { Alert } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { ArrowRight, Check, Cpu, FolderOpen, Bot as Robot } from '@topos/ui/icons.js';
import { useState } from 'react';

import { ModelCenter, ModelSourcePicker } from '@/features/models/index.js';
import { workspaceIdFromName, workspaceIdFromPath } from '@/features/workspaces/model/index.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { canPickFolderPath, pickFolderPath } from '../../platform/desktop/pick-folder.js';
import {
  CORE_MODEL_PURPOSE_OPTIONS,
  type ModelPurposeOption,
} from '@/features/models/model/index.js';
import {
  ONBOARDING_STEPS,
  missingSteps,
  skippableOf,
  stepHintOf,
  stepTitleOf,
  type OnboardingStep,
} from './onboarding-steps.js';
import styles from './onboarding.module.css';

/**
 * 第一次打开时的引导。**它不持有"走到第几步"这个状态**——当前该问哪一步，由
 * `missingSteps` 从数据本身算出来。
 *
 * 这条是刻意的：填完称呼、建完工作区之后，数据变了，缺的那一项就消失了，屏幕自然
 * 往下走。用一个自己的 `index` 去推进的话，界面会出现"数据已经有了但引导还停在那一屏"
 * 与"跳过了但下次启动又从头问"两种对不上的状态，而它们都不会报错。
 *
 * **连"跳过"也不是本地状态**：它落进 `desktop/config.json` 的 `nameSkipped`
 * （见 `onboarding-steps.ts` 的说明）。放在 `useState` 里的那一版，用户点了跳过之后
 * 下次开机又是一整屏引导挡在前面，唯一出口还是「跳过」——永远如此。
 */
export function Onboarding(props: {
  onExit?: (() => void) | undefined;
  displayName?: string | undefined;
  nameSkipped?: boolean | undefined;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  modelChannels: readonly ListedModelChannel[];
  modelPurposeOptions?: readonly ModelPurposeOption[] | undefined;
  onSaveName: (displayName: string) => void;
  /** 「先跳过」。**要落盘**——它与"填了个名字"一样是用户的一次表态。 */
  onSkipName: () => void;
  onCreateWorkspace: (workspaceId: string, root?: string) => void;
  onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  lastError?: string | undefined;
  onDismissError?: (() => void) | undefined;
  /**
   * 有已启用插件在「模型」组提供设置格时给：退出引导并打开那一节。缺席即不提及（平台不认识
   * 任何插件，只看是否存在这样的设置格）。
   */
  onOpenPluginModelSources?: (() => void) | undefined;
}) {
  const skipped: readonly OnboardingStep[] = props.nameSkipped === true ? ['name'] : [];
  const step = missingSteps(props)[0];
  if (step === undefined) {
    return null;
  }
  /*
   * 引导页盖住整个窗口，工作栏此刻不在场。macOS 上标题栏已经铺进内容，不在这一层
   * 补一块可拖拽区的话，**第一次打开应用时窗口一处都拖不动**。Windows 的自绘窗控
   * 属于应用最外层，不再由任何业务页面重复渲染。
   * `data-tauri-drag-region` 只对命中的那个元素本身生效，所以卡片和按钮照常可点。
   */
  return (
    <section
      className={styles.screen}
      data-onboarding={step}
      data-tauri-drag-region
      role="dialog"
      aria-modal="true"
      aria-label="首次使用配置"
    >
      {props.onExit === undefined ? null : (
        <ActionButton className={styles.exit ?? ''} emphasis="tool" onClick={props.onExit}>
          退出引导
        </ActionButton>
      )}
      <div className={styles.card}>
        <Progress current={step} skipped={skipped} facts={props} />
        {props.lastError ? (
          <Alert
            type="error"
            showIcon
            closable
            title={props.lastError}
            {...(props.onDismissError === undefined ? {} : { onClose: props.onDismissError })}
            data-onboarding-error="true"
            data-host-error="true"
          />
        ) : null}
        <header className={styles.head}>
          <span className={styles.icon} data-tone={TONES[step]} aria-hidden="true">
            <StepIcon step={step} />
          </span>
          <h1 className={styles.title}>{stepTitleOf(step)}</h1>
          <p className={styles.hint}>{stepHintOf(step)}</p>
          {step === 'model' && props.onOpenPluginModelSources !== undefined ? (
            <p className={styles.also} data-onboarding-plugin-sources="true">
              <span>已安装的插件提供了其他模型来源。</span>
              <Button
                type="link"
                className={styles.alsoAction ?? ''}
                data-onboarding-plugin-sources-open="true"
                onClick={props.onOpenPluginModelSources}
              >
                退出引导并前往设置
              </Button>
            </p>
          ) : null}
        </header>
        <div className={styles.body}>
          <StepBody
            step={step}
            onSaveName={props.onSaveName}
            onCreateWorkspace={props.onCreateWorkspace}
            modelChannels={props.modelChannels}
            modelPurposeOptions={props.modelPurposeOptions ?? CORE_MODEL_PURPOSE_OPTIONS}
            onModelAction={props.onModelAction}
            models={props.models}
            currentModelId={props.currentModelId}
          />
        </div>
        {skippableOf(step) ? (
          <Button
            type="text"
            className={styles.skip ?? ''}
            data-onboarding-skip={step}
            onClick={props.onSkipName}
          >
            先跳过
          </Button>
        ) : null}
      </div>
    </section>
  );
}

const TONES: Readonly<Record<OnboardingStep, string>> = {
  name: 'blue',
  workspace: 'cyan',
  model: 'violet',
};

function StepIcon(props: { step: OnboardingStep }) {
  if (props.step === 'name') {
    return <Robot size={20} />;
  }
  if (props.step === 'workspace') {
    return <FolderOpen size={20} />;
  }
  return <Cpu size={20} />;
}

/**
 * 进度。**只画这次真的要走的那几步**——一台只缺模型的机器上画三个点、停在第三个，
 * 会让人以为自己漏掉了前两步。
 */
function Progress(props: {
  current: OnboardingStep;
  skipped: readonly OnboardingStep[];
  facts: {
    displayName?: string | undefined;
    nameSkipped?: boolean | undefined;
    workspaces: readonly ListedWorkspace[];
    models: readonly ListedModel[];
    currentModelId: string | null;
  };
}) {
  const planned = ONBOARDING_STEPS.filter(
    (step) => missingSteps(props.facts).includes(step) || props.skipped.includes(step),
  );
  if (planned.length <= 1) {
    return null;
  }
  return (
    <ol className={styles.progress} data-onboarding-progress={String(planned.length)}>
      {planned.map((step) => {
        const state = dotStateOf(step, props.current, missingSteps(props.facts), props.skipped);
        return (
          <li key={step} className={styles.dot} data-step={step} data-state={state}>
            {state === 'done' ? <Check size={12} /> : null}
            <span className={styles.dotLabel}>{stepTitleOf(step)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** 这一格是"正在做""做完了"还是"还没到"。三档要分得开——同色的进度条等于没有进度。 */
function dotStateOf(
  step: OnboardingStep,
  current: OnboardingStep,
  missing: readonly OnboardingStep[],
  skipped: readonly OnboardingStep[],
): 'current' | 'done' | 'todo' {
  if (step === current) {
    return 'current';
  }
  return !missing.includes(step) || skipped.includes(step) ? 'done' : 'todo';
}

function StepBody(props: {
  step: OnboardingStep;
  models: readonly ListedModel[];
  currentModelId: string | null;
  modelChannels: readonly ListedModelChannel[];
  modelPurposeOptions: readonly ModelPurposeOption[];
  onSaveName: (displayName: string) => void;
  onCreateWorkspace: (workspaceId: string, root?: string) => void;
  onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
}) {
  if (props.step === 'name') {
    return <NameStep onSave={props.onSaveName} />;
  }
  if (props.step === 'workspace') {
    return <WorkspaceStep onCreate={props.onCreateWorkspace} />;
  }
  /*
   * 模型这一步直接摆**产品里那套添加向导**，不另做一个简化表单：两份表单意味着
   * 两处校验、两种字段名，而配错一个字段的代价是"发出去才报错"。
   * 还没有任何来源时先给向导第 1 步的服务商网格；已有来源（但还没有可用默认模型）时给模型中心。
   */
  if (props.modelChannels.length === 0) {
    return (
      <div className={styles.embed} data-onboarding-model="true">
        <ModelSourcePicker
          run={props.onModelAction}
          channels={props.modelChannels}
          models={props.models}
          currentModelId={props.currentModelId}
          purposeOptions={props.modelPurposeOptions}
        />
      </div>
    );
  }
  return (
    <div className={styles.embed} data-onboarding-model="true">
      <ModelCenter
        models={props.models}
        currentModelId={props.currentModelId}
        channels={props.modelChannels}
        purposeOptions={props.modelPurposeOptions}
        onModelAction={props.onModelAction}
      />
    </div>
  );
}

function NameStep(props: { onSave: (displayName: string) => void }) {
  const [name, setName] = useState('');
  const ready = name.trim() !== '';
  const submit = (): void => {
    if (ready) {
      props.onSave(name.trim());
    }
  };
  return (
    <div className={styles.form}>
      <Input
        size="large"
        autoFocus
        data-onboarding-name="true"
        placeholder="请输入您希望被称呼的名字"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        onPressEnter={submit}
      />
      <Button
        type="primary"
        size="large"
        disabled={!ready}
        data-onboarding-next="name"
        icon={<ArrowRight size={16} />}
        iconPosition="end"
        onClick={submit}
      >
        保存称呼
      </Button>
    </div>
  );
}

/**
 * 选工作区：**点一下唤起系统文件夹对话框**，用户挑一个他心里已经有的目录。
 *
 * 此前这里是一个命名框。它问的不是用户想答的那件事——工作区是「Topos 能读写的那个
 * 目录」，而用户心里已经有一个（某个项目文件夹）；让他敲名字等于让他猜"这个名字会
 * 变成哪儿的目录"，而落点由宿主定、屏幕上一个字都没说。何况这是整个应用的第一屏。
 *
 * 这条路本来就设计好了：`workspaceIdFromPath` 的注释明写「系统文件夹对话框给出的是
 * 绝对路径」，`ComposerWorkspace` 早就在这么用。引导页是最后一处还停在输入框上的。
 *
 * **选完就直接建、不再多一步确认**：用户在系统对话框里点的那下「选择」已经是确认了，
 * 再要他按一次「建好并打开」是同一个决定问两遍。
 */
function WorkspaceStep(props: { onCreate: (workspaceId: string, root?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState('');
  const [name, setName] = useState('');
  const workspaceId = workspaceIdFromName(name);
  const supportsFolderPicker = canPickFolderPath(window);
  const pick = (): void => {
    setBusy(true);
    void (async () => {
      try {
        const path = await pickFolderPath(window);
        if (path === undefined) {
          // 用户取消了。**什么都不做**，也不报错——取消不是失败。
          return;
        }
        setPicked(path);
        const workspaceId = workspaceIdFromPath(path);
        if (workspaceId === undefined) {
          /*
           * 路径推不出合法的单段 id（挑到了文件系统根之类）。**不往下交**：
           * core 的 `assertSafePathSegment` 会当场拒，而那次拒绝发生在宿主那一侧，
           * 用户看到的是一次没有解释的失败。
           */
          return;
        }
        // id 回答"叫什么"（core 只收单段），path 回答"在哪儿"——两个都要送。
        props.onCreate(workspaceId, path);
      } finally {
        setBusy(false);
      }
    })();
  };
  return (
    <div className={styles.form}>
      {supportsFolderPicker ? (
        <WaitButton
          size="large"
          block
          waiting={busy}
          data-onboarding-pick-workspace="true"
          data-picked-path={picked}
          icon={<FolderOpen size={16} />}
          onClick={pick}
        >
          选择已有目录
        </WaitButton>
      ) : null}
      {supportsFolderPicker ? <div className={styles.or}>或创建空工作区</div> : null}
      <Input
        size="large"
        data-onboarding-workspace="true"
        value={name}
        placeholder="输入工作区名称"
        maxLength={64}
        onChange={(event) => setName(event.target.value)}
        onPressEnter={() => {
          if (workspaceId !== undefined) {
            props.onCreate(workspaceId);
          }
        }}
      />
      <Button
        type="primary"
        size="large"
        block
        data-onboarding-create-workspace="true"
        disabled={workspaceId === undefined}
        onClick={() => {
          if (workspaceId !== undefined) {
            props.onCreate(workspaceId);
          }
        }}
      >
        创建工作区
      </Button>
    </div>
  );
}
