import { useState } from 'react';
import { Button, Input } from 'antd';
import { ArrowRight, Bot, Check, Cpu, FolderOpen } from 'lucide-react';

import { ModelCenter } from './ModelCenter.js';
import type { ListedModel, ListedWorkspace } from './live-state.js';
import {
  missingSteps,
  skippableOf,
  stepHintOf,
  stepTitleOf,
  ONBOARDING_STEPS,
  type OnboardingStep,
} from './onboarding-steps.js';
import { workspaceIdFromName } from './workspace-id.js';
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
  displayName?: string | undefined;
  nameSkipped?: boolean | undefined;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  onSaveName: (displayName: string) => void;
  /** 「先跳过」。**要落盘**——它与"填了个名字"一样是用户的一次表态。 */
  onSkipName: () => void;
  onCreateWorkspace: (workspaceId: string) => void;
  onSaveModel: (draft: Record<string, unknown>) => void;
}) {
  const skipped: readonly OnboardingStep[] = props.nameSkipped === true ? ['name'] : [];
  const step = missingSteps(props)[0];
  if (step === undefined) {
    return null;
  }
  return (
    <section className={styles.screen} data-onboarding={step}>
      <div className={styles.card}>
        <Progress current={step} skipped={skipped} facts={props} />
        <header className={styles.head}>
          <span className={styles.icon} data-tone={TONES[step]} aria-hidden="true">
            <StepIcon step={step} />
          </span>
          <h1 className={styles.title}>{stepTitleOf(step)}</h1>
          <p className={styles.hint}>{stepHintOf(step)}</p>
        </header>
        <div className={styles.body}>
          <StepBody
            step={step}
            onSaveName={props.onSaveName}
            onCreateWorkspace={props.onCreateWorkspace}
            onSaveModel={props.onSaveModel}
            models={props.models}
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
    return <Bot size={20} />;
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
  onSaveName: (displayName: string) => void;
  onCreateWorkspace: (workspaceId: string) => void;
  onSaveModel: (draft: Record<string, unknown>) => void;
}) {
  if (props.step === 'name') {
    return <NameStep onSave={props.onSaveName} />;
  }
  if (props.step === 'workspace') {
    return <WorkspaceStep onCreate={props.onCreateWorkspace} />;
  }
  /*
   * 模型这一步直接摆**产品里那套模型中心**，不另做一个简化表单：两份表单意味着
   * 两处校验、两种字段名，而配错一个字段的代价是"发出去才报错"。
   */
  return (
    <div className={styles.embed} data-onboarding-model="true">
      <ModelCenter models={props.models} onSaveModel={props.onSaveModel} />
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
        placeholder="比如：老赵"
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
        就这么叫我
      </Button>
    </div>
  );
}

function WorkspaceStep(props: { onCreate: (workspaceId: string) => void }) {
  const [name, setName] = useState('');
  const workspaceId = workspaceIdFromName(name);
  const submit = (): void => {
    if (workspaceId !== undefined) {
      props.onCreate(workspaceId);
    }
  };
  return (
    <div className={styles.form}>
      <Input
        size="large"
        autoFocus
        data-onboarding-workspace="true"
        placeholder="给这个工作区起个名字"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        onPressEnter={submit}
      />
      <Button
        type="primary"
        size="large"
        disabled={workspaceId === undefined}
        data-onboarding-next="workspace"
        icon={<ArrowRight size={16} />}
        iconPosition="end"
        onClick={submit}
      >
        建好并打开
      </Button>
    </div>
  );
}
