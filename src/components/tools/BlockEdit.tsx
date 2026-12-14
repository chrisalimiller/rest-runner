import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { removeField, renameBlock, renameField, setFieldFormat } from "../../lib/tools/builder";
import { FIELD_FORMATS, type FieldFormat, type ToolBlock } from "../../lib/tools/types";
import { ExitDiv } from "../ExitDiv";
import { PencilIcon } from "../shell/Icons";
import { useFocusTrap } from "../useFocusTrap";

/**
 * Small edits of a connected block, made on the block itself in Build mode: a field's label and format, removing it,
 * and the block's title. The Connect dialog stays for rewiring calls and adding fields. Every edit is one new block
 * handed to `onBlock`, which puts it in the draft like any other Build edit (so Save, Discard and the unsaved-changes
 * guard see it). Use mode never passes `edit`, so none of this renders there.
 */
export interface BlockEditing {
  onBlock: (next: ToolBlock) => void;
}

const FORMAT_LABELS: Record<FieldFormat, string> = { text: "Text", number: "Number", money: "Money", date: "Date", "yes-no": "Yes / no" };

/** What a field is called in the popover: a table's column, or a field / value of another block. */
export type FieldKind = "column" | "field";

/** Where focus goes when the popover closes: back to its pencil, to the block (the field is gone), or nowhere (the user clicked elsewhere). */
type FocusAfter = "pencil" | "block" | "none";

const POP_WIDTH = 260;
const POP_HEIGHT = 190;

/** The popover's place: under the pencil, kept inside the window, above it when there is no room below. */
function placeBelow(r: DOMRect): { left: number; top: number } {
  const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_WIDTH - 8));
  const room = window.innerHeight - r.bottom - 8;
  const top = room >= POP_HEIGHT || r.top < POP_HEIGHT ? r.bottom + 4 : r.top - POP_HEIGHT - 4;
  return { left, top: Math.max(8, top) };
}

function focusSoon(el: HTMLElement | null | undefined) {
  requestAnimationFrame(() => el?.focus({ preventScroll: true }));
}

