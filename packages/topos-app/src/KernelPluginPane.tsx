import { Button } from 'antd';
import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';

import type {
  KernelPluginRejection,
  KernelPluginRow,
  KernelPluginRegisters,
} from './kernel-plugin-commands.js';
import styles from './kernel-plugin-pane.module.css';

/**
 * **内核级插件的授信这一屏**（D7 在桌面上的落点）。
 *
 * ## 它与旁边那一组是两种东西
 *
 * 能力块与 core 编译期链接、由组合根装配，停用 = **下次运行不装**，而且随时拨得回来；
 * 内核级插件是**运行时从 `<home>/plugins/` 发现并 `import` 进来的**——进去那一刻它就
 * 能读到这台机器上的凭证，也能改运行时本身，而且**收不回来**（ESM 没有卸载，真要收回
 * 得关掉客户端重开）。两者同进程、同信任级，差别在那一下**是不是可逆的**。
 * 它唯一的闸就是这一次点头。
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
 * 第一下只把后果摆出来。理由是这是一次授权，而**授权不该是一次手滑**——
 * 尤其它还是这一页上唯一一个点下去就收不回来的动作。
 */
export function KernelPluginPane(props: {
  plugins: readonly KernelPluginRow[];
  rejected?: readonly KernelPluginRejection[];
  /** 批准并加载。**交出去的是卡片上那一份摘要**，理由见 `kernel-plugin-commands.ts`。 */
  onApprove?: ((id: string, digest: string) => void) | undefined;
}) {
  const [pending, setPending] = useState<string>('');
  const rejected = props.rejected ?? [];
  /*
   * **一个内核插件都没有就整组不出现。** 绝大多数机器上一个都没装，摆一块
   * "暂无"只是噪音；而这一组的存在本身就是一句话——"这台机器上有与 core 同权限
   * 的第三方代码"，那句话不该在没有对象时被说出来。
   */
  if (props.plugins.length === 0 && rejected.length === 0) {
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
      <div className={styles.grid}>
        {props.plugins.map((plugin) => (
          <KernelCard
            key={plugin.id}
            plugin={plugin}
            confirming={pending === plugin.id}
            {...(props.onApprove === undefined ? {} : { onApprove: props.onApprove })}
            onAsk={() => {
              setPending(plugin.id);
            }}
            onCancel={() => {
              setPending('');
            }}
          />
        ))}
        {rejected.map((one) => (
          <div key={one.id} className={styles.brokenCard} data-kernel-broken={one.id}>
            <span className={styles.name}>{one.id}</span>
            <span className={styles.path}>{one.root}</span>
            {/*
             * **坏清单只给不出批准入口，但一定要露面**：那份声明本身就是坏的，
             * 点下去等于批一份谁也没看过的东西；而看不见就修不动。
             */}
            <span className={styles.reason}>{one.error}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** 三张注册表在卡片上的中文名。**顺序即念给用户听的顺序**，与命令行那张卡一致。 */
/*
 * **写成映射类型，漏一档当场编译不过。**
 *
 * 此前它是一个手列的元组数组：`KernelPluginRegisters` 上加一档而这里不补一行，
 * 不会有任何一处报错——卡片少念一类，而用户读到的是「它只注册这三样」。
 * `experts` 与 `ui` 就是这么差点漏掉的，而 `ui` 那一档决定这个包的 `ui/index.js`
 * 发不发得出去，那段 JS 与本应用同 realm、同权限。
 *
 * 顺序即渲染顺序（字符串键按插入序）。**新的两档排在后面**：它们是后加的，
 * 排到前面会让既有用户觉得卡片换了个样子。
 */
const REGISTER_LABELS: Readonly<Record<keyof KernelPluginRegisters, string>> = {
  tools: '工具',
  events: '模型可见事件',
  interceptors: '拦截点',
  experts: '专家',
  ui: '界面代码',
};

const REGISTER_ROWS = Object.entries(REGISTER_LABELS) as readonly (readonly [
  keyof KernelPluginRegisters,
  string,
])[];

/** 机检得到的那一串：`tools:a,b;events:...;interceptors:...`。 */
function registersAttr(registers: KernelPluginRegisters): string {
  return REGISTER_ROWS.map(([key]) => `${key}:${registers[key].join(',')}`).join(';');
}

function KernelCard(props: {
  plugin: KernelPluginRow;
  confirming: boolean;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onAsk: () => void;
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
          <div key={key} className={styles.fact}>
            <dt className={styles.factLabel}>{label}</dt>
            <dd className={styles.chips}>
              {plugin.registers[key].length === 0 ? (
                <span className={styles.none}>无</span>
              ) : (
                plugin.registers[key].map((one) => (
                  <span key={one} className={styles.chip}>
                    {one}
                  </span>
                ))
              )}
            </dd>
          </div>
        ))}
      </dl>
      <KernelActions {...props} />
    </div>
  );
}

/** 三档事实：已装进这个进程 · 已批准（等下一轮装配）· 内容变了。未批过的不给徽标。 */
function KernelBadge(props: { plugin: KernelPluginRow }) {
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

function KernelActions(props: {
  plugin: KernelPluginRow;
  confirming: boolean;
  onApprove?: ((id: string, digest: string) => void) | undefined;
  onAsk: () => void;
  onCancel: () => void;
}) {
  const plugin = props.plugin;
  const approve = props.onApprove;
  /*
   * 已经装进这个进程的那个不再给入口：它已经跑起来了，此刻"批准"这个动作没有
   * 对象——真正要收回它得关掉客户端，而那句话不该伪装成一个按钮。
   */
  if (approve === undefined || plugin.loaded) {
    return null;
  }
  if (!props.confirming) {
    return (
      <div className={styles.actions}>
        <Button size="small" type="primary" data-kernel-approve={plugin.id} onClick={props.onAsk}>
          {plugin.state === 'changed' ? '重新批准并加载' : '批准并加载'}
        </Button>
      </div>
    );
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
