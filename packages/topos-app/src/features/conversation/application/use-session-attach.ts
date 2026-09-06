import type { ConversationService } from '@/features/conversation/model/conversation-service.js';
/**
 * **订阅用户此刻打开的那一条会话的帧，且只订它。**
 *
 * ## 它替掉了什么
 *
 * 拉工作区那一路从前对 `session.list` 里的**每一条**都 `attach`。而宿主收到 attach
 * 会把那条会话的整份日志投影成帧补过来（`history-replay.ts`），于是开场那一下的代价
 * 是**整个工作区的历史**：实测一个装了十一条会话的工作区推来两千零六十五帧、九百多
 * KB，其中十条的内容一眼都不会被看到。用户看到的是重开应用后卡顿、列表反复刷新、
 * 对话一行一行长出来。
 *
 * ## 晚订为什么不漏
 *
 * `attach` 本来就是**补齐**语义：从第 0 号帧起把内存里的帧全发一遍，再补一份未决名单
 * 与队列快照（`host.ts` 的 `attach`）。一条在后台跑着的会话，用户点开它的那一刻拿到
 * 的仍是完整的一段。
 *
 * 侧栏要的两样都不走帧：相位由 `status` **广播**、新会话由 `session` 广播，两者都不看
 * 订阅（`host.ts` 的 `broadcast`）。列表因此照常动。
 *
 * ## 为什么记账、以及账本为什么挂在连接上
 *
 * 重复 `attach` 会让宿主把那条会话的历史**再投影一遍**，屏幕上是一段长出两份的对话。
 * 而订阅账本在宿主那侧是**按连接**分组的（`ToposHost.attached` 的键是监听器），
 * 断线重连之后新连接一条都没订——沿用旧账本的后果是用户眼前这条会话再也收不到帧，
 * 且没有任何一处说得出这件事。所以换了 `service` 就换一本新账。
 */
import { useEffect, useRef } from 'react';

export function useSessionAttach(
  service: ConversationService | undefined,
  sessionId: string | null,
): void {
  const book = useRef<{ service: ConversationService | undefined; ids: Set<string> }>({
    service: undefined,
    ids: new Set(),
  });
  useEffect(() => {
    if (service === undefined || sessionId === null) {
      return;
    }
    if (book.current.service !== service) {
      book.current = { service, ids: new Set() };
    }
    if (book.current.ids.has(sessionId)) {
      return;
    }
    book.current.ids.add(sessionId);
    service.attach(sessionId);
  }, [service, sessionId]);
}
