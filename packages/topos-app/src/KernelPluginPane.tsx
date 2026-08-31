import { Button } from 'antd';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type {
  KernelPluginRegisterItem,
  KernelPluginRejection,
  KernelPluginRevocation,
  KernelPluginRow,
  KernelPluginRegisters,
} from './kernel-plugin-commands.js';
import type { KernelPluginRemoval } from './kernel-plugin-commands.js';
import {
  BrokenKernelPluginCard,
  KernelRemovalOutcomes,
  KernelRemoveButton,
  KernelRemoveConfirm,
} from './KernelPluginRemove.js';
import type { RejectedSlashCommand } from './plugin-slash-commands.js';
import styles from './kernel-plugin-pane.module.css';
import { BRAND_NAME } from './brand.js';

/**
 * **内核级插件的授信这一屏**（D7 在桌面上的落点）。
 *
 * ## 它与旁边那一组是两种东西
 *
 * 能力块与 core 编译期链接、由组合根装配，停用 = **下次运行不装**，而且随时拨得回来；
 * 内核级插件是**运行时从 `<home>/plugins/` 发现并 `import` 进来的**——进去那一刻它就
 * 能读到这台机器上的凭证，也能改运行时本身。两者同进程、同信任级，
 * 差别在那一下**可逆到什么程度**。
 *
 * ## 停用撤得回什么、撤不回什么
 *
 * 这一页现在有停用了（`plugin.kernel.revoke`）。它撤得回的是**能力面**：撤销授权、
 * 把这个包的工具/专家/命令从装配账里摘掉、把它注册进进程级表的拦截器与事件投影
 * 摘掉，于是下一次运行起模型就见不到它，重启后也不会再被载入。
 *
 * 撤不回的是**已经载入的代码**：ESM 没有卸载这回事，那个包的顶层早跑过了；它的
 * 提示词节对已经打开的工作区也仍然有效（`openWorkspaceContext` 那一刻定死）。
 * 这两样只有重启才清得掉，而二次确认里那一句必须**据实说出来**——一个说着
 * 「已彻底移除」的界面，比不给这个按钮更糟。
 *
 * ## 为什么这一屏在插件页里，而不是启动闪屏
 *
 * 宿主起来那一刻**一个客户端都还没连上**，没有人可问；而阻塞着等第一个客户端会
 * 把启动挂在一个可能永远不发生的事件上。更要紧的是：一个在错误时刻弹出来的
 * 安全问题（用户刚点开应用、或刚敲完一句话按了发送），得到的一定是敷衍的答案。
 * 授信是持久的，没有任何东西必须在那一刻决定。完整裁决在宿主的 `kernel-trust.ts`。
 *
 * ## 卡片上只有机器事实
 *
 * id、来源目录、内容摘要、它声明要注册的名字、内容变了时上次批的是哪一份。
 * **刻意没有插件自述的一句话**——清单里根本没有那个字段（core 的裁决）：这道闸
 * 防的正是一个被模型写进 `plugins/` 的包，让它在卡片上自我介绍，等于把说服用户
 * 的措辞交给被审查的一方。
 *
 * ## 两步才点得下去
 *
 * 两个动作各自两步，第一下只把后果摆出来。理由对两边不同但同样成立：批准是一次
 * 授权，而**授权不该是一次手滑**；停用动的是一个**正在跑的**包，而它撤不回的
 * 那一半得先让用户读到。
 */
/**
 * 这张卡上那两个带后果的动作。**各自两步**，而同一时刻只有一个处在第二步——
 * 两块警示同时摊开会让用户读不出自己正在确认哪一件。
 */
type KernelAction = 'approve' | 'remove' | 'revoke';

/**
 * 那条停用结果**是不是已经过期了**。
 *
 * 停用之后用户完全可以当场再点一次「批准并加载」把它装回来——而这张结果卡是记在
 * 组件状态里的，宿主回灌的新一行不会清掉它。于是同一张卡上会同时挂着「已加载至
 * 当前进程」和「已撤销该插件的授权……请重新启动 Topos」，对一个与运行时同权限的包
 * 说了一句关于"它现在到底跑不跑得起来"的假话——而这一整块的立论恰恰是"必须据实说"。
 *
 * 判据是**这一行还处在被撤销之后的样子吗**：装回来之后 `loaded` 为真、或者账本里
 * 又有了记录（`state !== 'unknown'`），两者任一成立，那条结果就不再描述现状。
 */
