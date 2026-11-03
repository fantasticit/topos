import {
  updateConnectionHealth,
  updateDelivery,
  interruptedDeliveryState,
  recoverInterruptedWork,
} from './engine-state.js';
import { settleAnswer } from './remote-answer.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { acceptMessage, type InboundMessage } from './inbox.js';
import { ConnectorAuthenticationError, DeliveryError, deliveryAfterError } from './outbox.js';
import { checkedAdapters, retireAdapters, requireAdapter } from './adapter-lifecycle.js';
import {
  allowedTarget,
  bindingOf,
  pendingForSession,
  deliveryOf,
  deliveryPayloadOf,
  sendableMessage,
} from './engine-records.js';
import { identityOf } from './identity.js';
import type {
  Binding,
  Connection,
  ConnectorAdapter,
  ConnectorAttachment,
  ConnectorStore,
  InboxItem,
  TaskDispatch,
} from './types.js';

export class ConnectorEngine {
  private controller = new AbortController();
  private readonly polling = new Map<string, AbortController>();
  private readonly busy = new Set<string>();
  private readonly sending = new Set<string>();
  private loop: Promise<void> | undefined;
  private adapterList: readonly ConnectorAdapter[];
  private retirementPending?: readonly ConnectorAdapter[];
  constructor(
    readonly store: ConnectorStore,
    adapters: readonly ConnectorAdapter[],
    private readonly dispatch: TaskDispatch,
  ) {
    this.adapterList = checkedAdapters(adapters);
  }

  get adapters(): readonly ConnectorAdapter[] {
    return this.adapterList;
  }

  get needsAdapterRetirement(): boolean {
    return this.retirementPending !== undefined;
  }

  adapter(provider: string): ConnectorAdapter {
    return requireAdapter(this.adapterList, provider);
  }

  /**
   * 找不到就是找不到，不抛。
   *
   * **收尾用的是这一个**：关通道、清凭据这类动作在提供方已经被摘掉时照样得做完，
   * 而"提供方不在注册表"恰恰是它们最常见的触发场景（插件被停用）。用 {@link adapter}
   * 会让收尾从中途抛出去，把状态停在改了一半的地方。
   */
  tryAdapter(provider: string): ConnectorAdapter | undefined {
    return this.adapterList.find((one) => one.definition.id === provider);
  }

  /**
   * 原子替换当前进程可用的提供方。被停用插件的连接保留在配置中，但立即停止接收，
   * 在插件恢复之前不再产生新的发送尝试。
   */
  async replaceAdapters(adapters: readonly ConnectorAdapter[]): Promise<void> {
    const next = checkedAdapters(adapters);
    const previous = this.retirementPending ?? this.adapterList;
    this.adapterList = next;
    try {
      await retireAdapters(this.store, previous, next, (id) => this.interrupt(id));
      delete this.retirementPending;
    } catch (error) {
      this.retirementPending = previous;
      throw error;
    }
  }

  async ingest(connectionId: string, messages: InboundMessage[], cursor: string): Promise<void> {
    const contexts: { id: string; context: string }[] = [];
    await this.store.update((state) => {
      const connection = state.connections.find((one) => one.id === connectionId);
      if (connection === undefined || connection.suspended === true || !connection.receive) {
        return;
      }
      const seen = state.inbox
        .filter((one) => one.connectionId === connectionId)
        .map((one) => one.id);
      let pending = state.inbox.filter(
        (one) => one.connectionId === connectionId && ['pending', 'running'].includes(one.state),
      ).length;
      for (const message of messages) {
        if (
          connection.receiveAfter !== undefined &&
          message.receivedAt !== undefined &&
          message.receivedAt <= connection.receiveAfter
        ) {
          continue;
        }
        const id = identityOf(connectionId, message.conversation, message.sender, message.id);
        if (!acceptMessage(connection, { ...message, id }, [])) {
          continue;
        }
        const binding = bindingOf(state, connection, message);
        const answerRequestId = this.dispatch.pendingAnswerId?.(connection, binding);
        const { context, ...publicMessage } = message;
        if (context !== undefined) {
          contexts.push({ id: binding.id, context });
        }
        if (seen.includes(id)) {
          continue;
        }
        if (pending >= 100) {
          throw new Error('待执行任务已达到上限，暂不推进接收位置。');
        }
        state.inbox.push({
          id,
          connectionId,
          message: publicMessage,
          bindingId: binding.id,
          purpose: answerRequestId === undefined ? 'task' : 'answer',
          ...(answerRequestId === undefined ? {} : { answerRequestId }),
          state: 'pending',
        });
        seen.push(id);
        pending += 1;
      }
    });
    // 输入落盘先于上下文与游标；中断会重放整批，由来源标识去重。
    for (const item of contexts) {
      await this.store.writeSecret(`context:${item.id}`, { value: item.context });
    }
    await this.store.update((state) => {
      state.cursors[connectionId] = cursor;
    });
    await this.routeAnswers(connectionId);
  }

