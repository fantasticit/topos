/**
 * `work.focus` 的**生产侧**（`topos-pluggable-core` tasks.md 那条「该接没接的线」）。
 *
 * 这条事件次版本 8 就上线了，消费侧完整且有用例（界面把焦点标在对应 task 行上），
 * **生产侧一条都没发过**——界面上那个焦点标记永远不亮。
 *
 * 接线点不是 `work-publish.ts`（tasks.md 的原猜测），理由写在协议里：
 * `WorkFocusEvent` 的注释明写「**不能由『哪一项是 `in_progress`』反推**」——
 * 可并行的一层里进行中的项不止一个，而焦点按定义只有一个。发布器手里只有一份
 * 工作项集合，它要凭空造一个焦点就只能走那条被点名否掉的反推。
 *
 * 真正的焦点**已经存在**：`work/view.ts` 的 `resolveFocus` 每一步都算它，
 * 算出来的那一项在注入正文里被标成「当前焦点」——那就是模型看到的焦点，
 * 也是界面唯一该跟着走的那个。`injectWorkView` 把它放在 `view.focusId` 上
 * 原样交回，而**注入拦截器此前把整个返回值丢掉了**。
 *
 * 于是这条线的形状是：焦点只有一个来源，模型看到的与界面看到的是同一个。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@core/composition/index';
import type { AgentConfig } from '@core/composition/agent';
import { attachRunInterceptors } from '@core/composition/interceptors';
import { AGENT_PRE_STEP } from '@core/loop/events';
import type { AgentEvent } from '@core/protocol/events';
import {
  WORK_CONFIG_KEY,
  WORK_BUILTIN_PLUGIN,
  type WorkApplyResult,
  type WorkItem,
  type WorkStatus,
  type WorkStore,
} from '@/index';

import { dropHome, makeHome } from './support/composition';

const homes: string[] = [];
let plugins = createKernelPluginRegistry();

beforeEach(async () => {
  plugins = createKernelPluginRegistry();
  await activateKernelPluginDefinition(plugins, WORK_BUILTIN_PLUGIN, { provenance: 'builtin' });
});

afterEach(async () => {
  plugins.dispose();
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

function itemOf(id: string, title: string, status: WorkStatus): WorkItem {
  return {
    id,
    title,
    status,
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  };
}

/** 只读的存储替身：这条链要验的是拦截器发了什么，不是落盘怎么折叠。 */
function fakeStore(items: () => readonly WorkItem[]): WorkStore {
  return {
    async load(): Promise<readonly WorkItem[]> {
      return items();
    },
    async apply(): Promise<WorkApplyResult> {
      throw new Error('本用例不写工作项');
    },
  };
}

async function fixture(label: string) {
  const home = await makeHome(label);
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  return { runtime, session, run };
}

/** 直接把请求前拦截点跑一遍。不起模型、不跑主循环。 */
async function fireStep(runtime: ReturnType<typeof createProcessContext>): Promise<void> {
  await runtime.registry.events.run(
    AGENT_PRE_STEP,
    {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      stepIndex: 0,
      claim: { inputs: [] },
      owesTools: false,
    },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

const focusIds = (events: readonly AgentEvent[]): readonly (string | undefined)[] =>
  events.filter((event) => event.type === 'work.focus').map((event) => event.id);

describe('工作项焦点的生产侧', () => {
  it('注入之后发一帧焦点，标的是模型这一步看到的「当前焦点」那一项', async () => {
    const { runtime, run } = await fixture('work-focus-emit');
    const items = [itemOf('w1', '已经做完的事', 'done'), itemOf('w2', '正在做的事', 'in_progress')];
    const emitted: AgentEvent[] = [];
    const config = {
      modelName: 'test-model',
      extensions: { [WORK_CONFIG_KEY]: { store: fakeStore(() => items) } },
      events: (event: AgentEvent) => emitted.push(event),
    } as unknown as AgentConfig;

    const detach = attachRunInterceptors({ run, config, cache: undefined });
    await fireStep(runtime);

    /*
     * **断的是标识，不是"有这么一帧"**：发一帧焦点却指错项，与不发是两种不同的错，
     * 而只断"有帧"两者都绿。`w2` 是唯一进行中的那项，也是注入正文里标着「当前焦点」的那项。
     */
    expect(focusIds(emitted)).toEqual(['w2']);
    detach();
    run.dispose();
  });

  it('焦点没动就不重发——一帧几个字节要乘以步数', async () => {
    const { runtime, run } = await fixture('work-focus-idempotent');
    const items = [itemOf('w1', '正在做的事', 'in_progress')];
    const emitted: AgentEvent[] = [];
    const config = {
      modelName: 'test-model',
      extensions: { [WORK_CONFIG_KEY]: { store: fakeStore(() => items) } },
      events: (event: AgentEvent) => emitted.push(event),
    } as unknown as AgentConfig;

    const detach = attachRunInterceptors({ run, config, cache: undefined });
    await fireStep(runtime);
    await fireStep(runtime);

    expect(focusIds(emitted)).toEqual(['w1']);
    detach();
    run.dispose();
  });

  it('焦点移到下一项就再发一帧——界面据它把标记挪过去', async () => {
    const { runtime, run } = await fixture('work-focus-moves');
    let items = [itemOf('w1', '正在做的事', 'in_progress'), itemOf('w2', '下一件事', 'pending')];
    const emitted: AgentEvent[] = [];
    const config = {
      modelName: 'test-model',
      extensions: { [WORK_CONFIG_KEY]: { store: fakeStore(() => items) } },
      events: (event: AgentEvent) => emitted.push(event),
    } as unknown as AgentConfig;

    const detach = attachRunInterceptors({ run, config, cache: undefined });
    await fireStep(runtime);
    items = [itemOf('w1', '正在做的事', 'done'), itemOf('w2', '下一件事', 'in_progress')];
    await fireStep(runtime);

    expect(focusIds(emitted)).toEqual(['w1', 'w2']);
    detach();
    run.dispose();
  });

  it('没装工作项面就一帧都不发——焦点是工作项的属性，没有树就没有焦点', async () => {
    const { runtime, run } = await fixture('work-focus-absent');
    const emitted: AgentEvent[] = [];
    const config = {
      modelName: 'test-model',
      events: (event: AgentEvent) => emitted.push(event),
    } as unknown as AgentConfig;

    const detach = attachRunInterceptors({ run, config, cache: undefined });
    await fireStep(runtime);

    expect(focusIds(emitted)).toEqual([]);
    detach();
    run.dispose();
  });
});
