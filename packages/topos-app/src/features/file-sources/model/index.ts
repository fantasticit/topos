/** 通用文件来源的纯数据那一半：别的功能的模型层只许引这一份。 */
export {
  fileKeyOf,
  filePageOf,
  fileSourcesOf,
  sourceOfOwner,
  type FileEntry,
  type FilePage,
  type FileRef,
  type FileSource,
} from '@/features/file-sources/model/file-sources.js';
export {
  fileOwnerIndexOf,
  liveFilesOf,
  withLiveFiles,
} from '@/features/file-sources/model/live-files.js';
export { openFileTarget, type OpenedFile } from '@/features/file-sources/model/open-file.js';
