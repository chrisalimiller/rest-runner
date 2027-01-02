import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  Circle,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FlaskConical,
  GripVertical,
  LayoutPanelTop,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Pin,
  Play,
  Redo2,
  RotateCw,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Square,
  SquareTerminal,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";

/** Small stroke icons used across the shell. Backed by lucide-react; decorative (aria-hidden) unless given a label. */

interface IconProps {
  size?: number;
  className?: string;
  /** Names an icon that carries meaning on its own, as the text symbol it replaced did. */
  label?: string;
}

const a11y = (label?: string, dataIcon = "") => ({
  "data-icon": dataIcon,
  ...(label ? { role: "img" as const, "aria-label": label } : { "aria-hidden": true as const }),
});

export function PlayIcon({ size = 18, className, label }: IconProps) {
  return <Play size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function PlayFilledIcon({ size = 12, className, label }: IconProps) {
  return <Play size={size} fill="currentColor" strokeWidth={0} className={className} {...a11y(label)} />;
}

export function SearchIcon({ size = 14, className, label }: IconProps) {
  return <Search size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ChevronDownIcon({ size = 12, className, label }: IconProps) {
  return <ChevronDown size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

/** Collapse (points left) or expand (points right) a side list. */
export function CollapseIcon({ size = 14, expand = false, className, label }: IconProps & { expand?: boolean }) {
  const Icon = expand ? ChevronsRight : ChevronsLeft;
  return <Icon size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function PencilIcon({ size = 14, className, label }: IconProps) {
  return <Pencil size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function SlidersIcon({ size = 14, className, label }: IconProps) {
  return <SlidersHorizontal size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function CopyIcon({ size = 13, className, label }: IconProps) {
  return <Copy size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function CheckIcon({ size = 14, className, label }: IconProps) {
  return <Check size={size} strokeWidth={2.6} className={className} {...a11y(label)} />;
}

export function CrossIcon({ size = 12, className, label }: IconProps) {
  return <X size={size} strokeWidth={3} className={className} {...a11y(label)} />;
}

export function AlertIcon({ size = 16, className, label }: IconProps) {
  return <AlertTriangle size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ArrowDownIcon({ size = 14, className, label }: IconProps) {
  return <ArrowDown size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function GearIcon({ size = 14, className, label }: IconProps) {
  return <Settings size={size} strokeWidth={2} className={className} {...a11y(label, "gear")} />;
}

export function LockIcon({ size = 14, className, label }: IconProps) {
  return <Lock size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function EyeIcon({ size = 14, className, label }: IconProps) {
  return <Eye size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function EyeOffIcon({ size = 14, className, label }: IconProps) {
  return <EyeOff size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ClockIcon({ size = 14, className, label }: IconProps) {
  return <Clock size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function TrashIcon({ size = 14, className, label }: IconProps) {
  return <Trash2 size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function MoreIcon({ size = 16, className, label }: IconProps) {
  return <MoreHorizontal size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function RequestsIcon({ size = 16, className, label }: IconProps) {
  return <ArrowLeftRight size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function TestingIcon({ size = 16, className, label }: IconProps) {
  return <FlaskConical size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ToolsIcon({ size = 16, className, label }: IconProps) {
  return <LayoutPanelTop size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function FlowsIcon({ size = 16, className, label }: IconProps) {
  return <Share2 size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function VariablesIcon({ size = 14, className, label }: IconProps) {
  return <Braces size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

/** A window with its left column marked: the library sidebar toggle. */
export function SidebarIcon({ size = 16, className, label }: IconProps) {
  return <PanelLeft size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function TerminalIcon({ size = 16, className, label }: IconProps) {
  return <SquareTerminal size={size} strokeWidth={1.75} className={className} {...a11y(label)} />;
}

export function CloseIcon({ size = 14, className, label }: IconProps) {
  return <X size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ChevronUpIcon({ size = 12, className, label }: IconProps) {
  return <ChevronUp size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ChevronRightIcon({ size = 12, className, label }: IconProps) {
  return <ChevronRight size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ArrowUpIcon({ size = 14, className, label }: IconProps) {
  return <ArrowUp size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ArrowLeftIcon({ size = 14, className, label }: IconProps) {
  return <ArrowLeft size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ArrowRightIcon({ size = 14, className, label }: IconProps) {
  return <ArrowRight size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function UndoIcon({ size = 16, className, label }: IconProps) {
  return <Undo2 size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function RedoIcon({ size = 16, className, label }: IconProps) {
  return <Redo2 size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function RetryIcon({ size = 14, className, label }: IconProps) {
  return <RotateCw size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function ExportIcon({ size = 14, className, label }: IconProps) {
  return <Upload size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function StopIcon({ size = 12, className, label }: IconProps) {
  return <Square size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function PinIcon({ size = 14, className, label, filled = false }: IconProps & { filled?: boolean }) {
  return <Pin size={size} fill={filled ? "currentColor" : "none"} strokeWidth={2} className={className} {...a11y(label)} />;
}

export function DotIcon({ size = 8, className, label }: IconProps) {
  return <Circle size={size} fill="currentColor" strokeWidth={0} className={className} {...a11y(label)} />;
}

export function GripIcon({ size = 14, className, label }: IconProps) {
  return <GripVertical size={size} strokeWidth={2} className={className} {...a11y(label)} />;
}

const MARKS = { "✓": CheckIcon, "✕": CrossIcon, "■": StopIcon, "↷": RedoIcon, "⏱": ClockIcon, "⚠": AlertIcon, "•": DotIcon, "●": DotIcon } as const;

/** A status symbol from plain text (the pure code and exports keep them), drawn as an icon that reads the same. */
export function Mark({ glyph, size = 12 }: { glyph: string; size?: number }) {
  const Icon = MARKS[glyph as keyof typeof MARKS];
  return Icon ? <Icon size={size} label={glyph} /> : <>{glyph}</>;
}

/** Text that may start with a status symbol, such as "⏱ via flow Nightly". */
export function Marked({ text }: { text: string | null }) {
  const at = text?.indexOf(" ") ?? -1;
  if (!text || at < 0 || !(text.slice(0, at) in MARKS)) return <>{text}</>;
  return (
    <>
      <Mark glyph={text.slice(0, at)} />
      {text.slice(at)}
    </>
  );
}