  async queueDelivery(
    bindingId: string,
    text: string,
    id: string = randomUUID(),
    attachments?: readonly ConnectorAttachment[],
  ): Promise<string> {
    if (!sendableMessage(text, attachments)) {
      throw new Error('消息为空或超过发送上限。');
    }
    await this.store.update((state) => {
      if (state.deliveries.some((one) => one.id === id)) {
        return;
      }
      const binding = state.bindings.find((one) => one.id === bindingId);
      const connection = state.connections.find((one) => one.id === binding?.connectionId);
      if (
        binding === undefined ||
        connection === undefined ||
        !allowedTarget(connection, binding)
      ) {
        throw new Error('收件目标未获允许或连接已删除。');
      }
      state.deliveries.push(
        deliveryOf(
          connection,
          bindingId,
          text,
          id,
          this.adapter(connection.provider).textLimit,
          attachments,
        ),
      );
    });
    return id;
  }

  async cancelDeliveries(bindingId: string, idPrefix: string): Promise<void> {
    await this.store.update((state) => {
      for (const delivery of state.deliveries) {
        if (
          delivery.bindingId === bindingId &&
          delivery.id.startsWith(idPrefix) &&
          ['pending', 'paused', 'failed', 'waiting-user'].includes(delivery.state)
        ) {
          delivery.state = 'cancelled';
        }
      }
    });
  }

  async drain(): Promise<void> {
    await this.routeAnswers();
    const state = await this.store.read();
    const bindings = new Set(
      state.inbox
        .filter(
          (one) => one.purpose !== 'answer' && (one.state === 'pending' || one.state === 'running'),
        )
        .map((one) => one.bindingId),
    );
    await Promise.all([...bindings].map((id) => this.runBinding(id)));
    await this.flush();
  }

  private async runBinding(bindingId: string): Promise<void> {
    const sessionId = (await this.store.read()).bindings.find(
      (one) => one.id === bindingId,
    )?.sessionId;
    if (sessionId === undefined || this.busy.has(sessionId)) {
      return;
    }
    this.busy.add(sessionId);
    try {
      while (!this.controller.signal.aborted) {
        const state = await this.store.read();
        const item = pendingForSession(state, sessionId);
        const binding = state.bindings.find((one) => one.id === item?.bindingId);
        const connection = state.connections.find((one) => one.id === binding?.connectionId);
        if (item === undefined || binding === undefined || connection === undefined) {
          return;
        }
        if (
          connection.suspended === true ||
          !connection.receive ||
          !allowedTarget(connection, binding)
        ) {
          return;
        }
        await this.store.update((next) => {
          const current = next.inbox.find((one) => one.id === item.id);
          if (current !== undefined) {
            current.state = 'running';
          }
        });
        await this.execute(connection, binding, item);
      }
    } finally {
      this.busy.delete(sessionId);
    }
  }

  private async routeAnswers(connectionId?: string): Promise<void> {
    if (this.dispatch.answer === undefined) {
      return;
    }
    const state = await this.store.read();
    const items = state.inbox.filter(
      (one) =>
        one.purpose === 'answer' &&
        one.state === 'pending' &&
        (connectionId === undefined || one.connectionId === connectionId),
    );
    for (const item of items) {
      const binding = state.bindings.find((one) => one.id === item.bindingId);
      const connection = state.connections.find((one) => one.id === item.connectionId);
      if (binding === undefined || connection === undefined) {
        continue;
      }
      const claimed = await this.store.update((next) => {
        const current = next.inbox.find((one) => one.id === item.id);
        if (current === undefined || current.state !== 'pending' || current.purpose !== 'answer') {
          return false;
        }
        current.state = 'running';
        return true;
      });
      if (!claimed) {
        continue;
      }
      let failed = false;
      let outcome: void | 'task' = undefined;
      try {
        outcome = await this.dispatch.answer(connection, binding, item);
      } catch {
        failed = true;
      }
      await settleAnswer(this.store, item.id, failed, outcome);
    }
  }

