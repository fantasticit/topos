import type { PluginInstallation, PluginProcessContext } from '@topos/core';
import { createSkinWatchPool } from './skin-watch.js';

interface SubscriberFacts {
  observeSubscribers(listener: (count: number) => void): () => void;
  notifyConfiguration(namespace: string): void;
}

function subscriberFacts(value: unknown): value is SubscriberFacts {
  return (
    typeof value === 'object' &&
    value !== null &&
    'observeSubscribers' in value &&
    typeof value.observeSubscribers === 'function' &&
    'notifyConfiguration' in value &&
    typeof value.notifyConfiguration === 'function'
  );
}

export function installThemeWatch(context: PluginProcessContext): PluginInstallation {
  const facts = context.adapters.host;
  if (!subscriberFacts(facts)) {
    return;
  }
  const pool = createSkinWatchPool({
    home: () => context.process.home,
    onChange: () => facts.notifyConfiguration('desktop'),
  });
  let release: (() => void) | undefined;
  const detach = facts.observeSubscribers((count) => {
    if (count > 0) {
      release ??= pool.retain();
    } else {
      release?.();
      release = undefined;
    }
  });
  return () => {
    detach();
    release?.();
    release = undefined;
    pool.close();
  };
}
