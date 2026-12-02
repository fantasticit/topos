import { useEffect, useRef, useState } from 'react';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';

interface PrivacyView {
  readonly phase: 'visible' | 'covered';
  readonly generation: number;
}
const INPUT_EVENTS = [
  'keydown',
  'keyup',
  'pointerdown',
  'pointerup',
  'click',
  'dblclick',
  'contextmenu',
];
export function useDesktopPrivacy(bridge: HostBridge | undefined) {
  const [record, setRecord] = useState<{ bridge: HostBridge; value: PrivacyView } | null>(null);
  const snapshot = record?.bridge === bridge ? (record?.value ?? null) : null;
  const [error, setError] = useState(false);
  const connection = useRef<PrivacyConnection | null>(null);
  useEffect(() => {
    if (!bridge) {
      return undefined;
    }
    setRecord(null);
    setError(false);
    const current = new PrivacyConnection(
      bridge,
      (value) => setRecord({ bridge, value }),
      setError,
    );
    connection.current = current;
    return () => {
      current.close();
      if (connection.current === current) {
        connection.current = null;
      }
    };
  }, [bridge]);
  return {
    covered: bridge !== undefined && (error || snapshot?.phase !== 'visible'),
    loading: snapshot === null,
    error,
    retry: () => connection.current?.read(),
    resume: (trusted: boolean) => connection.current?.resume(trusted),
  };
}

/** 一个窗口的握手和输入吞并归属同一连接，收场后不接收迟到结果。 */
class PrivacyConnection {
  private readonly session: PrivacySession = {
    snapshot: null,
    active: true,
    activityAt: 0,
    swallowPointer: false,
    swallowKey: '',
  };
  private generation = 0;
  private coverPending = false;
  private readonly windowId = crypto.randomUUID();
  private readonly input: (event: Event) => void;
  private readonly unsubscribe: () => void;
  private readonly tick: number;
  constructor(
    private readonly bridge: HostBridge,
    private readonly onSnapshot: (value: PrivacyView) => void,
    private readonly onError: (error: boolean) => void,
  ) {
    this.input = privacyInput(bridge, this.session, this.accept, () => this.fail());
    for (const type of INPUT_EVENTS) {
      window.addEventListener(type, this.input, true);
    }
    window.addEventListener('desktop-privacy-cover', this.cover);
    this.unsubscribe = bridge.subscribe((event) => {
      if (event.type === 'desktop') {
        this.read();
      }
    });
    this.tick = window.setInterval(this.read, 1000);
    void bridge
      .call('desktop.privacy.register', { windowId: this.windowId })
      .then(this.accept)
      .catch(() => this.fail());
  }
  private fail() {
    if (this.session.active) {
      this.session.snapshot = null;
      this.onError(true);
    }
  }
  private readonly accept = (value: unknown) => {
    const state = value as PrivacyView;
    if (
      !state ||
      !['visible', 'covered'].includes(state.phase) ||
      !Number.isSafeInteger(state.generation)
    ) {
      throw new Error('PRIVACY_INVALID');
    }
    if (
      !this.session.active ||
      (this.coverPending && state.phase === 'visible') ||
      state.generation < this.generation
    ) {
      return;
    }
    this.generation = state.generation;
    this.session.snapshot = state;
    this.onSnapshot(state);
    this.onError(false);
  };
  readonly read = () => {
    void this.bridge
      .call('desktop.privacy.read')
      .then(this.accept)
      .catch(() => this.fail());
  };
  private readonly cover = () => {
    this.coverPending = true;
    this.session.snapshot = { phase: 'covered', generation: this.generation };
    this.onSnapshot(this.session.snapshot);
    void this.bridge
      .call('desktop.privacy.cover')
      .then((value) => {
        this.coverPending = false;
        this.accept(value);
      })
      .catch(() => this.fail());
  };
  resume(trusted: boolean) {
    if (!trusted) {
      return;
    }
    void this.bridge
      .call('desktop.privacy.input', { trusted: true, intentional: true })
      .then((value) => this.accept((value as { snapshot: unknown }).snapshot))
      .catch(() => this.fail());
  }
  close() {
    this.session.active = false;
    this.unsubscribe();
    window.clearInterval(this.tick);
    for (const type of INPUT_EVENTS) {
      window.removeEventListener(type, this.input, true);
    }
    window.removeEventListener('desktop-privacy-cover', this.cover);
    void this.bridge
      .call('desktop.privacy.unregister', { windowId: this.windowId })
      .catch(() => undefined);
  }
}

interface PrivacySession {
  snapshot: PrivacyView | null;
  active: boolean;
  activityAt: number;
  swallowPointer: boolean;
  swallowKey: string;
}
function privacyInput(
  bridge: HostBridge,
  session: PrivacySession,
  accept: (value: unknown) => void,
  onError: () => void,
) {
  const consume = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const input = (event: Event) => {
    if (event.target instanceof Element && event.target.closest('[data-privacy-retry]')) {
      return;
    }
    const key = event as KeyboardEvent;
    if (event.type === 'keyup' && key.code === session.swallowKey) {
      consume(event);
      session.swallowKey = '';
      return;
    }
    if (
      session.swallowPointer &&
      ['pointerup', 'click', 'dblclick', 'contextmenu'].includes(event.type)
    ) {
      consume(event);
      if (event.type === 'click' || event.type === 'contextmenu') {
        session.swallowPointer = false;
      }
      return;
    }
    if (event.type !== 'keydown' && event.type !== 'pointerdown') {
      return;
    }
    if (
      !event.isTrusted ||
      key.isComposing ||
      ['Shift', 'Alt', 'Control', 'Meta'].includes(key.key)
    ) {
      return;
    }
    const covered = session.snapshot?.phase !== 'visible';
    if (covered) {
      consume(event);
      if (event.type === 'pointerdown') {
        session.swallowPointer = true;
      } else {
        session.swallowKey = key.code;
      }
    }
    if (!covered && Date.now() - session.activityAt < 1000) {
      return;
    }
    session.activityAt = Date.now();
    void bridge
      .call('desktop.privacy.input', { trusted: true, intentional: true })
      .then((result) => accept((result as { snapshot: unknown }).snapshot))
      .catch(() => {
        if (session.active && covered) {
          onError();
        }
      });
  };
  return input;
}