  private async execute(connection: Connection, binding: Binding, item: InboxItem): Promise<void> {
    let output: Exclude<Awaited<ReturnType<TaskDispatch>>, string>;
    let failed = false;
    try {
      const result = await this.dispatch(connection, binding, item);
      output = typeof result === 'string' ? { text: result } : result;
    } catch {
      output = { text: '任务未完成，请在桌面端查看任务记录后重试。' };
      failed = true;
    }
    if (this.controller.signal.aborted) {
      return;
    }
    /*
     * **适配器与附件都在事务外备好**。
     *
     * 这两句从前在 `store.update` 的回调里：提供方随插件停用被摘掉之后 `adapter()` 会抛，
     * 而它抛在事务回调里——整笔更新连同 `current.state = 'completed'` 一起回滚，收件项
     * 永远停在 `running`，`maintain` 每一拍都重新挑到它，无限空转且没有任何现象。
     * 事务回调里只许放纯粹的状态改写。
     */
    const textLimit = this.tryAdapter(connection.provider)?.textLimit;
    const payload = deliveryPayloadOf(output.text, output.attachments);
    await this.store.update((state) => {
      const current = state.inbox.find((one) => one.id === item.id);
      if (current === undefined) {
        return;
      }
      current.state = failed ? 'failed' : 'completed';
      if (output.suppressReply) {
        return;
      }
      const live = state.connections.find((one) => one.id === connection.id);
      if (live === undefined || textLimit === undefined || !allowedTarget(live, binding)) {
        return;
      }
      if (!state.deliveries.some((one) => one.id === item.id)) {
        state.deliveries.push(
          deliveryOf(live, binding.id, payload.text, item.id, textLimit, payload.attachments),
        );
      }
    });
  }

  async flush(): Promise<void> {
    const state = await this.store.read();
    for (const delivery of state.deliveries) {
      if (
        delivery.state !== 'pending' ||
        delivery.nextAttemptAt > Date.now() ||
        this.sending.has(delivery.connectionId)
      ) {
        continue;
      }
      this.sending.add(delivery.connectionId);
      try {
        await this.sendOne(delivery.id);
      } finally {
        this.sending.delete(delivery.connectionId);
      }
    }
  }

  private async sendOne(id: string): Promise<void> {
    const state = await this.store.read();
    const delivery = state.deliveries.find((one) => one.id === id);
    const connection = state.connections.find((one) => one.id === delivery?.connectionId);
    const binding = state.bindings.find((one) => one.id === delivery?.bindingId);
    if (
      delivery === undefined ||
      connection === undefined ||
      binding === undefined ||
      delivery.state !== 'pending'
    ) {
      return;
    }
    if (connection.suspended === true || !connection.send || !allowedTarget(connection, binding)) {
      return;
    }
    const credential = await this.store.readSecret(connection.id);
    if (credential === undefined) {
      return;
    }
    const context = (await this.store.readSecret(`context:${binding.id}`))?.value;
    const claimed = await this.store.update((next) => {
      const current = next.deliveries.find((one) => one.id === id);
      if (current === undefined || current.state !== 'pending') {
        return false;
      }
      current.state = 'sending';
      current.attempts += 1;
      return true;
    });
    if (!claimed) {
      return;
    }
    try {
      for (let index = delivery.acceptedParts; index < delivery.parts.length; index += 1) {
        const latest = (await this.store.read()).connections.find(
          (one) => one.id === connection.id,
        );
        if (
          latest === undefined ||
          latest.suspended === true ||
          !latest.send ||
          !allowedTarget(latest, binding)
        ) {
          await updateDelivery(this.store, id, (one) => {
            one.state = interruptedDeliveryState(latest);
          });
          return;
        }
        const adapter = this.adapter(connection.provider);
        await adapter.send(
          credential,
          binding,
          delivery.parts[index]!,
          context,
          this.controller.signal,
          index === delivery.parts.length - 1 ? delivery.attachments : undefined,
        );
        if (this.adapterList.find((one) => one.definition.id === connection.provider) !== adapter) {
          throw new DeliveryError('uncertain');
        }
        await updateDelivery(this.store, id, (one) => {
          one.acceptedParts = index + 1;
        });
      }
      await updateDelivery(this.store, id, (one) => {
        one.state = 'accepted';
      });
    } catch (error) {
      if (error instanceof ConnectorAuthenticationError) {
        /*
         * 令牌失效不是一次可以退避重投的失败：重投多少次它都不会自己回来。
         * 与接收那条路同一处置——把连接置为需重新授权，投递停在等待用户处理，
         * 用户重新授权之后可以原样重试。
         */
        await updateConnectionHealth(this.store, connection.id, 'auth-required');
        await updateDelivery(this.store, id, (one) => {
          // 已经发出去一部分的，重试会重复投递：停在要求先核对收件端的那一档。
          one.state = error.partial ? 'uncertain' : 'waiting-user';
        });
        return;
      }
      await updateDelivery(this.store, id, (one) => {
        one.state = deliveryAfterError(
          error instanceof DeliveryError ? error : { kind: 'uncertain' },
          one.attempts,
        );
        one.nextAttemptAt = Date.now() + 1000 * 2 ** one.attempts;
      });
    }
  }

