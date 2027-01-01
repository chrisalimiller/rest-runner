/** Small stroke icons used across the shell. Decorative (aria-hidden) unless given a label. */

interface IconProps {
  size?: number;
  className?: string;
  /** Names an icon that carries meaning on its own, as the text symbol it replaced did. */
  label?: string;
}

const base = (size: number, label?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "data-icon": "",
  ...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const }),
});

export function PlayIcon({ size = 18, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinejoin="round" className={className}>
      <path d="M5 4l14 8-14 8z" />
    </svg>
  );
}

export function PlayFilledIcon({ size = 12, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M6 4l14 8-14 8z" />
    </svg>
  );
}

export function SearchIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 12, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** Collapse (points left) or expand (points right) a side list. A drawn icon, so it centers on the row; the « and » characters sit off the text baseline. */
export function CollapseIcon({ size = 14, expand = false }: IconProps & { expand?: boolean }) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={expand ? "M6 6l6 6-6 6M13 6l6 6-6 6" : "M18 6l-6 6 6 6M11 6l-6 6 6 6"} />
    </svg>
  );
}

export function PencilIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </svg>
  );
}

export function SlidersIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round">
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  );
}

export function CopyIcon({ size = 13 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

export function CheckIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

export function CrossIcon({ size = 12, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={3} strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function AlertIcon({ size = 16, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l10 18H2z" />
      <path d="M12 10v5M12 18h0" />
    </svg>
  );
}

export function ArrowDownIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round">
      <path d="M12 5v14" />
      <path d="M6 13l6 6 6-6" />
    </svg>
  );
}

export function GearIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" data-icon="gear">
      <circle cx="12" cy="12" r="3" />
      <path d="M10.3 3h3.4l.5 2.4 1.6.9 2.3-.8 1.7 3-1.8 1.6v1.8l1.8 1.6-1.7 3-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-3 1.8-1.6v-1.8L4.2 8.5l1.7-3 2.3.8 1.6-.9z" />
    </svg>
  );
}

export function LockIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </svg>
  );
}

export function EyeIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function EyeOffIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinejoin="round">
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A9.7 9.7 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4M6.5 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.3-1" />
    </svg>
  );
}

export function ClockIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function TrashIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}

export function MoreIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

export function RequestsIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M4 7h11" />
      <path d="M12 4l3 3-3 3" />
      <path d="M20 17H9" />
      <path d="M12 14l-3 3 3 3" />
    </svg>
  );
}

export function TestingIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 3h6" />
      <path d="M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" />
      <path d="M7.5 14h9" />
    </svg>
  );
}

export function ToolsIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M3.5 9.5h17" />
      <path d="M8 14h3" />
      <path d="M8 17h8" />
    </svg>
  );
}

export function FlowsIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M8.5 6h7" />
      <path d="M7.2 8.2l3.6 7.4" />
      <path d="M16.8 8.2l-3.6 7.4" />
    </svg>
  );
}

export function VariablesIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 4C5 4 5 6 5 8v2c0 1.5-1 2-2 2 1 0 2 .5 2 2v2c0 2 0 4 3 4" />
      <path d="M16 4c3 0 3 2 3 4v2c0 1.5 1 2 2 2-1 0-2 .5-2 2v2c0 2 0 4-3 4" />
      <path d="M9.5 9.5l5 5M14.5 9.5l-5 5" />
    </svg>
  );
}

/** A window with its left column marked: the library sidebar toggle. */
export function SidebarIcon({ size = 16 }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
    </svg>
  );
}

export function TerminalIcon({ size = 16, className, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7.5 9.5l3 2.5-3 2.5M12.5 14.5h4" />
    </svg>
  );
}


export function CloseIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function ChevronUpIcon({ size = 12, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 15l6-6 6 6" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 12, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function ArrowUpIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

export function ArrowLeftIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

export function ArrowRightIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function UndoIcon({ size = 16, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" />
    </svg>
  );
}

export function RedoIcon({ size = 16, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" />
    </svg>
  );
}

export function RetryIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 12a8 8 0 11-2.3-5.7M20 3v5h-5" />
    </svg>
  );
}

export function ExportIcon({ size = 14, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8" />
    </svg>
  );
}

export function StopIcon({ size = 12, label }: IconProps) {
  return (
    <svg {...base(size, label)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 7h10v10H7z" />
    </svg>
  );
}

export function PinIcon({ size = 14, label, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <svg {...base(size, label)} fill={filled ? "currentColor" : "none"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 4l5 5-3 3v3l-2 2-4-4-5 5-1-1 5-5-4-4 2-2h3z" />
    </svg>
  );
}

export function DotIcon({ size = 8, label }: IconProps) {
  return (
    <svg {...base(size, label)} fill="currentColor">
      <circle cx="12" cy="12" r="7" />
    </svg>
  );
}

export function GripIcon({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor" stroke="none">
      {[5, 12, 19].map((y) => (
        <g key={y}>
          <circle cx="8" cy={y} r="2" />
          <circle cx="16" cy={y} r="2" />
        </g>
      ))}
    </svg>
  );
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
