import koffi from 'koffi';
import { PluginPortError } from '../network.js';
import type { NativeSecretBackend } from './secrets.js';

const SERVICE = 'topos.plugin.credentials.v1';
function unavailable(): never {
  throw new PluginPortError(
    'SECRETS_UNAVAILABLE',
    '系统凭证存储当前不可用。请解锁系统钥匙串后重试，或使用无需凭证的来源。',
  );
}
function macSecrets(): NativeSecretBackend {
  const lib = koffi.load('/System/Library/Frameworks/Security.framework/Security');
  const find = lib.func(
    'int32_t SecKeychainFindGenericPassword(void *, uint32_t, const char *, uint32_t, const char *, _Out_ uint32_t *, _Out_ void **, _Out_ void **)',
  );
  const add = lib.func(
    'int32_t SecKeychainAddGenericPassword(void *, uint32_t, const char *, uint32_t, const char *, uint32_t, const void *, void *)',
  );
  const modify = lib.func(
    'int32_t SecKeychainItemModifyAttributesAndData(void *, void *, uint32_t, const void *)',
  );
  const remove = lib.func('int32_t SecKeychainItemDelete(void *)');
  const free = lib.func('int32_t SecKeychainItemFreeContent(void *, void *)');
  const release = koffi
    .load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    .func('void CFRelease(void *)');
  const copyDefault = lib.func('int32_t SecKeychainCopyDefault(_Out_ void **)');
  const getStatus = lib.func('int32_t SecKeychainGetStatus(void *, _Out_ uint32_t *)');
  function assertUnlocked() {
    const keychain: unknown[] = [null];
    if (copyDefault(keychain) !== 0 || keychain[0] === null) {
      unavailable();
    }
    try {
      const status = [0];
      if (getStatus(keychain[0], status) !== 0 || ((status[0] ?? 0) & 1) === 0) {
        unavailable();
      }
    } finally {
      release(keychain[0]);
    }
  }
  function lookup(account: string) {
    assertUnlocked();
    const size = [0];
    const bytes: unknown[] = [null];
    const item: unknown[] = [null];
    const status: number = find(
      null,
      Buffer.byteLength(SERVICE),
      SERVICE,
      account.length,
      account,
      size,
      bytes,
      item,
    );
    if (status === -25300) {
      return null;
    }
    if (status !== 0) {
      return unavailable();
    }
    try {
      return {
        value:
          size[0] === 0
            ? ''
            : Buffer.from(koffi.decode(bytes[0], 'uint8_t', size[0]!) as Uint8Array).toString(
                'utf8',
              ),
        item: item[0],
      };
    } finally {
      free(null, bytes[0]);
    }
  }
  return macActions({ lookup, add, modify, remove, release });
}

type NativeCall = ReturnType<ReturnType<typeof koffi.load>['func']>;
function macActions(api: {
  readonly lookup: (account: string) => { value: string; item: unknown } | null;
  readonly add: NativeCall;
  readonly modify: NativeCall;
  readonly remove: NativeCall;
  readonly release: NativeCall;
}): NativeSecretBackend {
  const { lookup, add, modify, remove, release } = api;
  return {
    async get(account) {
      const found = lookup(account);
      if (found === null) {
        return null;
      }
      release(found.item);
      return found.value;
    },
    async set(account, value) {
      const bytes = Buffer.from(value);
      const found = lookup(account);
      if (found === null) {
        if (
          add(
            null,
            Buffer.byteLength(SERVICE),
            SERVICE,
            account.length,
            account,
            bytes.length,
            bytes,
            null,
          ) !== 0
        ) {
          unavailable();
        }
      } else {
        try {
          if (modify(found.item, null, bytes.length, bytes) !== 0) {
            unavailable();
          }
        } finally {
          release(found.item);
        }
      }
    },
    async delete(account) {
      const found = lookup(account);
      if (found !== null) {
        try {
          if (remove(found.item) !== 0) {
            unavailable();
          }
        } finally {
          release(found.item);
        }
      }
    },
  };
}
function windowsSecrets(): NativeSecretBackend {
  const lib = koffi.load('advapi32.dll');
  const credential = koffi.struct({
    flags: 'uint32_t',
    type: 'uint32_t',
    target: 'void *',
    comment: 'void *',
    lastWritten: 'uint64_t',
    size: 'uint32_t',
    bytes: 'void *',
    persist: 'uint32_t',
    attributeCount: 'uint32_t',
    attributes: 'void *',
    alias: 'void *',
    username: 'void *',
  });
  const read = lib.func('int __stdcall CredReadW(const void *, uint32_t, uint32_t, _Out_ void **)');
  const write = lib.func('int __stdcall CredWriteW(const void *, uint32_t)');
  const remove = lib.func('int __stdcall CredDeleteW(const void *, uint32_t, uint32_t)');
  const free = lib.func('void __stdcall CredFree(void *)');
  const lastError = koffi.load('kernel32.dll').func('uint32_t __stdcall GetLastError()');
  const target = (account: string) => Buffer.from(`${SERVICE}/${account}\0`, 'utf16le');
  return {
    async get(account) {
      const out: unknown[] = [null];
      if (read(target(account), 1, 0, out) === 0) {
        return lastError() === 1168 ? null : unavailable();
      }
      try {
        const found = koffi.decode(out[0], credential) as { bytes: unknown; size: number };
        return Buffer.from(koffi.decode(found.bytes, 'uint8_t', found.size) as Uint8Array).toString(
          'utf8',
        );
      } finally {
        free(out[0]);
      }
    },
    async set(account, value) {
      const bytes = Buffer.from(value);
      const name = target(account);
      const data = Buffer.alloc(koffi.sizeof(credential));
      koffi.encode(data, credential, {
        flags: 0,
        type: 1,
        target: name,
        comment: null,
        lastWritten: 0n,
        size: bytes.length,
        bytes,
        persist: 2,
        attributeCount: 0,
        attributes: null,
        alias: null,
        username: null,
      });
      if (write(data, 0) === 0) {
        unavailable();
      }
    },
    async delete(account) {
      if (remove(target(account), 1, 0) === 0 && lastError() !== 1168) {
        unavailable();
      }
    },
  };
}
export function systemSecrets(): NativeSecretBackend {
  if (process.platform === 'darwin') {
    return macSecrets();
  }
  if (process.platform === 'win32') {
    return windowsSecrets();
  }
  return unavailable();
}
