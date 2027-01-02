import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseCsv } from "../../../lib/csv";

/** A longer text makes each letter typed in the box take longer than a person waits for. */
const MAX_EDIT_CHARS = 10_000;

interface Props {
  value: string;
  invalid: boolean;
  placeholder?: string;
  onChange: (text: string) => void;
}

/** The text of a CSV. A long one is counted instead of shown, and is changed by loading a file. */
export function CsvTextBox({ value, invalid, placeholder, onChange }: Props) {
  const long = value.length > MAX_EDIT_CHARS;
  const rows = useMemo(() => (long ? parseCsv(value).rows.length : 0), [long, value]);
  if (long) {
    return (
      <Input
        type="text"
        autoFocus
        readOnly
        className="h-7 text-xs text-muted-foreground"
        value={`${rows.toLocaleString("en-US")} rows. Too long to edit here, load a file instead.`}
      />
    );
  }
  return (
    <Textarea
      autoFocus
      className="mono text-xs"
      rows={3}
      value={value}
      placeholder={placeholder}
      aria-invalid={invalid}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