/** A pencil next to one field of a block. It shows on hover and on keyboard focus, and opens the edit popover. */
export function FieldEdit({ block, index, kind, edit }: { block: ToolBlock; index: number; kind: FieldKind; edit: BlockEditing }) {
  const f = block.fields[index];
  const [open, setOpen] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  // A press on the pencil while the popover is open first blurs the popover (which applies and closes it); the click that follows must not open it again.
  const wasOpen = useRef(false);
  if (!f) return null;
  const name = f.label || f.path;
  const close = (focus: FocusAfter) => {
    const home = pencil.current?.closest<HTMLElement>("[data-block-id]");
    setOpen(false);
    if (focus === "pencil") focusSoon(pencil.current);
    else if (focus === "block") focusSoon(home);
  };
  return (
    <>
      <button
        ref={pencil}
        type="button"
        className="tool-edit-btn"
        aria-label={`Edit ${kind === "column" ? "column " : ""}${name}`}
        title={kind === "column" ? "Edit this column" : "Edit this field"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={() => {
          wasOpen.current = open;
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (wasOpen.current) wasOpen.current = false;
          else setOpen(true);
        }}
      >
        <PencilIcon size={12} />
      </button>
      {open && pencil.current && createPortal(<FieldPopover block={block} index={index} kind={kind} edit={edit} anchor={pencil.current} onClose={close} />, document.body)}
    </>
  );
}

interface PopoverProps {
  block: ToolBlock;
  index: number;
  kind: FieldKind;
  edit: BlockEditing;
  anchor: HTMLElement;
  onClose: (focus: FocusAfter) => void;
}

/** Label, Format and Remove for one field. Enter applies, Escape cancels, and leaving the popover applies. Tab stays inside. */
function FieldPopover({ block, index, kind, edit, anchor, onClose }: PopoverProps) {
  const f = block.fields[index];
  const [label, setLabel] = useState(f?.label ?? "");
  const [format, setFormat] = useState<FieldFormat>(f?.format ?? "text");
  const [pos] = useState(() => placeBelow(anchor.getBoundingClientRect()));
  const box = useRef<HTMLDivElement>(null);
  // One outcome only: Enter, Escape, Remove and the blur that follows them must not apply twice.
  const settled = useRef(false);
  useFocusTrap(box);

  const settle = (): boolean => {
    if (settled.current) return false;
    settled.current = true;
    return true;
  };
  const apply = (focus: FocusAfter) => {
    if (!settle()) return;
    const next = setFieldFormat(renameField(block, index, label), index, format);
    if (next !== block) edit.onBlock(next);
    onClose(focus);
  };
  const cancel = () => {
    if (settle()) onClose("pencil");
  };
  const remove = () => {
    if (!settle()) return;
    edit.onBlock(removeField(block, index));
    onClose("block");
  };

  if (!f) return null;
  // A list shown as a small table has a format per column of its own (in Connect); this field's format is not used.
  const hasFormat = f.list?.item?.kind !== "rows";
  const name = f.label || f.path;
  const id = `block-edit-${block.id}-${index}`;
  return (
    <ExitDiv
      ref={box}
      className="block-edit-pop rr-pop rr-pop-tl"
      role="dialog"
      aria-label={`Edit ${name}`}
      style={pos}
      // The popover sits in the document body but belongs to the block: its clicks must not select or Connect it.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        } else if (e.key === "Enter" && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
          e.preventDefault();
          apply("pencil");
        }
      }}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) apply("none");
      }}
    >
      <label className="block-edit-row" htmlFor={`${id}-label`}>
        <span>{kind === "column" ? "Heading" : "Label"}</span>
        <input id={`${id}-label`} type="text" value={label} placeholder={f.path} autoFocus spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setLabel(e.target.value)} />
      </label>
      {hasFormat && (
        <label className="block-edit-row" htmlFor={`${id}-format`}>
          <span>Format</span>
          <select id={`${id}-format`} value={format} onChange={(e) => setFormat(e.target.value as FieldFormat)}>
            {FIELD_FORMATS.map((fm) => (
              <option key={fm} value={fm}>
                {FORMAT_LABELS[fm]}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="block-edit-foot">
        <code className="mono small muted block-edit-path" title={f.path}>
          {f.path}
        </code>
        {/* Pressing it must not move focus off the popover first: that would apply and close it before the click lands. */}
        <button type="button" className="link-btn small block-edit-remove" onMouseDown={(e) => e.preventDefault()} onClick={remove}>
          Remove
        </button>
      </div>
    </ExitDiv>
  );
}

/** A block's title, as a button that turns into a text box in place (click, or Enter on it). Enter or leaving applies, Escape cancels. */
export function BlockTitle({ block, title, edit }: { block: ToolBlock; title: string; edit: BlockEditing }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(title);
  const button = useRef<HTMLButtonElement>(null);
  const settled = useRef(true);
  const refocus = useRef(false);

  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      button.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const start = () => {
    settled.current = false;
    setText(title);
    setEditing(true);
  };
  const finish = (apply: boolean, focusBack: boolean) => {
    if (settled.current) return;
    settled.current = true;
    refocus.current = focusBack;
    // The shown title may be the call's name; typing it back changes nothing.
    if (apply && text.trim() !== title) {
      const next = renameBlock(block, text);
      if (next !== block) edit.onBlock(next);
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <h3 className="tool-block-title editing">
        <input
          className="tool-title-input"
          type="text"
          value={text}
          aria-label="Block title"
          placeholder="Title"
          autoFocus
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true, true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finish(false, true);
            }
          }}
          onBlur={() => finish(true, false)}
        />
      </h3>
    );
  }
  return (
    <h3 className="tool-block-title">
      <button ref={button} type="button" className="tool-title-btn" aria-label={title ? `Rename block ${title}` : "Add a title"} title="Rename this block" onClick={start}>
        {title || <span className="muted">Add a title</span>}
      </button>
    </h3>
  );
}
