import { autocompletion, closeBrackets, closeBracketsKeymap, type CompletionSource } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { Annotation, Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  lineNumbers as lineNumbersExt,
  MatchDecorator,
  placeholder as placeholderExt,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { formatGraphql } from "../lib/graphqlFormat";
import { findJsonComments, findJsonProblem, formatJson, isFormatShortcut } from "../lib/jsonFormat";
import { bracketClass, findBrackets, type BracketLanguage, type BracketToken } from "../lib/rainbowBrackets";
import { placeholderAt, placeholderPattern } from "../lib/requestSummary";
import { indentGradient, MAX_INDENT_CHARS, guessIndentUnit } from "../lib/indentRainbow";
import { useIndentRainbow } from "./useIndentRainbow";
import { useRainbowBrackets } from "./useRainbowBrackets";

/** Syntax colors come from --syn-* tokens, so they follow the theme. */
const themedHighlight = HighlightStyle.define([
  { tag: t.propertyName, color: "var(--syn-property)" },
  { tag: t.string, color: "var(--syn-string)" },
  { tag: [t.number, t.bool, t.null], color: "var(--syn-number)" },
  { tag: [t.brace, t.squareBracket, t.separator, t.punctuation], color: "var(--syn-punct)" },
  { tag: t.invalid, color: "var(--syn-invalid)" },
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: "var(--syn-keyword)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--syn-function)" },
  { tag: [t.lineComment, t.blockComment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: t.regexp, color: "var(--syn-property)" },
  { tag: [t.definition(t.variableName), t.function(t.definition(t.variableName))], color: "var(--syn-function)" },
  { tag: [t.className, t.self, t.special(t.variableName)], color: "var(--syn-class)" },
  { tag: [t.atom, t.standard(t.variableName), t.escape], color: "var(--syn-number)" },
]);

/** Languages for read-only views of exported scripts. */
export type ScriptViewLanguage = "python" | "bash";
const scriptLanguages: Record<ScriptViewLanguage, () => Extension> = {
  python: () => python(),
  bash: () => StreamLanguage.define(shell),
};

const GRAPHQL_KEYWORDS = new Set(["query", "mutation", "subscription", "fragment", "on", "extend", "schema", "type", "interface", "union", "enum", "input", "scalar", "directive", "implements", "repeatable"]);

/** Colours GraphQL: keywords, $variables, Types, field names before a colon, strings, numbers and # comments. */
const graphqlLanguage = StreamLanguage.define<{ block: boolean }>({
  name: "graphql",
  startState: () => ({ block: false }),
  token(stream, state) {
    if (state.block) {
      while (!stream.eol()) {
        if (stream.match('"""')) {
          state.block = false;
          return "string";
        }
        stream.next();
      }
      return "string";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("{{", false)) {
      // A {{placeholder}} is coloured by the placeholder marks, so leave it as plain text.
      if (stream.match(/^\{\{[^{}\n]*\}\}/)) return null;
    }
    if (stream.match("#")) {
      stream.skipToEnd();
      return "lineComment";
    }
    if (stream.match('"""')) {
      state.block = true;
      while (!stream.eol()) {
        if (stream.match('"""')) {
          state.block = false;
          break;
        }
        stream.next();
      }
      return "string";
    }
    if (stream.match(/^"(?:[^"\\\n]|\\.)*"?/)) return "string";
    if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^\$[A-Za-z_][A-Za-z0-9_]*/)) return "atom";
    if (stream.match(/^@[A-Za-z_][A-Za-z0-9_]*/)) return "keyword";
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const word = stream.current();
      if (GRAPHQL_KEYWORDS.has(word)) return "keyword";
      if (word === "true" || word === "false" || word === "null") return "atom";
      if (/^[A-Z]/.test(word)) return "className";
      if (stream.match(/^\s*:/, false)) return "propertyName";
      return null;
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "#" } },
});

