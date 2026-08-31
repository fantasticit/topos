/**
 * 命令行这一侧的**内核插件确认通道**：一张只有机器事实的卡片 + 一次 `[y/N]`。
 *
 * ## 为什么它不是 agent 的 `ask`
 *
 * 理由写在 `@topos/core` 的 `PluginTrustPrompt` 上，两条各自单独就足够：
 *
 *  1. **时序上那条通道还不存在。** `ask` 从 `RunChannel` 派生（见 `runtime.ts` 的
 *     `respondersOf`），它要等一次运行的应答通道建起来；而插件加载必须发生在
 *     **造 agent 之前**——它注册的工具要先在，模型才看得见。
 *  2. **不该与模型共用一条通道。** `ask` 那条路上跑的是模型发起的提问，措辞由模型
 *     控制；而这道闸防的正是"模型给自己装了个插件"。让被防的一方参与自己的准入
 *     流程，是把审批器交给申请人。
 *
 * 于是它是宿主自己的路：**在任何界面挂起之前**，直接对着终端问一句。这也决定了
 * 它在本包里的位置——`connect.ts` / `repl-session.ts` 开完进程层就走这一遭，
 * 那时 ink 还没有接管屏幕。
 *
 * ## 卡片上只有机器事实
 *
 * 没有插件自述的一句话，因为清单里根本没有 `description` 那个字段（core 的裁决）：
 * 这道闸防的正是一个被模型写进 `plugins/` 的包，让它在卡片上自我介绍，等于把
 * 说服用户的措辞交给被审查的一方。
 *
 * ## 只认整词的 y / yes
 *
 * 回车、空行、任何别的字、以及**输入端直接结束**（管道、非终端）一律算不同意。
 * 「不确定时按拒绝办」在这里不是保守，是唯一正确的默认：一次误判换来的是一份
 * 与 core 同权限、不受沙箱限制的三方代码。
 */
import { createInterface, type Interface } from 'node:readline';

import { KERNEL_REGISTER_KEYS, SAFETY_SECTION_ORDER } from '@topos/core';
import type { PluginLoadNotice, PluginTrustPrompt, PluginTrustRequest } from '@topos/core';

/**
 * 注册表在卡片上的中文名。**顺序即念给用户听的顺序**。
 *
 * **每一档都必须在这里出现一次**：漏一档的现象是那一档从卡片上消失，而用户仍然
 * 点了头——他批准的东西比他看到的多。`plugin-trust.test.ts` 有一条对着
 * `KernelPluginRegistrations` 的全集数它，加了档不补标签当场红。
 */
const REGISTER_LABELS: Readonly<Record<keyof PluginTrustRequest['registers'], string>> = {
  tools: '工具',
  events: '模型可见事件',
  interceptors: '拦截点',
  experts: '专家',
  // 它是一句关于权限的话：这个插件会在页面里跑一段与应用同权限的代码。
  ui: '前端入口（与应用同权限）',
  // 一节提示词**每一次请求都在里面**，比加一件工具危险得多，因此念的不止是名字。
  prompts: '提示词',
  commands: '命令',
  capabilities: '能力',
  control: '控制接口',
  cli: '命令行入口',
  lifecycle: '常驻生命周期',
  diagnostics: '诊断',
  services: '作用域服务',
  runtime: '运行配置',
  presentations: '呈现清单',
};

/** 卡片上到底念了哪几档。**用例数它**，不去正则那段人话。 */
export const PLUGIN_TRUST_CARD_KEYS: readonly (keyof PluginTrustRequest['registers'])[] =
  KERNEL_REGISTER_KEYS;

/**
 * 结构化两档念成一行人话。
 *
 * **不念裸的 order 数字**：屏幕上出现一行 `acme_thing.guide: 58` 对用户等于没说。
 * 念的是**相对位置**——用户要判断的是"它插在安全约束之前还是之后"，而那是这个
 * 数字唯一有意义的部分。数字留给日志。
 *
 * 分界取安全约束节的 order：插件区间（50–89）整段都在它之后，所以今天这句话恒为
 * "之后"；写成一个判断而不是一句写死的话，是因为区间是配置出来的，而一句写死的
 * 保证会在区间改动的那天变成谎话，且没有任何一处会报错。
 *
 * **分界值从 `@topos/core` 引，不在这里抄一个字面量。** 抄一个的话，上面那句"写成
 * 判断免得变谎话"自己就是那句谎话——判断在，数字仍然是钉死的，core 把
 * `SAFETY_SECTION_ORDER` 挪走的那天这张卡片会平静地把"之后"念成"之前"，
 * 而没有任何一处会报错。
 */