function staleRevocation(
  plugin: KernelPluginRow,
  revoked: KernelPluginRevocation | undefined,
): boolean {
  return revoked === undefined || plugin.loaded || plugin.state !== 'unknown';
}

export function KernelPluginPane(props: {
  plugins: readonly KernelPluginRow[];
  rejected?: readonly KernelPluginRejection[];
  /**
   * 插件带来了、但**没生效**的那些斜杠命令。
   *
   * 摆在这一组里而不是另起一屏：用户装了插件、命令没出现，他来的就是这一页，
   * 而这几行说的正是"你刚装的那个包里有一条命令没上"。理由是宿主原样交过来的
   * 那一句，**这里一个字都不改写**。
   */
  commandRejections?: readonly RejectedSlashCommand[];
  /** 批准并加载。**交出去的是卡片上那一份摘要**，理由见 `kernel-plugin-commands.ts`。 */
  onApprove?: ((id: string, digest: string) => void) | undefined;
  /**
   * 停用：把一次点头收回去。**只交标识，不交摘要**——撤的是这个包，不是某一份内容。
   *
   * 不给这条即整张卡上没有停用入口（老宿主没有这条方法）：一个点了没反应的按钮，
   * 会让用户以为一个与运行时同权限的包已经停用了。
   */
  onRevoke?: ((id: string) => Promise<KernelPluginRevocation | undefined>) | undefined;
  onRemove?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
}) {
  const [pending, setPending] = useState<{ id: string; action: KernelAction } | undefined>(
    undefined,
  );
  /*
   * **停用之后宿主说的那句话**，按插件标识记住。
   *
   * 它必须落在界面上某处：`restartRequired` 是宿主唯一算得准的那个答案
   * （`wasLoaded || hadPromptDirs`），而确认卡是在停用**之前**摆的，那时界面手上
   * 只有一份可能已经过期的 `loaded` 快照。少了这一格，那个字段就是一条死链——
   * 本仓已经为「有实现、有用例、有导出，全仓零调用者」吃过一次亏。
   */
  const [revoked, setRevoked] = useState<Readonly<Record<string, KernelPluginRevocation>>>({});
  const [removed, setRemoved] = useState<Readonly<Record<string, KernelPluginRemoval>>>({});
  const rejected = props.rejected ?? [];
  const commandRejections = props.commandRejections ?? [];
  /*
   * **一个内核插件都没有就整组不出现。** 绝大多数机器上一个都没装，摆一块
   * "暂无"只是噪音；而这一组的存在本身就是一句话——"这台机器上有与 core 同权限
   * 的第三方代码"，那句话不该在没有对象时被说出来。
   *
   * **被拒的命令也算"有对象"**：它出现就说明这台机器上装着插件，而那几行恰恰是
   * 用户唯一能拿到的解释——漏进这个判断的后果是整组连同解释一起消失。
   */
  if (
    props.plugins.length === 0 &&
    rejected.length === 0 &&
    commandRejections.length === 0 &&
    Object.keys(removed).length === 0
  ) {
    return null;
  }
  return (
    <section className={styles.wrap} data-kernel-plugins="true">
      <header className={styles.groupHead}>
        <span className={styles.groupIcon} aria-hidden="true">
          <ShieldAlert size={14} />
        </span>
        <span className={styles.groupTitle}>内核级插件</span>
        <span className={styles.groupHint}>
          与运行时同进程、同权限，不受沙箱约束；唯一的控制点是这一次人工批准
        </span>
      </header>
      <KernelRemovalOutcomes
        outcomes={removed}
        present={new Set([...props.plugins.map((one) => one.id), ...rejected.map((one) => one.id)])}
      />
      <div className={styles.grid}>
        {props.plugins.map((plugin) => (
          <KernelCard
            key={plugin.id}
            plugin={plugin}
            confirming={pending?.id === plugin.id ? pending.action : undefined}
            {...(props.onApprove === undefined ? {} : { onApprove: props.onApprove })}
            {...(props.onRevoke === undefined
              ? {}
              : {
                  onRevoke: async (id: string) => {
                    const outcome = await props.onRevoke?.(id);
                    if (outcome !== undefined) {
                      setRevoked((seen) => ({ ...seen, [id]: outcome }));
                    }
                  },
                })}
            {...(props.onRemove === undefined
              ? {}
              : {
                  onRemove: async (id: string) => {
                    const outcome = await props.onRemove?.(id);
                    if (outcome !== undefined) {
                      setRemoved((seen) => ({ ...seen, [id]: outcome }));
                    }
                    return outcome;
                  },
                })}
            {...(staleRevocation(plugin, revoked[plugin.id])
              ? {}
              : { revoked: revoked[plugin.id] as KernelPluginRevocation })}
            onAsk={(action) => {
              setPending({ id: plugin.id, action });
            }}
            onCancel={() => {
              setPending(undefined);
            }}
          />
        ))}
        {rejected.map((one) => (
          <BrokenKernelPluginCard
            key={one.id}
            rejection={one}
            {...(props.onRemove === undefined
              ? {}
              : {
                  onRemove: async (id: string) => {
                    const outcome = await props.onRemove?.(id);
                    if (outcome !== undefined) {
                      setRemoved((seen) => ({ ...seen, [id]: outcome }));
                    }
                    return outcome;
                  },
                })}
          />
        ))}
        {commandRejections.map((one, index) => (
          <div
            /* 名字读不出来时也得占一行，因此 key 里带上序号。 */
            key={`${one.pluginId}:${one.name}:${String(index)}`}
            className={styles.brokenCard}
            data-command-rejected={one.name}
          >
            {one.name === '' ? null : <span className={styles.name}>{`/${one.name}`}</span>}
            {/*
             * **理由原样摆出来。** 它是 core 写的三段式（发生了什么、为什么、
             * 下一步），已经指得出该停用哪个包、或者该找谁改；再包一层通用文案
             * 只会把它唯一有用的部分挤掉。
             */}
            <span className={styles.reason}>{one.reason}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 七张注册表在卡片上的中文名。**顺序即念给用户听的顺序**，与命令行那张卡一致。 */
/*
 * **写成映射类型，漏一档当场编译不过。**
 *
 * 此前它是一个手列的元组数组：`KernelPluginRegisters` 上加一档而这里不补一行，
 * 不会有任何一处报错——卡片少念一类，而用户读到的是「它只注册这几样」。
 *
 * **但映射类型只管得住本地那份类型，管不住 core。** 上一轮 core 扩到七档，而本地
 * 这份 `KernelPluginRegisters` 停在五档：编译全过，卡片少念 `prompts` 与 `commands`
 * 两档，用户点头时不知道自己批准了一段**进入每一次模型请求**的提示词。真正守住
 * 全集的是 `test/kernel-plugin-registers-parity.test.ts`——它直接 import core 的
 * `KERNEL_REGISTER_KEYS` 来数下面这张表。
 *
 * 顺序即渲染顺序（字符串键按插入序），与 core 的 `KERNEL_REGISTER_KEYS`、命令行那张
 * 卡逐档同序：同一道授信闸，两个宿主念的顺序不一样只会让人以为看的是两样东西。
 */
const REGISTER_LABELS: Readonly<Record<keyof KernelPluginRegisters, string>> = {
  tools: '工具',
  events: '模型可见事件',
  interceptors: '拦截点',
  experts: '专家',
  ui: '界面代码',
  prompts: '提示词',
  commands: '命令',
  capabilities: '能力配置',
  control: '控制方法',
  cli: '命令行入口',
  lifecycle: '生命周期',
  diagnostics: '诊断信息',
  services: '作用域服务',
  runtime: '运行上下文',
  presentations: '事件呈现',
};

/** 卡片上到底念了哪几档。**对账用例数它**，不去正则那段渲染结果。 */
export const KERNEL_REGISTER_CARD_KEYS: readonly (keyof KernelPluginRegisters)[] = Object.keys(
  REGISTER_LABELS,
) as (keyof KernelPluginRegisters)[];

const REGISTER_ROWS = Object.entries(REGISTER_LABELS) as readonly (readonly [
  keyof KernelPluginRegisters,
  string,
])[];

/**
 * 结构化那两档在卡片上的**相对位置**分界，与命令行那张卡同一个数
 * （core 的 `SAFETY_SECTION_ORDER`，`prompt/section.ts`）。
 *
 * **不念裸的 order 数字**：屏幕上出现一行 `acme.guide: 58` 对用户等于没说。念的是
 * 它插在安全约束的哪一侧——那是这个数字唯一有意义的部分，也是用户此刻要判断的事。
 *
 * 写成一个判断而不是一句写死的话，理由与命令行那一侧一字不差：插件区间（50–89）
 * 整段都在安全约束节之后，所以今天这句话恒为"之后"；而区间是配置出来的，一句写死的
 * 保证会在区间改动的那天变成谎话，且没有任何一处会报错。
 *
 * **命令行那一侧直接从 `@topos/core` 引这个数，这一侧引不动**：core 的根入口带着
 * 一整条读盘的路，webview 里碰不得（层边界与 ESLint 各挡一道），而
 * `SAFETY_SECTION_ORDER` 今天不在任何一个浏览器安全的窄入口上。因此这里留一份，
 * 而**对账用例真的把 core 那个常量 import 进来比一遍**
 * （`test/kernel-plugin-registers-parity.test.ts`）：core 把它挪走或改值的那天，
 * 这张卡片会平静地把"之后"念成"之前"，那条用例是唯一会喊的东西。
 */
export const CARD_SAFETY_ORDER = 40;

function positionOf(order: number): string {
  return order > CARD_SAFETY_ORDER ? '排在安全约束之后' : '排在安全约束之前';
}

/** 一项在卡片上念成的那行字。**座次读不出来时只念名字**，不编一个位置出来。 */
function itemLabel(item: KernelPluginRegisterItem): string {
  return item.order === undefined ? item.id : `${item.id}（${positionOf(item.order)}）`;
}

/**
 * 一档摊平成机检读得到的那几项。
 *
 * 结构化那两档写成 `id@order`，**不写那句人话**：属性是给机检读的，把文案编进去会让
 * 一次措辞调整变成一片红，而这一档真正的事实是"名字 + 座次"。
 */
function registerFacts(
  value: KernelPluginRegisters[keyof KernelPluginRegisters] | undefined,
): readonly string[] {
  return (value ?? []).map((one) =>
    typeof one === 'string' ? one : `${one.id}${one.order === undefined ? '' : `@${one.order}`}`,
  );
}

/** 机检得到的那一串：`tools:a,b;events:...;interceptors:id@58;...`。 */
function registersAttr(registers: KernelPluginRegisters): string {
  return REGISTER_ROWS.map(([key]) => `${key}:${registerFacts(registers[key]).join(',')}`).join(
    ';',
  );
}

function KernelCard(props: {
  plugin: KernelPluginRow;
  confirming: KernelAction | undefined;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onRevoke?: ((id: string) => void) | undefined;
  onRemove?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  /** 刚刚停用过的话，宿主对这一次说了什么。没停用过就没有。 */
  revoked?: KernelPluginRevocation | undefined;
  onAsk: (action: KernelAction) => void;
  onCancel: () => void;
}) {
  const plugin = props.plugin;
  return (
    <div
      className={styles.card}
      /*
       * **这一页上的卡片都带这两样**，而 `kind` 就是「它是哪一组」。
       *
       * 与能力块分开的理由不再是"进程不同"（沙箱那一路退役之后两组同进程、同信任级），
       * 而是那两下**不是同一种动作**：能力块是可来回拨的偏好，这一下是一次不可逆的
       * 授信——点头即 `import()`，ESM 没有卸载。合成一组的后果是用户用对待前者的
       * 随意去点后者，而界面上没有任何东西说得出这个差别。
       */
      data-connector-card="true"
      data-connector-kind="kernel-plugin"
      data-kernel-plugin={plugin.id}
      data-kernel-state={plugin.state}
      data-kernel-loaded={String(plugin.loaded)}
      data-kernel-root={plugin.root}
      data-kernel-digest={plugin.digest}
      data-kernel-registers={registersAttr(plugin.registers)}
      {...(plugin.approvedDigest === undefined
        ? {}
        : { 'data-kernel-approved-digest': plugin.approvedDigest })}
      // 这张卡的全部意义是"批准前自己去这个目录读代码"——路径与摘要都得抄得走。
      data-selectable
    >
      <header className={styles.head}>
        <span className={styles.name}>{plugin.id}</span>
        <KernelBadge plugin={plugin} />
      </header>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt className={styles.factLabel}>来源目录</dt>
          <dd className={styles.path}>{plugin.root}</dd>
        </div>
        <div className={styles.fact}>
          <dt className={styles.factLabel}>内容摘要</dt>
          <dd className={styles.path}>{plugin.digest}</dd>
        </div>
        {plugin.approvedDigest === undefined ? null : (
          <div className={styles.fact}>
            <dt className={styles.factLabel}>上次批准的内容</dt>
            <dd className={styles.path}>{plugin.approvedDigest}</dd>
          </div>
        )}
        {REGISTER_ROWS.map(([key, label]) => (
          <RegisterFact key={key} label={label} value={plugin.registers[key]} />
        ))}
      </dl>
      <RevokeOutcome
        pluginId={plugin.id}
        {...(props.revoked === undefined ? {} : { revoked: props.revoked })}
      />
      <KernelActions {...props} />
    </div>
  );
}

/**
 * 卡片上的一档。
 *
 * **空表要念出「无」来。** 它与"这一档没读出来"在屏幕上长得一样，因此读不出来时
 * `registersOf` 给的是空表而不是缺席——这句话的责任在解析那一侧，不在这里。
 */
function RegisterFact(props: {
  label: string;
  value: KernelPluginRegisters[keyof KernelPluginRegisters] | undefined;
}) {
  const value = props.value ?? [];
  return (
    <div className={styles.fact}>
      <dt className={styles.factLabel}>{props.label}</dt>
      <dd className={styles.chips}>
        {value.length === 0 ? (
          <span className={styles.none}>无</span>
        ) : (
          value.map((one) => {
            const item: KernelPluginRegisterItem = typeof one === 'string' ? { id: one } : one;
            return (
              <span
                key={item.id}
                className={styles.chip}
                data-register-item={item.id}
                {...(item.order === undefined ? {} : { 'data-register-order': String(item.order) })}
              >
                {itemLabel(item)}
              </span>
            );
          })
        )}
      </dd>
    </div>
  );
}

/** 三档事实：已装进这个进程 · 已批准（等下一轮装配）· 内容变了。未批过的不给徽标。 */
function KernelBadge(props: { plugin: KernelPluginRow }) {
  if (props.plugin.restartRequired && props.plugin.state === 'trusted') {
    return (
      <span className={styles.badge} data-tone="slate" data-kernel-badge="restart-required">
        已批准，请重新启动 {BRAND_NAME} 以启用后台资源
      </span>
    );
  }
  if (props.plugin.loaded) {
    return (
      <span className={styles.badge} data-tone="green" data-kernel-badge="loaded">
        已加载至当前进程
      </span>
    );
  }
  if (props.plugin.state === 'changed') {
    return (
      <span className={styles.badge} data-tone="rose" data-kernel-badge="changed">
        内容已变更
      </span>
    );
  }
  if (props.plugin.state === 'trusted') {
    return (
      <span className={styles.badge} data-tone="slate" data-kernel-badge="trusted">
        已批准
      </span>
    );
  }
  return null;
}

/**
 * 停用之后**宿主说的那句话**。
 *
 * 这是 `restartRequired` 唯一的读者，而它必须有一个：确认卡是在停用之前摆的，那时
 * 界面手上只有一份可能已经过期的 `loaded` 快照（用户打开插件页之后、点停用之前，
 * 后台完全可能刚把这个包装上）。宿主算的那个才是权威——`wasLoaded || hadPromptDirs`。
 *
 * **不需要重启就只说撤销本身**，不摆一句多余的警告：那会让下一次真的需要重启时，
 * 用户已经学会了无视这句话。
 */
function RevokeOutcome(props: { pluginId: string; revoked?: KernelPluginRevocation | undefined }) {
  const { pluginId, revoked } = props;
  if (revoked === undefined) {
    return null;
  }
  return (
    <div
      className={styles.warn}
      data-kernel-revoked={pluginId}
      data-kernel-revoked-restart-required={String(revoked.restartRequired)}
    >
      <span className={styles.warnLine}>
        已撤销该插件的授权：下一次运行起，它提供的工具、专家与命令不再进入模型可用范围。
      </span>
      {revoked.restartRequired ? (
        <span className={styles.warnLine} data-kernel-revoked-restart="">
          它已载入的代码无法从当前进程中卸载。请重新启动 {BRAND_NAME}
          ，以彻底清除本次会话中它已产生的影响。
        </span>
      ) : null}
    </div>
  );
}

function KernelActions(props: {
  plugin: KernelPluginRow;
  confirming: KernelAction | undefined;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onRevoke?: ((id: string) => void) | undefined;
  onRemove?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  onAsk: (action: KernelAction) => void;
  onCancel: () => void;
}) {
  const removeTriggerRef = useRef<HTMLAnchorElement | HTMLButtonElement>(null);
  const restoreRemoveFocusRef = useRef(false);
  useEffect(() => {
    if (props.confirming === undefined && restoreRemoveFocusRef.current) {
      restoreRemoveFocusRef.current = false;
      removeTriggerRef.current?.focus();
    }
  }, [props.confirming]);
  if (props.confirming === 'remove') {
    return (
      <KernelRemoveConfirm
        {...props}
        onCancel={() => {
          restoreRemoveFocusRef.current = true;
          props.onCancel();
        }}
      />
    );
  }
  if (props.confirming === 'revoke') {
    return <RevokeConfirm {...props} />;
  }
  if (props.confirming === 'approve') {
    return <ApproveConfirm {...props} />;
  }
  return (
    <div className={styles.actions}>
      <ApproveButton {...props} />
      <RevokeButton {...props} />
      <KernelRemoveButton
        id={props.plugin.id}
        enabled={props.onRemove !== undefined}
        buttonRef={removeTriggerRef}
        onAsk={() => {
          props.onAsk('remove');
        }}
      />
    </div>
  );
}

/**
 * 「批准并加载」。**已经装进这个进程的那个不再给**：它已经跑起来了，此刻这个动作
 * 没有对象。要把它拿下来走的是旁边那个按钮。
 */
function ApproveButton(props: {
  plugin: KernelPluginRow;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onAsk: (action: KernelAction) => void;
}) {
  const plugin = props.plugin;
  if (props.onApprove === undefined || plugin.loaded) {
    return null;
  }
  return (
    <Button
      size="small"
      type="primary"
      data-kernel-approve={plugin.id}
      onClick={() => {
        props.onAsk('approve');
      }}
    >
      {plugin.state === 'changed' ? '重新批准并加载' : '批准并加载'}
    </Button>
  );
}

/**
 * 「停用」。**批过的、或此刻装着的才给**——从没批过的那张卡上没有可撤的对象，
 * 摆一个点下去什么都不发生的按钮只会让人怀疑自己看错了状态。
 */
function RevokeButton(props: {
  plugin: KernelPluginRow;
  onRevoke?: ((id: string) => void) | undefined;
  onAsk: (action: KernelAction) => void;
}) {
  const plugin = props.plugin;
  if (props.onRevoke === undefined || (!plugin.loaded && plugin.state === 'unknown')) {
    return null;
  }
  return (
    <Button
      size="small"
      data-kernel-revoke={plugin.id}
      onClick={() => {
        props.onAsk('revoke');
      }}
    >
      停用
    </Button>
  );
}

/**
 * 停用的第二步。**这一块的重点是说清做不到的那一半。**
 *
 * 撤销之后模型下一轮就见不到这个包的工具与专家了，但它已经载入的代码在这个进程里
 * 拿不出来（ESM 没有卸载这回事），它的提示词也对已经打开的工作区仍然有效。不说
 * 这一句的话，用户会以为那段与运行时同权限的代码已经从进程里出去了——**一个说着
 * "已彻底移除"的界面，比不给这个按钮更糟**。
 */
function RevokeConfirm(props: {
  plugin: KernelPluginRow;
  onRevoke?: ((id: string) => void) | undefined;
  onCancel: () => void;
}) {
  const plugin = props.plugin;
  const revoke = props.onRevoke;
  return (
    <div className={styles.warn} data-kernel-revoke-card={plugin.id}>
      <span className={styles.warnLine}>
        停用后将撤销对该插件的授权：下一次运行起，它提供的工具、专家与命令不再进入模型可用范围，
        重新启动后也不会再被载入。
      </span>
      {/*
       * **这一段只对真的载入过的那些说。**
       *
       * 它此前是无条件摊开的，而 `RevokeButton` 对「已批准但本进程尚未载入」
       * （`loaded: false`，也就是刚开应用、还没提交过任何一句话时的常态）同样给
       * 停用入口——对那种情形，「已载入的代码无法卸载」是一句**假话**，而这一整段
       * 的立论恰恰是"必须据实说"。
       *
       * 判据用 `plugin.loaded`：那是界面此刻唯一知道的事实。宿主那边的权威答案
       * （`restartRequired`）要等停用真的发生之后才有，摆在停用**之后**那条结果里
       * （见 `RevokeOutcome`）——两处说的是同一件事，但各自只在自己说得准的时候说。
       */}
      {plugin.loaded ? (
        <span className={styles.warnLine} data-kernel-revoke-restart="">
          该插件已载入的代码无法从当前进程中卸载，它提供的提示词对已打开的工作区也仍然有效。
          请重新启动 {BRAND_NAME}，以彻底清除本次会话中它已产生的影响。
        </span>
      ) : null}
      <div className={styles.warnActions}>
        <Button size="small" data-kernel-revoke-cancel={plugin.id} onClick={props.onCancel}>
          取消
        </Button>
        <Button
          size="small"
          danger
          data-kernel-revoke-confirm={plugin.id}
          onClick={() => {
            props.onCancel();
            // **只交标识，不交摘要**：撤的是这个包，不是某一份内容（宿主同一条裁决）。
            revoke?.(plugin.id);
          }}
        >
          确认停用
        </Button>
      </div>
    </div>
  );
}

function ApproveConfirm(props: {
  plugin: KernelPluginRow;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onCancel: () => void;
}) {
  const plugin = props.plugin;
  const approve = props.onApprove;
  if (approve === undefined) {
    return null;
  }
  return (
    <div className={styles.warn} data-kernel-approve-card={plugin.id}>
      <span className={styles.warnLine}>
        批准后，该插件的代码将载入当前进程，与运行时拥有相同权限且不受沙箱约束：它可以读取本机上的
        凭据，也可以修改运行时本身。上方的注册声明由插件自行提供，运行时无法据此限制它的实际行为。
      </span>
      <span className={styles.warnLine}>请仅在已亲自审阅该目录下的代码后再继续。</span>
      <div className={styles.warnActions}>
        <Button size="small" data-kernel-approve-cancel={plugin.id} onClick={props.onCancel}>
          取消
        </Button>
        <Button
          size="small"
          type="primary"
          danger
          data-kernel-approve-confirm={plugin.id}
          onClick={() => {
            props.onCancel();
            // **交出去的是卡片上那一份摘要**：宿主拿它与磁盘上重算的对一遍，
            // 对不上就当场拒绝——他批的是这一份内容，不是这个名字。
            approve(plugin.id, plugin.digest);
          }}
        >
          已审阅该目录下的代码，确认批准
        </Button>
      </div>
    </div>
  );
}
