import { useMemo } from "react";
import { bracketSegments, guessLanguage, type BracketLanguage } from "../lib/rainbowBrackets";
import { MAX_INDENT_CHARS, guessIndentUnit, indentSegments } from "../lib/indentRainbow";
import { useIndentRainbow } from "./useIndentRainbow";
import { useRainbowBrackets } from "./useRainbowBrackets";

interface Props {
  text: string;
  /** Rules for strings and comments. Left out, JSON rules are used when the text starts with { or [, otherwise every bracket counts. */
  language?: BracketLanguage;
}

/** Text with its brackets coloured by nesting depth (plain text when the setting is off). Put it inside a <pre>. */
export function RainbowText({ text, language }: Props) {
  const on = useRainbowBrackets();
  const indent = useIndentRainbow();
  const segments = useMemo(() => {
    if (!on && !indent) return null;
    let parts = on ? bracketSegments(text, language ?? guessLanguage(text)) : [{ text }];
    if (indent && text.length <= MAX_INDENT_CHARS) parts = indentSegments(parts, guessIndentUnit(text));
    return parts;
  }, [on, indent, text, language]);
  if (!segments || segments.length === 1) return <>{text}</>;
  return (
    <>
      {segments.map((s, i) =>
        s.className ? (
          <span key={i} className={s.className}>
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </>
  );
}
