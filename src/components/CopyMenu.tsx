import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { buildCopyOptions, primaryCopyResult, writeClipboard, type CopyOption, type CopyPayload, type CopyResult } from "../lib/copyFormats";
import { usePageActive } from "./pageActive";

interface Props {
  payload: CopyPayload;
  disabled?: boolean;
  label?: string;
}

/**
 * Split copy control `[ Copy | ▾ ]`: the left button copies formatted text (or raw when unformattable)
 * in one click; the right chevron opens a portaled menu of all copy formats.
 */
export function CopyMenu({ payload, disabled = false, label = "Copy body" }: Props) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pageActive = usePageActive();

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  useEffect(() => {
    if ((disabled || !pageActive) && open) setOpen(false);
  }, [disabled, pageActive, open]);

  const performCopy = async (result: CopyResult | null) => {
    if (!result) return;
    const ok = await writeClipboard(result);
    if (!ok) return;
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  const onPrimaryClick = () => {
    setOpen(false);
    void performCopy(primaryCopyResult(payload));
  };

  const onSelectOption = (opt: CopyOption) => {
    setOpen(false);
    void performCopy(opt.run());
  };

  const options = open ? buildCopyOptions(payload) : [];

  return (
    <div className="copy-split inline-flex items-center p-0 gap-0">
      <Button
        type="button"
        variant="outline"
        size="xs"
        className={cn("copy-split-main box-border h-[calc(26px*var(--ui-scale,1))] rounded-r-none border-[var(--border-hairline)] border-r-0", copied && "copied text-success")}
        disabled={disabled}
        onClick={onPrimaryClick}
        aria-label={label}
        title={`${label} (formatted when valid)`}
      >
        <span className="icon-swap" data-active={copied ? "b" : "a"} aria-hidden="true">
          <span className="icon-swap-item a">
            <Copy className="size-3" />
          </span>
          <span className="icon-swap-item b">
            <Check className="size-3" />
          </span>
        </span>
        <span className="copy-split-label">{copied ? "Copied" : "Copy"}</span>
      </Button>
      <DropdownMenu open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            className="copy-split-caret box-border h-[calc(26px*var(--ui-scale,1))] rounded-l-none border-[var(--border-hairline)]"
            disabled={disabled}
            aria-label="More copy options"
            title="More copy options"
          >
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="copy-popover min-w-[180px]" aria-label="Copy options">
          {options.map((opt) => (
            <div key={opt.id}>
              {opt.separated && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={opt.disabled}
                title={opt.title}
                className="justify-between gap-4 text-xs"
                onSelect={() => onSelectOption(opt)}
              >
                <span>{opt.label}</span>
                {opt.hint && <span className="copy-option-hint text-[11px] text-muted-foreground">{opt.hint}</span>}
              </DropdownMenuItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