  async start(): Promise<void> {
    if (this.loop !== undefined) {
      return;
    }
    this.controller = new AbortController();
    await recoverInterruptedWork(this.store);
    // 初始适配器未经过替换路径；启动时把重新可用的连接归位。
    await retireAdapters(this.store, [], this.adapterList, (id) => this.interrupt(id));
    this.loop = this.maintain();
  }

  private async maintain(): Promise<void> {
    while (!this.controller.signal.aborted) {
      try {
        const state = await this.store.read();
        for (const connection of state.connections) {
          if (
            connection.receive &&
            connection.suspended !== true &&
            !['configuration-required', 'auth-required'].includes(connection.health) &&
            !this.polling.has(connection.id)
          ) {
            const controller = new AbortController();
            this.polling.set(connection.id, controller);
            void this.poll(connection, controller)
              .catch(() => undefined)
              .finally(() => {
                controller.abort();
                this.polling.delete(connection.id);
              });
          }
        }
        void this.drain().catch(() => undefined);
        await delay(1000, undefined, { signal: this.controller.signal });
      } catch {
        if (this.controller.signal.aborted) {
          return;
        }
      }
    }
  }

  private async poll(connection: Connection, controller: AbortController): Promise<void> {
    while (!controller.signal.aborted && !this.controller.signal.aborted) {
      try {
        const current = (await this.store.read()).connections.find(
          (one) => one.id === connection.id,
        );
        if (
          current === undefined ||
          current.suspended === true ||
          !current.receive ||
          current.revision !== connection.revision
        ) {
          return;
        }
        const credential = await this.store.readSecret(connection.id);
        if (credential === undefined) {
          return;
        }
        const batch = await this.adapter(connection.provider).receive(
          credential,
          (await this.store.read()).cursors[connection.id] ?? '',
          controller.signal,
        );
        const live = (await this.store.read()).connections.find((one) => one.id === connection.id);
        if (controller.signal.aborted || live?.revision !== connection.revision) {
          return;
        }
        await this.ingest(connection.id, batch.messages, batch.cursor);
        await updateConnectionHealth(this.store, connection.id, 'ready');
      } catch (error) {
        if (controller.signal.aborted || this.controller.signal.aborted) {
          return;
        }
        if (error instanceof ConnectorAuthenticationError) {
          await updateConnectionHealth(this.store, connection.id, 'auth-required');
          return;
        }
        await updateConnectionHealth(this.store, connection.id, 'offline');
        try {
          await delay(5000, undefined, { signal: controller.signal });
        } catch {
          return;
        }
      }
    }
  }

  interrupt(id: string): void {
    this.polling.get(id)?.abort();
  }
  async stop(): Promise<void> {
    this.controller.abort();
    for (const controller of this.polling.values()) {
      controller.abort();
    }
    await this.loop;
    this.loop = undefined;
  }
}
