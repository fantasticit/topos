/** 兼容存量头像引用：只负责从引用中还原内容寻址对象定位符。 */
import path from 'node:path';

const BLOB_PREFIX = 'topos-blob-';
const VERSIONED_BLOB_PREFIX = `${BLOB_PREFIX}v1-`;
const LEGACY_LOCATOR = /^[0-9a-f]{64}$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;

/** 工作区头像引用若由本宿主管理，回出其中不透明的对象定位符。 */
export function managedAvatarLocator(relative: string): string | undefined {
  const filename = path.posix.basename(relative);
  const ext = path.posix.extname(filename);
  if (filename.startsWith(VERSIONED_BLOB_PREFIX)) {
    const encoded = filename.slice(VERSIONED_BLOB_PREFIX.length, filename.length - ext.length);
    if (!BASE64URL.test(encoded)) {
      return undefined;
    }
    const locator = Buffer.from(encoded, 'base64url').toString('utf16le');
    return Buffer.from(locator, 'utf16le').toString('base64url') === encoded ? locator : undefined;
  }
  if (!filename.startsWith(BLOB_PREFIX)) {
    return undefined;
  }
  const locator = filename.slice(BLOB_PREFIX.length, filename.length - ext.length);
  return LEGACY_LOCATOR.test(locator) ? locator : undefined;
}
