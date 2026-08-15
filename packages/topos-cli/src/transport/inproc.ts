/**
 * 同进程传输（design D1，tasks 2.2）。
 *
 * 命令行默认在同一个进程里跑运行时，但**帧仍然要被编码成一行文本、再被解码回来**。
 * 这不是形式主义：不这么做，命令行验证的就只是自己的函数调用约定，
 * 而协议里真正容易出错的东西一个都碰不到——
 *
 *  - `undefined` 字段在 JSON 里会**消失**（`{ reason: undefined }` 编码后没有 `reason`）；
 *  - `Date`、`Map`、类实例过不去，直接传引用时它们工作得好好的；
 *  - 未知事件类型该不该走逃生舱，只有解码器说了算；
 *  - 版本不匹配该不该拒绝整帧，只有解码器说了算；
 *  - 发送方**改动已发出的对象**在直传下会追溯性地改变接收方看到的东西。
 *
 * 三条实现取舍：
 *
 *  1. **交付是异步的**（`queueMicrotask`）。同步交付会让"发帧"和"处理帧"共用一个调用栈，
 *     于是任何顺序依赖 bug 都被这条栈掩盖，换成真管道时才爆。
 *  2. **保序**。一条队列按入队顺序排干，不允许后发的帧插到前面——`seq` 的语义指望它。
 *  3. **两根线各自独立**。客户端写的行只有服务端读得到，反之亦然；一根线的关闭
 *     不牵连另一根的已入队帧，因为真实链路就是这样。
 */
import { createClientTransport, createServerTransport } from './codec-pipe.js';
import { createEmitter, createLatch } from './emitter.js';
import type { TransportPair, Unsubscribe, WireCloseReason, WireLine, WirePort } from './types.js';

/** 调度一次异步交付。注入它就能在测试里把"下一拍"变成确定性的。 */
export type DeliverySchedule = (task: () => void) => void;

export interface InProcessOptions {
  readonly schedule?: DeliverySchedule;
}

/**
 * 一根单向的内存线：`push` 端写行，`port` 端读行。
 *
 * 队列 + 排干标志，而不是每行 `queueMicrotask` 一次：后者在高频增量下会产出
 * 成千上万个微任务，且**不保证与入队同序**（同序是靠队列本身，不是靠调度器）。
 */
interface Channel {
  push(line: WireLine): void;
  readonly port: Pick<WirePort, 'onLine' | 'onClose'>;
  closeRemote(reason: WireCloseReason): void;
}

function createChannel(schedule: DeliverySchedule): Channel {
  const lines = createEmitter<WireLine>();
  const closing = createLatch<WireCloseReason>();
  const queue: WireLine[] = [];
  let draining = false;

  const drain = (): void => {
    draining = false;
    // 排干时再取 length：排干过程中新入队的行由下一次 drain 处理，
    // 避免一条不断自我投喂的链把微任务队列锁死。
    const batch = queue.splice(0, queue.length);
    for (const line of batch) {
      if (closing.settled) {
        return;
      }
      lines.emit(line);
    }
  };

  return {
    push(line: WireLine): void {
      if (closing.settled) {
        return;
      }
      queue.push(line);
      if (!draining) {
        draining = true;
        schedule(drain);
      }
    },
    port: {
      onLine: (listener) => lines.add(listener),
      onClose: (listener) => closing.add(listener),
    },
    closeRemote(reason: WireCloseReason): void {
      closing.settle(reason);
    },
  };
}

/** 把两根单向线捆成一端的双向 `WirePort`。 */
function portOf(outbound: Channel, inbound: Channel): WirePort {
  return {
    write: (line) => {
      outbound.push(line);
    },
    onLine: (listener): Unsubscribe => inbound.port.onLine(listener),
    onClose: (listener): Unsubscribe => inbound.port.onClose(listener),
    close: async (): Promise<void> => {
      // 本端关闭 = 对端读不到新行了。**只关自己写的那根**，
      // 对端已经写给我们、还排在队列里的行不该因此蒸发。
      outbound.closeRemote({ origin: 'remote', detail: '对端已关闭同进程传输' });
    },
  };
}

/**
 * 造一对同进程的端。返回的两端**必须经完整编解码通信**——
 * 它们之间唯一的通道是 `WireLine`（字符串），没有第二条路。
 */
export function createInProcessTransportPair(options: InProcessOptions = {}): TransportPair {
  const schedule = options.schedule ?? queueMicrotask;
  const clientToServer = createChannel(schedule);
  const serverToClient = createChannel(schedule);

  return {
    client: createClientTransport(portOf(clientToServer, serverToClient)),
    server: createServerTransport(portOf(serverToClient, clientToServer)),
  };
}
