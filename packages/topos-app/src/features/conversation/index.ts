export {
  composerFilesOf,
  unreferenceableComposerFileCount,
} from '@/features/conversation/model/composer/composer-files.js';
export { ActiveDock, type DockPluginInfo } from '@/features/conversation/ui/activity/ActiveDock.js';
export {
  TaskRowControlsContext,
  useTaskRowControls,
  type TaskRowControls,
  type TaskRowShortcut,
} from '@/features/conversation/ui/task-row-controls.js';
export {
  AttachmentPreviewContext,
  type AttachmentPreviewPort,
} from '@/features/conversation/ui/attachments/attachment-preview.js';
export { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
export {
  ComposerDock,
  type ComposerDockProps,
} from '@/features/conversation/ui/composer/ComposerDock.js';
export { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
export { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
export {
  RequestConfigurationProvider,
  type ConfigurationRenderer,
} from '@/features/conversation/ui/requests/RequestConfigurationProvider.js';
export { SidebarSessionRow } from '@/features/conversation/ui/SidebarSessionRow.js';
export { SubmitError, type SubmitErrorProps } from '@/features/conversation/ui/SubmitError.js';
export { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
export {
  PendingSteers,
  pendingSteersOf,
} from '@/features/conversation/ui/transcript/PendingSteers.js';
export { ConversationSearch } from '@/features/conversation/ui/transcript/ConversationSearch.js';
export { DerivedSessionLogProvider } from '@/features/conversation/ui/transcript/DerivedSessionLogView.js';
export {
  LiveInstanceProvider,
  type LiveInstancePort,
  type LiveInstanceSurfaceState,
} from '@/features/conversation/ui/transcript/live-instance-context.js';
export { PluginPresenceProvider } from '@/features/conversation/ui/transcript/plugin-card-context.js';
export { revealPluginCard } from '@/features/conversation/ui/transcript/reveal-card.js';
export { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';
export { latestReplyKeyOf } from '@/features/conversation/ui/transcript/unread-replies.js';

export { RequestInteractionProvider } from '@/features/conversation/ui/requests/RequestInteractionProvider.js';

/**
 * 转录里那张缩略图的提供方口子。**由装配点接**，缺省一个都不接——
 * 不接的结果是图片产物退回内嵌文件行（`preview.seam` 那条纪律的又一处落点）。
 */
export {
  ThumbnailSourceProvider,
  type ThumbnailSource,
} from '@/features/conversation/ui/transcript/thumbnail-source.js';

/**
 * 预览区里那一格网页（`topos-preview-open-url`）。
 *
 * 扩展能力要开本机网页时宿主把那次打开接管下来，地址送到这里由 `iframe` 画出来。
 * 可见性判据与组件分开转出：装配点只用得上判据（它要决定这一列立哪一格），
 * 而组件由工作区那一层挂。
 */
export {
  browserUrlOf,
  createBrowserNavigation,
  moveBrowserNavigation,
  navigateBrowser,
  normalizeBrowserAddress,
  reloadBrowser,
  type BrowserAddressError,
  type BrowserAddressResult,
  type BrowserNavigation,
} from '@/features/conversation/model/browser-navigation.js';
export { PagePreviewPane } from '@/features/conversation/ui/preview/PagePreviewPane.js';
export {
  visiblePagePreview,
  type PagePreviewState,
} from '@/features/conversation/ui/preview/visible-page-preview.js';

/**
 * 对话区与预览区之间那根分隔条。
 *
 * 由工作区那一层挂（它才知道这两列此刻在不在），所以从这里转出去——
 * `app/composition` 不直接伸手进本特性的私有文件。
 */
export {
  holderGateOf,
  holderPlaceholderOf,
  type HolderGate,
} from '@/features/conversation/model/composer/holder-gate.js';
export {
  addonVisible,
  draftAnswerOf,
  useComposerAddress,
  type ComposerAddress,
} from '@/features/conversation/ui/composer/composer-address.js';
export {
  HolderNotice,
  type HolderNoticeActions,
} from '@/features/conversation/ui/composer/HolderNotice.js';
export { useTranscriptPreviewResize } from '@/features/conversation/ui/transcript-preview-resize.js';

export { TaskActions } from './ui/tasks/TaskActions.js';

export {
  TaskRuntimeProvider,
  taskCall,
  taskError,
  useTaskRuntime,
} from './ui/tasks/TaskRuntime.js';

export { taskSettingsPages } from './ui/tasks/settings-pages.js';

export {
  useTaskManagement,
  type NavigationPreferences,
  type ViewPreferences,
} from './ui/tasks/task-management-context.js';
export { TaskComposerTools, TaskHeaderTools } from './ui/tasks/TaskManagement.js';
export { TaskSessionProvider } from './ui/tasks/TaskSession.js';
export { TaskSidebar } from './ui/tasks/TaskSidebar.js';

export {
  ConversationHeaderProvider,
  useConversationHeader,
} from './ui/conversation-header-context.js';
export { SessionIdentityContext, MessageReplyContext } from './ui/session-presentation-context.js';
export { useComposerToolbar } from './ui/composer/composer-toolbar-context.js';