const editorTheme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "var(--bg-inset)", color: "var(--text)", fontSize: "var(--fs-sm)" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.55", overflow: "auto" },
    ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--faint)", border: "0" },
    ".cm-content": { padding: "8px 0", caretColor: "var(--accent-fg)" },
    ".cm-line": { padding: "0 12px" },
    "&.cm-focused": { outline: "none" },
    ".cm-cursor": { borderLeftColor: "var(--accent-fg)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--syn-selection) !important" },
    ".cm-activeLine": { backgroundColor: "transparent" },
    ".cm-matchingBracket": { backgroundColor: "var(--syn-bracket-bg)", outline: "1px solid var(--syn-bracket-ring)" },
    ".cm-placeholder": { color: "var(--muted)" },
    ".cm-template-var": { borderRadius: "4px", padding: "0 2px", textDecoration: "underline dotted", textUnderlineOffset: "3px" },
    "&.hover-var .cm-content, &.hover-var .cm-line": { cursor: "help" },
    ".cm-tooltip": { backgroundColor: "var(--bg-overlay)", border: "1px solid var(--border)", color: "var(--text)", borderRadius: "6px" },
    ".cm-diagnostic-error": { borderLeft: "3px solid var(--danger)" },
    ".cm-diagnostic-warning": { borderLeft: "3px solid var(--warn)" },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--warn)",
      textUnderlineOffset: "3px",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--danger)",
      textUnderlineOffset: "3px",
    },
  },
  { dark: true },
);

/** Highlights {{placeholders}} so they stand out from JSON values. */
const placeholderMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    matcher = new MatchDecorator({ regexp: placeholderPattern(), decoration: Decoration.mark({ class: "cm-template-var" }) });
    constructor(view: EditorView) {
      this.decorations = this.matcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = this.matcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

/** Greys out // and block comments, which the JSON grammar would otherwise mark as errors. */
const commentMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const mark = Decoration.mark({ class: "cm-json-comment" });
      return Decoration.set(findJsonComments(view.state.doc.toString()).map(([from, to]) => mark.range(from, to)));
    }
  },
  { decorations: (v) => v.decorations },
);