function positionOf(order: number): string {
  return order > SAFETY_SECTION_ORDER ? '排在安全约束之后' : '排在安全约束之前';
}

function describeRegister(
  key: keyof PluginTrustRequest['registers'],
  value: PluginTrustRequest['registers'][keyof PluginTrustRequest['registers']],
): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (key === 'prompts' || key === 'interceptors') {
    return (value as readonly { readonly id: string; readonly order: number }[]).map(
      (one) => `${one.id}（${positionOf(one.order)}）`,
    );
  }
  return value as readonly string[];
}

function registersBlock(request: PluginTrustRequest): string {
  return PLUGIN_TRUST_CARD_KEYS.map((key) => {
    const label = REGISTER_LABELS[key];
    const names = describeRegister(key, request.registers[key]);
    return `    ${label}：${names.length === 0 ? '（无）' : names.join('、')}`;
  }).join('\n');
}

/**
 * 交给用户过目的那张卡片。**纯函数**——它是本模块里唯一值得逐字断言的东西，
 * 而"问没问、答的是什么"由下面那个通道负责。
 *
 * **警示那一段与桌面端那张卡逐字同源**（`topos-app/src/KernelPluginPane.tsx` 的
 * `warnLine`）：同一道授信闸，两个宿主对用户说两种话是没有道理的。它此前说的是
 * 「与 **core** 同权限」「只有**你**亲自看过」——`core` 是内部标识，第二人称按裁决一
 * 一律用「您」，两条都写在 `rules/user-facing-copy.md` 里，而 CLI 那一侧从没跟上过。
 */
export function pluginTrustCard(request: PluginTrustRequest): string {
  const changed =
    request.approvedDigest === undefined
      ? '  这是第一次见到它。'
      : `  它的内容与上次批准时不一致（上次批的是 ${request.approvedDigest}）。`;
  return [
    '',
    `内核级插件请求加载：${request.id}`,
    `  来源目录：${request.root}`,
    `  内容摘要：${request.digest}`,
    changed,
    '  它声明要注册：',
    registersBlock(request),
    '',
    '批准后，该插件的代码将载入当前进程，与运行时拥有相同权限且不受沙箱约束：',
    '它可以读取本机上的凭据，也可以修改运行时本身。',
    '上方的注册声明由插件自行提供，运行时无法据此限制它的实际行为。',
    '请仅在已亲自审阅该目录下的代码后再继续。',
    '',
  ].join('\n');
}

/** 一条加载留痕在终端上长什么样。**加载成功的那条也要出现**，见 core 的 loader。 */
export function pluginNoticeLine(notice: PluginLoadNotice): string {
  return `[topos] ${notice.code} ${notice.pluginId}：${notice.message}`;
}

/** 只认整词的同意。**空行、回车、EOF 一律不同意。** */
export function isAffirmative(answer: string | undefined): boolean {
  const said = answer?.trim().toLowerCase();
  return said === 'y' || said === 'yes';
}

export interface TerminalTrustOptions {
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
}

export interface TerminalTrustChannel {
  readonly confirm: PluginTrustPrompt;
  /** 收掉底层接口。**幂等**——清理路径上没人保证只调一次。 */
  close(): void;
}

/**
 * 对着一个真的终端问。
 *
 * 接口**懒建**：绝大多数机器上一个内核插件都没装，那时不该去碰标准输入
 * （一旦挂上 readline，管道上的输入就被它吃掉了，而那可能是 `-p -` 的任务正文）。
 */
export function createTerminalPluginTrust(options: TerminalTrustOptions): TerminalTrustChannel {
  let iface: Interface | undefined;
  let lines: AsyncIterator<string> | undefined;

  const open = (): AsyncIterator<string> => {
    if (lines === undefined) {
      iface = createInterface({ input: options.input, terminal: false });
      lines = iface[Symbol.asyncIterator]();
    }
    return lines;
  };

  return {
    confirm: async (request: PluginTrustRequest): Promise<boolean> => {
      options.output.write(pluginTrustCard(request));
      options.output.write(`加载 ${request.id}？[y/N] `);
      const next = await open().next();
      // `done` 即输入端结束。**不折成空串**：两者在这里的结论一样，但只有分开写，
      // 「没人可问」与「他说了不」才在读代码时也分得开。
      const answered = isAffirmative(next.done === true ? undefined : next.value);
      options.output.write(answered ? '已加载。\n' : '已跳过。\n');
      return answered;
    },
    close: (): void => {
      iface?.close();
      iface = undefined;
      lines = undefined;
    },
  };
}
