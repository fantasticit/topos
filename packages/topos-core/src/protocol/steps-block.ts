/**
 * **过程步骤块的封存校验**（C8-6，`DisplayBlock` 的第七种）：一段收尾的执行过程按步骤封存——一段话、
 * 一次工具调用（协议工具帧原样）、一句状态。闭集键、步数有上限、截掉的更早步数是非负整数；任何一格
 * 不合规整块拒收（整份描述随之拒收）。
 */
import { DISPLAY_STEPS_LIMIT } from './presentation.js';

type Raw = Readonly<Record<string, unknown>>;

const TOOL_STEP_FRAMES: ReadonlySet<string> = new Set([
  'tool.pending',
  'tool.started',
  'tool.progress',
  'tool.finished',
]);

function recordOf(value: unknown): Raw | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : undefined;
}

function onlyKeys(raw: Raw, keys: readonly string[]): boolean {
  return Object.keys(raw).every((key) => keys.includes(key));
}

function stepOf(value: unknown): boolean {
  const step = recordOf(value);
  if (step === undefined) {
    return false;
  }
  if (step.kind === 'text') {
    return (
      onlyKeys(step, ['kind', 'text', 'thinking']) &&
      typeof step.text === 'string' &&
      (step.thinking === undefined || step.thinking === true)
    );
  }
  if (step.kind === 'status') {
    return (
      onlyKeys(step, ['kind', 'text', 'level']) &&
      typeof step.text === 'string' &&
      (step.level === 'info' || step.level === 'warn')
    );
  }
  const frames = step.frames;
  return (
    step.kind === 'tool' &&
    onlyKeys(step, ['kind', 'id', 'frames']) &&
    typeof step.id === 'string' &&
    step.id.length > 0 &&
    Array.isArray(frames) &&
    frames.length > 0 &&
    frames.every((frame) => TOOL_STEP_FRAMES.has(String(recordOf(frame)?.type)))
  );
}

export function displayStepsBlockOf(raw: Raw): boolean {
  const steps = raw.steps;
  const omitted = raw.omitted;
  return (
    onlyKeys(raw, ['kind', 'steps', 'omitted']) &&
    Array.isArray(steps) &&
    steps.length <= DISPLAY_STEPS_LIMIT &&
    steps.every(stepOf) &&
    (omitted === undefined || (Number.isSafeInteger(omitted) && (omitted as number) >= 0))
  );
}