/** Colours brackets by nesting depth (rb-0 ... rb-3, rb-err). Only the brackets in view are decorated; the scan reruns when the text changes. */
function rainbowBrackets(language: BracketLanguage): Extension {
  const marks = new Map<string, Decoration>();
  const markFor = (cls: string) => {
    let d = marks.get(cls);
    if (!d) marks.set(cls, (d = Decoration.mark({ class: cls })));
    return d;
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      tokens: BracketToken[];
      constructor(view: EditorView) {
        this.tokens = findBrackets(view.state.doc.toString(), language);
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        if (u.docChanged) this.tokens = findBrackets(u.state.doc.toString(), language);
        if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        const ranges = [];
        for (const { from, to } of view.visibleRanges) {
          // Tokens are in text order, so a binary search finds the first one in view.
          let lo = 0;
          let hi = this.tokens.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.tokens[mid].index < from) lo = mid + 1;
            else hi = mid;
          }
          for (let i = lo; i < this.tokens.length && this.tokens[i].index < to; i++) {
            const t = this.tokens[i];
            ranges.push(markFor(bracketClass(t)).range(t.index, t.index + 1));
          }
        }
        return Decoration.set(ranges, true);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Tints each level of a line's leading whitespace (--ir-0 ... --ir-3) across the full line height. Only lines in view are decorated; the indent width is guessed again when the text changes. */
function indentRainbowBands(): Extension {
  const decos = new Map<string, Decoration>();
  const decoFor = (bg: string) => {
    let d = decos.get(bg);
    if (!d) {
      if (decos.size > 256) decos.clear();
      decos.set(bg, (d = Decoration.line({ class: "ir-line", attributes: { style: `--ir-bg:${bg}` } })));
    }
    return d;
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      unit: number;
      constructor(view: EditorView) {
        this.unit = this.guess(view);
        this.decorations = this.build(view);
      }
      guess(view: EditorView) {
        return view.state.doc.length > MAX_INDENT_CHARS ? 0 : guessIndentUnit(view.state.doc.toString());
      }
      update(u: ViewUpdate) {
        if (u.docChanged) this.unit = this.guess(u.view);
        if (u.docChanged || u.viewportChanged || u.state.tabSize !== u.startState.tabSize) {
          this.decorations = this.build(u.view);
        }
      }
      build(view: EditorView): DecorationSet {
        if (!this.unit) return Decoration.none;
        const tabSize = view.state.tabSize;
        const ranges = [];
        let last = -1;
        for (const { from, to } of view.visibleRanges) {
          for (let pos = from; pos <= to; ) {
            const line = view.state.doc.lineAt(pos);
            pos = line.to + 1;
            if (line.number === last) continue;
            last = line.number;
            const m = /^[ \t]+/.exec(line.text);
            // A line of only whitespace is blank, not indentation.
            if (!m || m[0].length === line.text.length) continue;
            const bg = indentGradient(m[0], this.unit, tabSize);
            if (bg) ranges.push(decoFor(bg).range(line.from));
          }
        }
        return Decoration.set(ranges, true);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

function issueLinter(find: (code: string) => CodeIssue[]): Extension {
  return [
    linter(
      (view) =>
        find(view.state.doc.toString()).map((issue): Diagnostic => {
          const d: Diagnostic = { from: issue.from, to: issue.to, severity: "warning", message: issue.message };
          if (issue.replacement !== undefined) {
            const insert = issue.replacement;
            d.actions = [{ name: "Replace", apply: (v, from, to) => v.dispatch({ changes: { from, to, insert } }) }];
          }
          return d;
        }),
      { delay: 300 },
    ),
    lintGutter(),
  ];
}

/** Lets Ctrl/Cmd+/ comment lines in a JSON body with //. */
const jsonCommentTokens = EditorState.languageData.of(() => [{ commentTokens: { line: "//", block: { open: "/*", close: "*/" } } }]);

const jsonLinter = linter(
  (view) => {
    const text = view.state.doc.toString();
    const problem = findJsonProblem(text);
    if (!problem) return [];
    const from = Math.min(problem.from, text.length);
    const to = Math.min(Math.max(problem.to, from + 1), text.length);
    const d: Diagnostic = { from, to: Math.max(to, from), severity: "error", message: problem.message };
    return [d];
  },
  { delay: 250 },
);

/** When pasting, if the whole body becomes valid JSON, format it. The format is its own undo step: Ctrl/Cmd + Z leaves the paste as pasted. */
const formatOnPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const pasted = event.clipboardData?.getData("text/plain");
    if (!pasted) return false;
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc.toString();
    const next = doc.slice(0, from) + pasted + doc.slice(to);
    const formatted = formatJson(next);
    if (formatted === null) return false;
    event.preventDefault();
    view.dispatch({ changes: { from, to, insert: pasted }, selection: { anchor: from + pasted.length }, userEvent: "input.paste" });
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
      selection: { anchor: formatted.length },
      userEvent: "input.format",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    return true;
  },
});

/** Formats the whole document as JSON when it is valid. */
export function formatEditorJson(view: EditorView): boolean {
  const formatted = formatJson(view.state.doc.toString());
  if (formatted === null) return false;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: formatted } });
  return true;
}

/** Formats the whole document as GraphQL when its brackets and strings are in order. */
export function formatEditorGraphql(view: EditorView): boolean {
  const formatted = formatGraphql(view.state.doc.toString());
  if (formatted === null) return false;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: formatted } });
  return true;
}

/** A warning to mark in the editor. With `replacement`, the hover offers a Replace button that swaps from..to for it. */
export interface CodeIssue {
  from: number;
  to: number;
  message: string;
  replacement?: string;
}

interface Props {
  value: string;
  onChange?: (value: string) => void;
  /** JSON mode adds highlighting, error marks, and format on paste. */
  json?: boolean;
  /** GraphQL mode adds highlighting and Shift+Alt+F to format the query. */
  graphql?: boolean;
  /** JavaScript mode adds highlighting, plus the given autocomplete source when there is one. */
  javascript?: boolean;
  completions?: CompletionSource;
  /** JavaScript mode only: finds warnings to underline in amber, e.g. Postman calls. */
  findIssues?: (code: string) => CodeIssue[];
  /** Receives the editor view once it exists (null when it goes away). */
  onView?: (view: EditorView | null) => void;
  /** Python or Bash highlighting, for showing exported scripts. Long lines scroll instead of wrapping. */
  language?: ScriptViewLanguage;
  readOnly?: boolean;
  /** Shows a line-number gutter (request and response bodies, script editors). */
  lineNumbers?: boolean;
  /** Opens the variable card on {{placeholders}} (hover, and Ctrl/Cmd+I with the caret in one). Left out where there are no variables to show. */
  variableHover?: VariableHover;
  placeholder?: string;
  ariaLabel?: string;
}

