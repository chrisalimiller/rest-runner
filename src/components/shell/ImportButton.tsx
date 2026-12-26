import { useRef } from "react";

/** "Import": a real button (reachable by keyboard) that opens the file picker of a hidden input. Styled as a sidebar link unless told otherwise. */
export function ImportButton({ title, onImport, className = "link-btn" }: { title: string; onImport: (file: File) => void; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} title={title} onClick={() => input.current?.click()}>
        Import
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImport(f);
          e.target.value = "";
        }}
      />
    </>
  );
}
