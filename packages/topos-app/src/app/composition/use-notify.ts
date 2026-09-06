/**
 * 把通知**接到真实的会话状态上**。策略在 `notify-policy.ts`，投递在 `notify.ts`，
 * 这一层只做一件事：拿住上一份快照，与新的一份比。
 *
 * ## 为什么焦点在这里读，而不是在策略里
 *
 * 策略是纯函数——它不该认识 `document`。而焦点必须**在事件发生的那一刻**读：
 * 用户在前台看着任务跑完、然后切走，回来不该收到一条「任务完成」。把焦点当成
 * 策略的入参，这条时序才说得清楚（`notify-policy.ts` 的判据 3）。
 *
 * ## 首帧不补发
 *
 * 上一份快照缺省是空表，而策略里「上一份里没有的会话不发」那条正好覆盖了首帧：
 * 刚连上宿主拿到一屏历史会话时，不会把历史上失败过的每一条都弹出来。
 */
import { useEffect, useRef } from 'react';

import { type UiSession } from '@/features/conversation/model/index.js';
import { deliverNotification } from '../../platform/desktop/notify.js';
import { notificationsFor } from './notify-policy.js';

/**
 * 观察会话清单，该弹的时候弹。
 *
 * **不返回任何东西**：这是一条副作用线，没有界面。发不出去（没授权、没有任何一条
 * 投递路径）由 `deliverNotification` 如实返回，这里不假装成功也不重试——重试一条
 * 用户已经拒绝过的通知只会更烦人。
 */
export function useSessionNotifications(sessions: readonly UiSession[], enabled = true): void {
  const previous = useRef<readonly UiSession[]>([]);
  useEffect(() => {
    const before = previous.current;
    previous.current = sessions;
    if (!enabled) {
      return;
    }
    /*
     * `hasFocus` 在没有 `document` 的环境（服务端渲染、某些测试宿主）里不存在。
     * 取不到时按**在前台**处理：宁可漏一条，也不要在用户正看着屏幕时弹一堆。
     */
    const focused = typeof document?.hasFocus === 'function' ? document.hasFocus() : true;
    for (const notification of notificationsFor({ before, after: sessions, focused })) {
      void deliverNotification(window, {
        title: notification.title,
        body: notification.body,
      });
    }
  }, [sessions, enabled]);
}
