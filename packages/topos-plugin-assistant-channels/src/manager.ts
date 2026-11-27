import { randomUUID } from 'node:crypto';
import type { ConnectorEngine } from './engine.js';
import { senderModeOf } from './sender-mode.js';
import type { AuthSession, AuthState, Connection, Credential } from './types.js';

interface Attempt {
  session: AuthSession;
  controller: AbortController;
  credential?: Credential;
  connectionId?: string;
  polling?: Promise<AuthState>;
}
export class ConnectorManager {
  private mutation: Promise<unknown> = Promise.resolve();
  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    const next = this.mutation.then(action);
    this.mutation = next.catch(() => undefined);
    return next;
  }
  configure(
    authId: string,
    draft: Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>,
    revision?: number,
  ): Promise<Connection> {
    return this.exclusive(() => this.configureNow(authId, draft, revision));
  }
  update(id: string, revision: number, patch: Pick<Connection, 'receive' | 'send'>): Promise<void> {
    return this.exclusive(() => this.updateNow(id, revision, patch));
  }
  remove(id: string, revision: number): Promise<void> {
    return this.exclusive(() => this.removeNow(id, revision));
  }
  private readonly attempts = new Map<string, Attempt>();
  constructor(readonly engine: ConnectorEngine) {}
  async list() {
    const state = await this.engine.store.read();
    return {
      catalog: this.engine.adapters.map((one) => one.definition),
      connections: state.connections,
      bindings: state.bindings,
      deliveries: state.deliveries.map(({ parts: _parts, ...one }) => one),
    };
  }
  async begin(provider: string, credential: Credential, connectionId?: string): Promise<AuthState> {
    for (const [id, one] of this.attempts) {
      if (
        one.session.state.expiresAt < Date.now() ||
        (connectionId !== undefined && one.connectionId === connectionId)
      ) {
        this.cancel(id);
        this.attempts.delete(id);
      }
    }
    if (this.attempts.size >= 20) {
      throw new Error('授权请求过多，请关闭已有授权窗口后重试。');
    }
    const id = randomUUID();
    const controller = new AbortController();
    const session = await this.engine
      .adapter(provider)
      .authorize(id, credential, controller.signal);
    this.attempts.set(id, {
      session,
      controller,
      ...(connectionId === undefined ? {} : { connectionId }),
    });
    if (session.state.status === 'confirmed') {
      return this.poll(id);
    }
    return { ...session.state };
  }
  async poll(id: string, code?: string): Promise<AuthState> {
    const attempt = this.requireAttempt(id);
    if (
      attempt.credential !== undefined ||
      ['cancelled', 'expired', 'failed'].includes(attempt.session.state.status)
    ) {
      return { ...attempt.session.state };
    }
    if (attempt.polling !== undefined) {
      return attempt.polling;
    }
    const polling = this.advance(attempt, code);
    attempt.polling = polling;
    try {
      return await polling;
    } finally {
      delete attempt.polling;
    }
  }
  private async advance(attempt: Attempt, code?: string): Promise<AuthState> {
    if (Date.now() >= attempt.session.state.expiresAt) {
      attempt.session.state.status = 'expired';
      return { ...attempt.session.state };
    }
    try {
      const next = await attempt.session.poll(attempt.controller.signal, code);
      if (attempt.controller.signal.aborted) {
        return { ...attempt.session.state };
      }
      if (Date.now() >= attempt.session.state.expiresAt) {
        attempt.session.state.status = 'expired';
        return { ...attempt.session.state };
      }
      attempt.session.state.status = next.status;
      if (next.account !== undefined) {
        attempt.session.state.account = next.account;
      }
      if (next.credential !== undefined) {
        attempt.credential = next.credential;
      }
    } catch {
      if (!attempt.controller.signal.aborted) {
        attempt.session.state.status = 'failed';
      }
    }
    return { ...attempt.session.state };
  }
  cancel(id: string): void {
    const one = this.requireAttempt(id);
    one.controller.abort();
    one.session.close();
    one.session.state.status = 'cancelled';
    if (one.credential !== undefined) {
      this.engine.adapter(one.session.state.provider).close?.(one.credential);
    }
    delete one.credential;
  }
  private async configureNow(
    authId: string,
    draft: Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>,
    revision?: number,
  ): Promise<Connection> {
    const one = this.requireAttempt(authId);
    if (
      one.session.state.status !== 'confirmed' ||
      one.credential === undefined ||
      Date.now() >= one.session.state.expiresAt
    ) {
      throw new Error('授权未完成或已过期，请重新连接。');
    }
    const adapter = this.engine.adapter(one.session.state.provider);
    if (!adapter.definition.capabilities.groups && draft.allowedGroups.length > 0) {
      throw new Error('此连接器不支持群聊。');
    }
    const { account } = one.session.state;
    const boundSenders = account ? [account] : [];
    const allowedSenders =
      senderModeOf(adapter.definition) === 'authenticated-account'
        ? boundSenders
        : draft.allowedSenders;
    if (allowedSenders.some((id) => id.trim() === '')) {
      throw new Error('成员 ID 不能为空。请移除空白项后重试。');
    }
    if (draft.workspaceId.trim() === '' || draft.name.trim() === '') {
      throw new Error('请填写连接名称并选择工作区。');
    }
    const id = one.connectionId ?? randomUUID();
    const existingConnections = (await this.engine.store.read()).connections;
    if (
      existingConnections.some(
        (item) =>
          item.id !== id &&
          item.provider === adapter.definition.id &&
          item.account === one.session.state.account,
      )
    ) {
      throw new Error('此账号已建立连接，请管理已有连接。');
    }
    const connection: Connection = {
      ...draft,
      ...(adapter.definition.setup?.requireAllowlist === true ? { requireAllowlist: true } : {}),
      ...(one.session.state.account === undefined ? {} : { account: one.session.state.account }),
      allowedSenders,
      id,
      provider: adapter.definition.id,
      revision: (revision ?? 0) + 1,
      health: 'ready',
    };
    if (one.connectionId !== undefined) {
      const current = (await this.engine.store.read()).connections.find((item) => item.id === id);
      if (current?.revision !== revision) {
        throw new Error('连接配置已更改，请刷新后重试。');
      }
      this.engine.interrupt(id);
    }
    if (one.controller.signal.aborted) {
      throw new Error('授权已取消，请重新连接。');
    }
    const previousSecret = await this.engine.store.readSecret(id);
    await this.engine.store.writeSecret(id, one.credential);
    try {
      await this.engine.store.update((state) => {
        if (one.controller.signal.aborted) {
          throw new Error('授权已取消，请重新连接。');
        }
        state.connections = state.connections.filter((item) => item.id !== id);
        state.connections.push(connection);
      });
    } catch (error) {
      await this.engine.store.writeSecret(id, previousSecret);
      throw error;
    }
    delete one.credential;
    this.attempts.delete(authId);
    return connection;
  }
  private async updateNow(
    id: string,
    revision: number,
    patch: Pick<Connection, 'receive' | 'send'>,
  ): Promise<void> {
    const before = (await this.engine.store.read()).connections.find((one) => one.id === id);
    const credential =
      before?.receive && !patch.receive ? await this.engine.store.readSecret(id) : undefined;
    await this.engine.store.update((state) => {
      const one = state.connections.find((item) => item.id === id);
      if (one === undefined || one.revision !== revision) {
        throw new Error('连接配置已更改，请刷新后重试。');
      }
      const resumed = !one.receive && patch.receive;
      Object.assign(one, patch);
      if (resumed) {
        one.receiveAfter = Date.now();
      }
      one.revision += 1;
      if (!one.send) {
        for (const delivery of state.deliveries) {
          if (delivery.connectionId === id && delivery.state === 'pending') {
            delivery.state = 'paused';
          }
        }
      }
    });
    this.engine.interrupt(id);
    if (before !== undefined && credential !== undefined) {
      this.engine.tryAdapter(before.provider)?.close?.(credential);
    }
  }
  private async removeNow(id: string, revision: number): Promise<void> {
    const credential = await this.engine.store.readSecret(id);
    let provider = '';
    await this.engine.store.update((state) => {
      const one = state.connections.find((item) => item.id === id);
      if (one === undefined || one.revision !== revision) {
        throw new Error('连接配置已更改，请刷新后重试。');
      }
      provider = one.provider;
      state.connections = state.connections.filter((item) => item.id !== id);
      for (const delivery of state.deliveries) {
        if (
          delivery.connectionId !== id ||
          ['accepted', 'failed', 'uncertain'].includes(delivery.state)
        ) {
          continue;
        }
        delivery.state = delivery.state === 'sending' ? 'uncertain' : 'cancelled';
      }
      for (const item of state.inbox) {
        if (item.connectionId === id && item.state === 'pending') {
          item.state = 'failed';
        }
      }
    });
    this.engine.interrupt(id);
    if (credential !== undefined) {
      // 提供方可能已经随插件停用被摘掉；删除仍要走完，凭据不许留在磁盘上。
      this.engine.tryAdapter(provider)?.close?.(credential);
    }
    await this.engine.store.writeSecret(id, undefined);
    const state = await this.engine.store.read();
    for (const binding of state.bindings.filter((one) => one.connectionId === id)) {
      await this.engine.store.writeSecret(`context:${binding.id}`, undefined);
    }
  }
  async retry(id: string, confirmUncertain = false): Promise<void> {
    await this.engine.store.update((state) => {
      const one = state.deliveries.find((item) => item.id === id);
      const retryable =
        one !== undefined &&
        (['paused', 'failed', 'waiting-user'].includes(one.state) ||
          (one.state === 'uncertain' && confirmUncertain));
      if (!retryable || one === undefined) {
        throw new Error('此投递不能重试；结果不确定的消息需要先核对收件端。');
      }
      const connection = state.connections.find((item) => item.id === one.connectionId);
      if (connection?.send !== true) {
        // 指路指到界面上真有的那个控件名（连接详情面板里的「发送消息」开关）。
        throw new Error(
          '此连接已停止发送，消息未重新发送。请先在连接详情中打开「发送消息」，然后重试。',
        );
      }
      if (connection.health === 'auth-required') {
        /*
         * 授权失效期间重试必然再次失败，而**已经发出去的那一部分收不回来**：
         * 引擎会从未前进的 `acceptedParts` 重发整片，对方会看到第二条重复消息。
         */
        throw new Error(
          '连接授权已失效，消息未重新发送。此时重试只会把已经发出的内容再发一遍。请先在连接详情中选择「重新授权与配置」完成授权，然后重试。',
        );
      }
      one.state = 'pending';
      one.attempts = 0;
      one.nextAttemptAt = 0;
    });
    await this.engine.flush();
  }
  async stop(): Promise<void> {
    for (const id of this.attempts.keys()) {
      this.cancel(id);
    }
    await this.engine.stop();
    for (const connection of (await this.engine.store.read()).connections) {
      const credential = await this.engine.store.readSecret(connection.id);
      if (credential !== undefined) {
        this.engine.tryAdapter(connection.provider)?.close?.(credential);
      }
    }
  }
  private requireAttempt(id: string): Attempt {
    const one = this.attempts.get(id);
    if (one === undefined) {
      throw new Error('授权请求已结束，请重新连接。');
    }
    return one;
  }
}
