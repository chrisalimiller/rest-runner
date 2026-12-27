import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { removeField, renameBlock, renameField, setFieldFormat, setFieldRules } from "../../lib/tools/builder";
import { blockTakesRules, cleanRules } from "../../lib/tools/formatRules";
import { canAlert, fieldCanTrack, setFieldHistory } from "../../lib/tools/trackable";
import { FIELD_FORMATS, type FieldFormat, type FormatRule, type ToolBlock } from "../../lib/tools/types";
import { FORMAT_LABELS } from "../../lib/tools/view";
import { ExitDiv } from "../ExitDiv";
import { usePageActive } from "../pageActive";
import { PencilIcon } from "../shell/Icons";
import { useFocusTrap } from "../useFocusTrap";
import { FormatRulesEditor } from "./FormatRulesEditor";

export interface BlockEditing {
  onBlock: (next: ToolBlock) => void;
}

export type FieldKind = "column" | "field";

type FocusAfter = "pencil" | "block" | "none";

const POP_WIDTH = 260;
const POP_HEIGHT = 190;

function placeNear(r: DOMRect): { left: number; top: number } {
  const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_WIDTH - 8));
  const room = window.innerHeight - r.bottom - 8;
  const top = room >= POP_HEIGHT || r.top < POP_HEIGHT ? r.bottom + 4 : r.top - POP_HEIGHT - 4;
  return { left, top: Math.max(8, top) };
}

function focusSoon(el: HTMLElement | null | undefined) {
  requestAnimationFrame(() => el?.focus({ preventScroll: true }));
}

export function FieldEdit({ block, index, kind, edit }: { block: ToolBlock; index: number; kind: FieldKind; edit: BlockEditing }) {
  const f = block.fields[index];
  const [open, setOpen] = useState(false);
  const pageActive = usePageActive();
  const pencil = useRef<HTMLButtonElement>(null);
  const openAtMouseDown = useRef(false);
  useEffect(() => {
    if (!pageActive && open) setOpen(false);
  }, [pageActive, open]);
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
          openAtMouseDown.current = open;
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (openAtMouseDown.current) openAtMouseDown.current = false;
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

function FieldPopover({ block, index, kind, edit, anchor, onClose }: PopoverProps) {
  const f = block.fields[index];
  const [label, setLabel] = useState(f?.label ?? "");
  const [format, setFormat] = useState<FieldFormat>(f?.format ?? "text");
  const [rules, setRules] = useState<FormatRule[]>(f?.rules ?? []);
  const [track, setTrack] = useState(f?.track === true);
  const [alert, setAlert] = useState(f?.alert === true);
  const [pos] = useState(() => placeNear(anchor.getBoundingClientRect()));
  const box = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  useFocusTrap(box);

  const settle = (): boolean => {
    if (settled.current) return false;
    settled.current = true;
    return true;
  };
  const apply = (focus: FocusAfter) => {
    if (!settle()) return;
    // Only finished rules are kept; one still waiting for its value is dropped.
    const next = setFieldHistory(setFieldRules(setFieldFormat(renameField(block, index, label), index, format), index, cleanRules(rules)), index, { track, alert });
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
  const hasFormat = f.list?.item?.kind !== "rows";
  const hasRules = hasFormat && blockTakesRules(block.type);
  const name = f.label || f.path;
  const id = `block-edit-${block.id}-${index}`;
  return (
    <ExitDiv
      ref={box}
      className="block-edit-pop rr-pop rr-pop-tl"
      role="dialog"
      aria-label={`Edit ${name}`}
      style={{ ...pos, maxHeight: Math.max(160, window.innerHeight - pos.top - 8) }}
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
      {hasRules && <FormatRulesEditor rules={rules} onChange={setRules} name={name} />}
      {fieldCanTrack(block.type, { ...f, format }) && (
        <fieldset className="block-edit-history">
          <label className="check small" title="Store this value after every lookup and refresh, so the page can show how it changes">
            <input
              type="checkbox"
              checked={track}
              onChange={(e) => {
                setTrack(e.target.checked);
                if (!e.target.checked) setAlert(false);
              }}
            />
            Keep history
          </label>
          {track && (
            <label className="check small" title="Show a notice when a Critical or Warning colour rule starts to match this value">
              <input type="checkbox" checked={alert} onChange={(e) => setAlert(e.target.checked)} />
              Alert when a rule starts to match
            </label>
          )}
          {track && alert && !canAlert(cleanRules(rules)) && <p className="small muted">Add a Critical or Warning colour rule, then the alert has something to watch.</p>}
        </fieldset>
      )}
      <div className="block-edit-foot">
        <code className="mono small muted block-edit-path" title={f.path}>
          {f.path}
        </code>
        <button type="button" className="link-btn small block-edit-remove" onMouseDown={(e) => e.preventDefault()} onClick={remove}>
          Remove
        </button>
      </div>
    </ExitDiv>
  );
}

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
