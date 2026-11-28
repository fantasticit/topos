import { forwardRef } from 'react';
import {
  UserRound as LucideUserRound,
  Boxes as LucideBoxes,
  Settings2 as LucideSettings2,
  Waypoints as LucideWaypoints,
  MonitorSmartphone as LucideMonitorSmartphone,
  Activity as LucideActivity,
  Archive as LucideArchive,
  ArrowLeft as LucideArrowLeft,
  ArrowLeftRight as LucideArrowLeftRight,
  ArrowRight as LucideArrowRight,
  ArrowUp as LucideArrowUp,
  Ban as LucideBan,
  Binoculars as LucideBinoculars,
  Blocks as LucideBlocks,
  BookOpen as LucideBookOpen,
  Bot as LucideBot,
  Braces as LucideBraces,
  Brain as LucideBrain,
  Bug as LucideBug,
  Calendar as LucideCalendar,
  CalendarClock as LucideCalendarClock,
  Timer as LucideTimer,
  Camera as LucideCamera,
  ChartColumn as LucideChartColumn,
  ChartLine as LucideChartLine,
  Check as LucideCheck,
  ChevronDown as LucideChevronDown,
  ChevronLeft as LucideChevronLeft,
  ChevronRight as LucideChevronRight,
  ChevronUp as LucideChevronUp,
  CircleAlert as LucideCircleAlert,
  CircleCheck as LucideCircleCheck,
  CircleDashed as LucideCircleDashed,
  CircleEllipsis as LucideCircleEllipsis,
  CircleHelp as LucideCircleHelp,
  CirclePlus as LucideCirclePlus,
  CircleStop as LucideCircleStop,
  CircleUserRound as LucideCircleUserRound,
  CircleX as LucideCircleX,
  ClipboardList as LucideClipboardList,
  Clock as LucideClock,
  Cloud as LucideCloud,
  Code as LucideCode,
  Columns2 as LucideColumns2,
  Compass as LucideCompass,
  Copy as LucideCopy,
  CornerDownLeft as LucideCornerDownLeft,
  CornerDownRight as LucideCornerDownRight,
  Cpu as LucideCpu,
  Database as LucideDatabase,
  Download as LucideDownload,
  Ellipsis as LucideEllipsis,
  Eraser as LucideEraser,
  ExternalLink as LucideExternalLink,
  File as LucideFile,
  FileArchive as LucideFileArchive,
  FileAudio as LucideFileAudio,
  FileCode as LucideFileCode,
  FileImage as LucideFileImage,
  FileSearch as LucideFileSearch,
  FileSpreadsheet as LucideFileSpreadsheet,
  FileText as LucideFileText,
  FileUp as LucideFileUp,
  FileVideo as LucideFileVideo,
  Files as LucideFiles,
  Film as LucideFilm,
  Folder as LucideFolder,
  FolderOpen as LucideFolderOpen,
  Gauge as LucideGauge,
  GitBranch as LucideGitBranch,
  Globe as LucideGlobe,
  GripVertical as LucideGripVertical,
  Hammer as LucideHammer,
  HardDrive as LucideHardDrive,
  Hourglass as LucideHourglass,
  Image as LucideImage,
  Images as LucideImages,
  Inbox as LucideInbox,
  Info as LucideInfo,
  Keyboard as LucideKeyboard,
  Layers as LucideLayers,
  Library as LucideLibrary,
  Link as LucideLink,
  ListChecks as LucideListChecks,
  ListFilter as LucideListFilter,
  ListPlus as LucideListPlus,
  ListTree as LucideListTree,
  LoaderCircle as LucideLoaderCircle,
  LockKeyhole as LucideLockKeyhole,
  Mail as LucideMail,
  Maximize2 as LucideMaximize2,
  MessageCircle as LucideMessageCircle,
  MessageCircleMore as LucideMessageCircleMore,
  MessageSquare as LucideMessageSquare,
  MessagesSquare as LucideMessagesSquare,
  Mic as LucideMic,
  Minus as LucideMinus,
  Monitor as LucideMonitor,
  MonitorUp as LucideMonitorUp,
  Moon as LucideMoon,
  Network as LucideNetwork,
  Package as LucidePackage,
  Paintbrush as LucidePaintbrush,
  Palette as LucidePalette,
  PanelLeft as LucidePanelLeft,
  Paperclip as LucidePaperclip,
  Pause as LucidePause,
  PawPrint as LucidePawPrint,
  PenLine as LucidePenLine,
  Pencil as LucidePencil,
  Play as LucidePlay,
  Plug as LucidePlug,
  PlugZap as LucidePlugZap,
  Plus as LucidePlus,
  Presentation as LucidePresentation,
  Puzzle as LucidePuzzle,
  RefreshCw as LucideRefreshCw,
  RotateCcw as LucideRotateCcw,
  RotateCw as LucideRotateCw,
  Scale as LucideScale,
  Scroll as LucideScroll,
  Search as LucideSearch,
  Settings as LucideSettings,
  Share as LucideShare,
  Shield as LucideShield,
  ShieldAlert as LucideShieldAlert,
  ShieldCheck as LucideShieldCheck,
  SlidersHorizontal as LucideSlidersHorizontal,
  SlidersVertical as LucideSlidersVertical,
  Sparkles as LucideSparkles,
  Square as LucideSquare,
  SquarePen as LucideSquarePen,
  SquareTerminal as LucideSquareTerminal,
  Star as LucideStar,
  Stethoscope as LucideStethoscope,
  Tag as LucideTag,
  Terminal as LucideTerminal,
  Trash2 as LucideTrash2,
  TriangleAlert as LucideTriangleAlert,
  Type as LucideType,
  Undo2 as LucideUndo2,
  Unlink as LucideUnlink,
  Upload as LucideUpload,
  UserRoundPlus as LucideUserRoundPlus,
  Users as LucideUsers,
  UsersRound as LucideUsersRound,
  Volume2 as LucideVolume2,
  WifiOff as LucideWifiOff,
  Workflow as LucideWorkflow,
  Wrench as LucideWrench,
  X as LucideX,
  ZoomIn as LucideZoomIn,
  ZoomOut as LucideZoomOut,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

export type { LucideIcon, LucideProps } from 'lucide-react';

/** 平台图标尺寸档：紧凑标记、正文操作、导航与内容身份；颜色继承文字。 */
export const ICON_SIZE = {
  compact: 14,
  chrome: 15,
  control: 16,
  navigation: 18,
  identity: 24,
} as const;
export const ICON_STROKE = { default: 2, navigation: 1.8, menu: 1.5 } as const;

/** 统一视框、描边与基线；保留 SVG 属性和 ref，供菜单及可访问标签使用。 */
export function Icon({ glyph: Glyph, ...props }: LucideProps & { readonly glyph: LucideIcon }) {
  return <Glyph size={ICON_SIZE.control} strokeWidth={ICON_STROKE.default} {...props} />;
}

function platformIcon(Glyph: LucideIcon): LucideIcon {
  return forwardRef<SVGSVGElement, LucideProps>((props, ref) => (
    <Glyph size={ICON_SIZE.control} strokeWidth={ICON_STROKE.default} {...props} ref={ref} />
  ));
}

export const Activity = /* @__PURE__ */ platformIcon(LucideActivity);
export const Archive = /* @__PURE__ */ platformIcon(LucideArchive);
export const ArrowLeft = /* @__PURE__ */ platformIcon(LucideArrowLeft);
export const ArrowLeftRight = /* @__PURE__ */ platformIcon(LucideArrowLeftRight);
export const ArrowRight = /* @__PURE__ */ platformIcon(LucideArrowRight);
export const ArrowUp = /* @__PURE__ */ platformIcon(LucideArrowUp);
export const Ban = /* @__PURE__ */ platformIcon(LucideBan);
export const Binoculars = /* @__PURE__ */ platformIcon(LucideBinoculars);
export const Blocks = /* @__PURE__ */ platformIcon(LucideBlocks);
export const BookOpen = /* @__PURE__ */ platformIcon(LucideBookOpen);
export const Bot = /* @__PURE__ */ platformIcon(LucideBot);
export const Braces = /* @__PURE__ */ platformIcon(LucideBraces);
export const Brain = /* @__PURE__ */ platformIcon(LucideBrain);
export const Bug = /* @__PURE__ */ platformIcon(LucideBug);
export const Calendar = /* @__PURE__ */ platformIcon(LucideCalendar);
export const CalendarClock = /* @__PURE__ */ platformIcon(LucideCalendarClock);
export const Camera = /* @__PURE__ */ platformIcon(LucideCamera);
export const ChartColumn = /* @__PURE__ */ platformIcon(LucideChartColumn);
export const ChartLine = /* @__PURE__ */ platformIcon(LucideChartLine);
export const Check = /* @__PURE__ */ platformIcon(LucideCheck);
export const ChevronDown = /* @__PURE__ */ platformIcon(LucideChevronDown);
export const ChevronLeft = /* @__PURE__ */ platformIcon(LucideChevronLeft);
export const ChevronRight = /* @__PURE__ */ platformIcon(LucideChevronRight);
export const ChevronUp = /* @__PURE__ */ platformIcon(LucideChevronUp);
export const CircleAlert = /* @__PURE__ */ platformIcon(LucideCircleAlert);
export const CircleCheck = /* @__PURE__ */ platformIcon(LucideCircleCheck);
export const CircleDashed = /* @__PURE__ */ platformIcon(LucideCircleDashed);
export const CircleEllipsis = /* @__PURE__ */ platformIcon(LucideCircleEllipsis);
export const CircleHelp = /* @__PURE__ */ platformIcon(LucideCircleHelp);
export const CirclePlus = /* @__PURE__ */ platformIcon(LucideCirclePlus);
export const CircleStop = /* @__PURE__ */ platformIcon(LucideCircleStop);
export const CircleUserRound = /* @__PURE__ */ platformIcon(LucideCircleUserRound);
export const CircleX = /* @__PURE__ */ platformIcon(LucideCircleX);
export const ClipboardList = /* @__PURE__ */ platformIcon(LucideClipboardList);
export const Clock = /* @__PURE__ */ platformIcon(LucideClock);
export const Cloud = /* @__PURE__ */ platformIcon(LucideCloud);
export const Code = /* @__PURE__ */ platformIcon(LucideCode);
export const Columns2 = /* @__PURE__ */ platformIcon(LucideColumns2);
export const Compass = /* @__PURE__ */ platformIcon(LucideCompass);
export const Copy = /* @__PURE__ */ platformIcon(LucideCopy);
export const CornerDownLeft = /* @__PURE__ */ platformIcon(LucideCornerDownLeft);
export const CornerDownRight = /* @__PURE__ */ platformIcon(LucideCornerDownRight);
export const Cpu = /* @__PURE__ */ platformIcon(LucideCpu);
export const Database = /* @__PURE__ */ platformIcon(LucideDatabase);
export const Download = /* @__PURE__ */ platformIcon(LucideDownload);
export const Ellipsis = /* @__PURE__ */ platformIcon(LucideEllipsis);
export const Eraser = /* @__PURE__ */ platformIcon(LucideEraser);
export const ExternalLink = /* @__PURE__ */ platformIcon(LucideExternalLink);
export const File = /* @__PURE__ */ platformIcon(LucideFile);
export const FileArchive = /* @__PURE__ */ platformIcon(LucideFileArchive);
export const FileAudio = /* @__PURE__ */ platformIcon(LucideFileAudio);
export const FileCode = /* @__PURE__ */ platformIcon(LucideFileCode);
export const FileImage = /* @__PURE__ */ platformIcon(LucideFileImage);
export const FileSearch = /* @__PURE__ */ platformIcon(LucideFileSearch);
export const FileSpreadsheet = /* @__PURE__ */ platformIcon(LucideFileSpreadsheet);
export const FileText = /* @__PURE__ */ platformIcon(LucideFileText);
export const FileUp = /* @__PURE__ */ platformIcon(LucideFileUp);
export const FileVideo = /* @__PURE__ */ platformIcon(LucideFileVideo);
export const Files = /* @__PURE__ */ platformIcon(LucideFiles);
export const Film = /* @__PURE__ */ platformIcon(LucideFilm);
export const Folder = /* @__PURE__ */ platformIcon(LucideFolder);
export const FolderOpen = /* @__PURE__ */ platformIcon(LucideFolderOpen);
export const Gauge = /* @__PURE__ */ platformIcon(LucideGauge);
export const GitBranch = /* @__PURE__ */ platformIcon(LucideGitBranch);
export const Globe = /* @__PURE__ */ platformIcon(LucideGlobe);
export const GripVertical = /* @__PURE__ */ platformIcon(LucideGripVertical);
export const Hammer = /* @__PURE__ */ platformIcon(LucideHammer);
export const HardDrive = /* @__PURE__ */ platformIcon(LucideHardDrive);
export const Hourglass = /* @__PURE__ */ platformIcon(LucideHourglass);
export const Image = /* @__PURE__ */ platformIcon(LucideImage);
export const Images = /* @__PURE__ */ platformIcon(LucideImages);
export const Inbox = /* @__PURE__ */ platformIcon(LucideInbox);
export const Info = /* @__PURE__ */ platformIcon(LucideInfo);
export const Keyboard = /* @__PURE__ */ platformIcon(LucideKeyboard);
export const Layers = /* @__PURE__ */ platformIcon(LucideLayers);
export const Library = /* @__PURE__ */ platformIcon(LucideLibrary);
export const Link = /* @__PURE__ */ platformIcon(LucideLink);
export const ListChecks = /* @__PURE__ */ platformIcon(LucideListChecks);
export const ListFilter = /* @__PURE__ */ platformIcon(LucideListFilter);
export const ListPlus = /* @__PURE__ */ platformIcon(LucideListPlus);
export const ListTree = /* @__PURE__ */ platformIcon(LucideListTree);
export const LoaderCircle = /* @__PURE__ */ platformIcon(LucideLoaderCircle);
export const LockKeyhole = /* @__PURE__ */ platformIcon(LucideLockKeyhole);
export const Mail = /* @__PURE__ */ platformIcon(LucideMail);
export const Maximize2 = /* @__PURE__ */ platformIcon(LucideMaximize2);
export const MessageCircle = /* @__PURE__ */ platformIcon(LucideMessageCircle);
export const MessageCircleMore = /* @__PURE__ */ platformIcon(LucideMessageCircleMore);
export const MessageSquare = /* @__PURE__ */ platformIcon(LucideMessageSquare);
export const MessagesSquare = /* @__PURE__ */ platformIcon(LucideMessagesSquare);
export const Mic = /* @__PURE__ */ platformIcon(LucideMic);
export const Minus = /* @__PURE__ */ platformIcon(LucideMinus);
export const Monitor = /* @__PURE__ */ platformIcon(LucideMonitor);
export const MonitorUp = /* @__PURE__ */ platformIcon(LucideMonitorUp);
export const Moon = /* @__PURE__ */ platformIcon(LucideMoon);
export const Network = /* @__PURE__ */ platformIcon(LucideNetwork);
export const Package = /* @__PURE__ */ platformIcon(LucidePackage);
export const Paintbrush = /* @__PURE__ */ platformIcon(LucidePaintbrush);
export const Palette = /* @__PURE__ */ platformIcon(LucidePalette);
export const PanelLeft = /* @__PURE__ */ platformIcon(LucidePanelLeft);
export const Paperclip = /* @__PURE__ */ platformIcon(LucidePaperclip);
export const Pause = /* @__PURE__ */ platformIcon(LucidePause);
export const PawPrint = /* @__PURE__ */ platformIcon(LucidePawPrint);
export const PenLine = /* @__PURE__ */ platformIcon(LucidePenLine);
export const Pencil = /* @__PURE__ */ platformIcon(LucidePencil);
export const Play = /* @__PURE__ */ platformIcon(LucidePlay);
export const Plug = /* @__PURE__ */ platformIcon(LucidePlug);
export const PlugZap = /* @__PURE__ */ platformIcon(LucidePlugZap);
export const Plus = /* @__PURE__ */ platformIcon(LucidePlus);
export const Presentation = /* @__PURE__ */ platformIcon(LucidePresentation);
export const Puzzle = /* @__PURE__ */ platformIcon(LucidePuzzle);
export const RefreshCw = /* @__PURE__ */ platformIcon(LucideRefreshCw);
export const RotateCcw = /* @__PURE__ */ platformIcon(LucideRotateCcw);
export const RotateCw = /* @__PURE__ */ platformIcon(LucideRotateCw);
export const Scale = /* @__PURE__ */ platformIcon(LucideScale);
export const Scroll = /* @__PURE__ */ platformIcon(LucideScroll);
export const Search = /* @__PURE__ */ platformIcon(LucideSearch);
export const Settings = /* @__PURE__ */ platformIcon(LucideSettings);
export const Share = /* @__PURE__ */ platformIcon(LucideShare);
export const Shield = /* @__PURE__ */ platformIcon(LucideShield);
export const ShieldAlert = /* @__PURE__ */ platformIcon(LucideShieldAlert);
export const ShieldCheck = /* @__PURE__ */ platformIcon(LucideShieldCheck);
export const SlidersHorizontal = /* @__PURE__ */ platformIcon(LucideSlidersHorizontal);
export const SlidersVertical = /* @__PURE__ */ platformIcon(LucideSlidersVertical);
export const Sparkles = /* @__PURE__ */ platformIcon(LucideSparkles);
export const Square = /* @__PURE__ */ platformIcon(LucideSquare);
export const SquarePen = /* @__PURE__ */ platformIcon(LucideSquarePen);
export const SquareTerminal = /* @__PURE__ */ platformIcon(LucideSquareTerminal);
export const Star = /* @__PURE__ */ platformIcon(LucideStar);
export const Stethoscope = /* @__PURE__ */ platformIcon(LucideStethoscope);
export const Tag = /* @__PURE__ */ platformIcon(LucideTag);
export const Terminal = /* @__PURE__ */ platformIcon(LucideTerminal);
export const Trash2 = /* @__PURE__ */ platformIcon(LucideTrash2);
export const TriangleAlert = /* @__PURE__ */ platformIcon(LucideTriangleAlert);
export const Type = /* @__PURE__ */ platformIcon(LucideType);
export const Undo2 = /* @__PURE__ */ platformIcon(LucideUndo2);
export const Unlink = /* @__PURE__ */ platformIcon(LucideUnlink);
export const Upload = /* @__PURE__ */ platformIcon(LucideUpload);
export const UserRoundPlus = /* @__PURE__ */ platformIcon(LucideUserRoundPlus);
export const Users = /* @__PURE__ */ platformIcon(LucideUsers);
export const UsersRound = /* @__PURE__ */ platformIcon(LucideUsersRound);
export const Volume2 = /* @__PURE__ */ platformIcon(LucideVolume2);
export const WifiOff = /* @__PURE__ */ platformIcon(LucideWifiOff);
export const Workflow = /* @__PURE__ */ platformIcon(LucideWorkflow);
export const Wrench = /* @__PURE__ */ platformIcon(LucideWrench);
export const X = /* @__PURE__ */ platformIcon(LucideX);
export const ZoomIn = /* @__PURE__ */ platformIcon(LucideZoomIn);
export const ZoomOut = /* @__PURE__ */ platformIcon(LucideZoomOut);

export const Boxes = /* @__PURE__ */ platformIcon(LucideBoxes);
export const Settings2 = /* @__PURE__ */ platformIcon(LucideSettings2);
export const Waypoints = /* @__PURE__ */ platformIcon(LucideWaypoints);
export const MonitorSmartphone = /* @__PURE__ */ platformIcon(LucideMonitorSmartphone);

export const UserRound = /* @__PURE__ */ platformIcon(LucideUserRound);

export const Timer = /* @__PURE__ */ platformIcon(LucideTimer);