/** The parts of the variable card a text editor needs. */
export interface VariableHover {
  show(name: string, rect: DOMRect, origin: HTMLElement | null): void;
  leave(): void;
  open(name: string, rect: DOMRect, origin: HTMLElement | null): void;
}

/** The screen rectangle of the placeholder the position is in, or null when the pointer (if given) is not over it. */
function placeholderRect(view: EditorView, pos: number, pointer?: { x: number; y: number }) {
  const line = view.state.doc.lineAt(pos);
  const at = placeholderAt(line.text, pos - line.from);
  if (!at) return null;
  const start = view.coordsAtPos(line.from + at.from, 1);
  const end = view.coordsAtPos(line.from + at.to, -1);
  if (!start || !end) return null;
  const right = end.top === start.top ? end.left : view.contentDOM.getBoundingClientRect().right;
  const rect = new DOMRect(start.left, start.top, Math.max(right - start.left, 1), start.bottom - start.top);
  if (pointer && (pointer.x < rect.left || pointer.x > rect.right || pointer.y < rect.top || pointer.y > rect.bottom)) return null;
  return { name: at.name, rect };
}

/** Hover and Ctrl/Cmd+I for {{placeholders}}. The shortcut keeps its normal meaning (select parent syntax) anywhere else. */
function variableHoverExtension(hover: () => VariableHover | undefined): Extension {
  return [
    EditorView.domEventHandlers({
      mousemove(e, view) {
        const h = hover();
        if (!h) return;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const hit = pos === null ? null : placeholderRect(view, pos, { x: e.clientX, y: e.clientY });
        view.dom.classList.toggle("hover-var", !!hit);
        if (hit) h.show(hit.name, hit.rect, view.contentDOM);
        else h.leave();
      },
      mouseleave(_e, view) {
        view.dom.classList.remove("hover-var");
        hover()?.leave();
      },
    }),
    Prec.high(
      keymap.of([
        {
          key: "Mod-i",
          run(view) {
            const h = hover();
            if (!h) return false;
            const hit = placeholderRect(view, view.state.selection.main.head);
            if (!hit) return false;
            h.open(hit.name, hit.rect, view.contentDOM);
            return true;
          },
        },
      ]),
    ),
  ];
}

/** Marks text the app puts into the editor, which must not be reported back as the user's edit. */
const fromApp = Annotation.define<boolean>();

// Mod-Enter is left to the app (Send), so the editor does not also insert a line.
const editorKeys = defaultKeymap.filter((k) => k.key !== "Mod-Enter");

