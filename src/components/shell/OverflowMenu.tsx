import { Fragment, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { MoreIcon } from "./Icons";
import "./shell.css";

export interface MenuItem {
  label: string;
  mark?: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
  /** A shortcut shown at the right, like "Ctrl S". */
  hint?: string;
  /** Draws a divider above this item. */
  separated?: boolean;
  /** Makes it a choice in a group: the current one is marked. */
  checked?: boolean;
}

interface Props {
  items: MenuItem[];
  /** Accessible name for the ⋯ button. */
  label?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  /** What the button shows instead of ⋯. */
  trigger?: ReactNode;
  triggerClass?: string;
  triggerTitle?: string;
  /** Opens upwards from the button's left edge, for a button at the bottom of the window. */
  up?: boolean;
  /** For a button that arrow keys reach in some other way. */
  tabIndex?: number;
  /** It closed and the focus was in it. */
  onClosed?: () => void;
}

/** A ⋯ button that opens a shadcn DropdownMenu. Closes with Escape or a click elsewhere; arrow keys, Home and End move between items. */
export function OverflowMenu({
  items,
  label = "More actions",
  disabled,
  ariaDisabled,
  trigger,
  triggerClass,
  triggerTitle,
  up,
  tabIndex,
  onClosed,
}: Props) {
  const hasIcons = items.some((item) => item.icon != null);
  const [open, setOpen] = useState(false);
  const closedBySelect = useRef(false);

  const handleOpenChange = (next: boolean) => {
    if (ariaDisabled && next) return;
    setOpen(next);
    if (!next && !closedBySelect.current) {
      onClosed?.();
    }
    closedBySelect.current = false;
  };

  return (
    <span className="overflow-menu">
      <DropdownMenu open={open && !ariaDisabled} onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn(triggerClass ?? "icon-btn overflow-btn", "outline-none focus-visible:ring-2 focus-visible:ring-ring/70")}
            aria-label={label}
            title={triggerTitle ?? label}
            disabled={disabled}
            tabIndex={tabIndex}
            aria-disabled={ariaDisabled || undefined}
          >
            {trigger ?? <MoreIcon />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={up ? "top" : "bottom"}
          align={up ? "start" : "end"}
          sideOffset={4}
          aria-label={label}
          className="min-w-[190px] border-border bg-popover p-1 text-popover-foreground shadow-xl shadow-black/35"
        >
          {items.map((item, idx) => {
            const isRadio = item.checked !== undefined;
            const handleSelect = () => {
              closedBySelect.current = true;
              onClosed?.();
              item.onSelect();
            };

            return (
              <Fragment key={item.label}>
                {item.separated && idx > 0 && <DropdownMenuSeparator className="my-1 bg-border/80" />}
                {isRadio ? (
                  <DropdownMenuRadioGroup value={item.checked ? item.label : ""}>
                    <DropdownMenuRadioItem
                      value={item.label}
                      disabled={item.disabled}
                      title={item.title}
                      onSelect={handleSelect}
                      className={cn(
                        "rounded-[4px] py-1.5 text-[13px]",
                        item.checked && "font-semibold text-foreground",
                        item.danger && "text-destructive data-[highlighted]:bg-destructive/15 data-[highlighted]:text-destructive",
                      )}
                    >
                      {hasIcons && item.icon && (
                        <span className="inline-flex size-4 shrink-0 items-center justify-center" aria-hidden>
                          {item.icon}
                        </span>
                      )}
                      <span className="flex-1 truncate">
                        {item.label}
                        {item.mark && <> {item.mark}</>}
                      </span>
                      {item.hint && <DropdownMenuShortcut>{item.hint}</DropdownMenuShortcut>}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                ) : (
                  <DropdownMenuItem
                    variant={item.danger ? "destructive" : "default"}
                    disabled={item.disabled}
                    title={item.title}
                    onSelect={handleSelect}
                    className="rounded-[4px] px-2 py-1.5 text-[13px]"
                  >
                    {hasIcons && (
                      <span className="overflow-icon inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground" aria-hidden>
                        {item.icon}
                      </span>
                    )}
                    <span className="flex-1 truncate">
                      {item.label}
                      {item.mark && <> {item.mark}</>}
                    </span>
                    {item.hint && <DropdownMenuShortcut>{item.hint}</DropdownMenuShortcut>}
                  </DropdownMenuItem>
                )}
              </Fragment>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