export function CodeEditor({
  value,
  onChange,
  json: isJson = false,
  javascript: isJs = false,
  graphql: isGraphql = false,
  completions,
  findIssues,
  onView,
  language,
  readOnly = false,
  lineNumbers = false,
  variableHover,
  placeholder,
  ariaLabel,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const hoverRef = useRef(variableHover);
  hoverRef.current = variableHover;
  const modeCompartment = useRef(new Compartment());
  const rainbowCompartment = useRef(new Compartment());
  const indentCompartment = useRef(new Compartment());
  const indentOn = useIndentRainbow();
  const rainbow = useRainbowBrackets();
  /**
   * Edits are passed on once per frame, not once per keystroke. Fast typing used to queue an app-wide update per key
   * and could trip React's "Maximum update depth exceeded" guard. `unsent` holds the latest text until it is flushed.
   */
  const unsent = useRef<string | null>(null);
  /** Every text handed to onChange that the parent hasn't echoed back yet; an incoming value in this set is our own edit arriving late. */
  const sent = useRef<string[]>([]);
  const frame = useRef(0);
  const flush = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const text = unsent.current;
    unsent.current = null;
    if (text === null) return;
    sent.current.push(text);
    if (sent.current.length > 50) sent.current.shift();
    onChangeRef.current?.(text);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  const modeExtensions = (): Extension[] => {
    if (language) return [scriptLanguages[language](), syntaxHighlighting(themedHighlight)];
    if (isJs) {
      return [
        javascript(),
        syntaxHighlighting(themedHighlight),
        completions && !readOnly ? autocompletion({ override: [completions] }) : [],
        findIssues && !readOnly ? issueLinter(findIssues) : [],
      ];
    }
    if (isGraphql) return [graphqlLanguage, syntaxHighlighting(themedHighlight)];
    return isJson ? [json(), jsonCommentTokens, commentMarks, syntaxHighlighting(themedHighlight), readOnly ? [] : [jsonLinter, formatOnPaste]] : [];
  };

  const rainbowLanguage: BracketLanguage = language ? (language === "bash" ? "shell" : "python") : isJs ? "js" : isGraphql ? "graphql" : isJson ? "json" : "plain";
  const rainbowExtension = (): Extension => (rainbow ? rainbowBrackets(rainbowLanguage) : []);

  useEffect(() => {
    if (!host.current) return;
    const extensions: Extension[] = [
      editorTheme,
      language ? [] : EditorView.lineWrapping,
      placeholderMarks,
      lineNumbers ? lineNumbersExt() : [],
      modeCompartment.current.of(modeExtensions()),
      rainbowCompartment.current.of(rainbowExtension()),
      indentCompartment.current.of(indentOn ? indentRainbowBands() : []),
      EditorView.contentAttributes.of({ "aria-label": ariaLabel ?? "Code", spellcheck: "false" }),
    ];
    if (readOnly) {
      extensions.push(EditorState.readOnly.of(true), EditorView.editable.of(false));
    } else {
      extensions.push(
        variableHoverExtension(() => hoverRef.current),
        bracketMatching(),
        history(),
        closeBrackets(),
        keymap.of([
          ...closeBracketsKeymap,
          ...editorKeys,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.domEventHandlers({
          keydown(e, v) {
            // Shortcuts such as Send and Save read the request, so hand over the latest text first.
            if (e.metaKey || e.ctrlKey) flushRef.current();
            if (isJs || !isFormatShortcut(e)) return false;
            e.preventDefault();
            if (isGraphql) formatEditorGraphql(v);
            else formatEditorJson(v);
            return true;
          },
          blur() {
            flushRef.current();
          },
        }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || u.transactions.every((tr) => !tr.docChanged || tr.annotation(fromApp))) return;
          unsent.current = u.state.doc.toString();
          if (!frame.current) frame.current = requestAnimationFrame(() => flushRef.current());
        }),
      );
    }
    if (placeholder) extensions.push(placeholderExt(placeholder));
    view.current = new EditorView({ state: EditorState.create({ doc: value, extensions }), parent: host.current });
    onViewRef.current?.(view.current);
    return () => {
      flushRef.current();
      onViewRef.current?.(null);
      view.current?.destroy();
      view.current = null;
    };
    // The editor is created once; value, mode and handlers are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, lineNumbers]);

  // Keep the editor in step when the value changes from outside (loading a saved request, Format button, new response).
  useEffect(() => {
    const v = view.current;
    // Text typed since the last flush is newer than the value coming in.
    if (unsent.current !== null) return;
    // The parent re-rendering with text this editor sent earlier is a late echo, not an outside change: applying it
    // would overwrite newer typing and move the caret.
    const echo = sent.current.indexOf(value);
    if (echo !== -1) {
      sent.current.splice(0, echo + 1);
      return;
    }
    sent.current = [];
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, annotations: fromApp.of(true) });
    }
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: modeCompartment.current.reconfigure(modeExtensions()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isJson, isJs, isGraphql, language, findIssues]);

  useEffect(() => {
    view.current?.dispatch({ effects: rainbowCompartment.current.reconfigure(rainbowExtension()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rainbow, rainbowLanguage]);

  useEffect(() => {
    view.current?.dispatch({ effects: indentCompartment.current.reconfigure(indentOn ? indentRainbowBands() : []) });
  }, [indentOn]);

  return <div ref={host} className={`code-editor rs-editor bg-card text-foreground ${readOnly ? "readonly" : ""} ${lineNumbers ? "with-lines" : ""}`} />;
}
