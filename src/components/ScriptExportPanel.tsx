import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { saveTextFile } from "../lib/saveFile";
import { buildScript, SCRIPT_LANGUAGES, scriptExportNotes, scriptFileName, scriptRunCommand, type ScriptExportInput, type ScriptLanguage } from "../lib/scriptExport";
import { isString, load, save } from "../lib/storage";
import { CodeEditor } from "./CodeEditor";

const LANGUAGE_KEY = "rest-runner.script-export-language";
const LANGUAGES = Object.keys(SCRIPT_LANGUAGES) as ScriptLanguage[];

interface Props {
  input: ScriptExportInput;
}

/** The rows as a Python or Bash script: shown in the app to copy, or saved to a file. */
export function ScriptExportPanel({ input }: Props) {
  const [language, setLanguage] = useState<ScriptLanguage>(() => {
    const saved = load<ScriptLanguage>(LANGUAGE_KEY, "python", isString);
    return Object.prototype.hasOwnProperty.call(SCRIPT_LANGUAGES, saved) ? saved : "python";
  });
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    save(LANGUAGE_KEY, language);
    setStatus(null);
  }, [language]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  // Rebuilt when the request, options, environment or CSV change, so the view always matches what Save would write.
  const script = useMemo(() => buildScript(language, input), [language, input]);
  const notes = scriptExportNotes(input);
  const { label, filterName, extension } = SCRIPT_LANGUAGES[language];
  const windows = navigator.userAgent.includes("Windows");
  const fileName = scriptFileName(input.def, language);

  const copy = () => {
    setStatus(null);
    void navigator.clipboard?.writeText(script).then(
      () => setCopied(true),
      (e: unknown) => setStatus({ ok: false, text: `Could not copy the script: ${e instanceof Error ? e.message : String(e)}` }),
    );
  };

  const saveScript = async () => {
    setStatus(null);
    try {
      const result = await saveTextFile(fileName, script, filterName, extension);
      if (!result.saved) return;
      const savedName = result.path?.split(/[\\/]/).pop() ?? fileName;
      const command = scriptRunCommand(language, savedName, input.csvName, windows);
      setStatus({ ok: true, text: `Saved${result.path ? ` to ${result.path}` : ""}. Run it in a terminal with: ${command}` });
    } catch (e) {
      setStatus({ ok: false, text: `Could not save the script: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  return (
    <div className="batch-export" aria-label="Export script">
      <p className="small">
        Send these rows in a terminal without the app. Copy the script below, or save it to a file. It sends the request once per row of a CSV you
        give it, with the options above, and writes a results CSV like the app's CSV report. Python needs Python 3.8 or newer. Bash needs curl;
        on Windows run it in Git Bash or WSL.
      </p>
      {notes.map((note) => (
        <p key={note} className="warning small">
          {note}
        </p>
      ))}
      <div className="script-export-head flex flex-wrap items-center gap-2">
        <Tabs variant="underline" value={language} onValueChange={(v) => setLanguage(v as ScriptLanguage)} className="gap-0">
          <TabsList className="w-auto" aria-label="Script language">
            {LANGUAGES.map((lang) => (
              <TabsTrigger key={lang} value={lang}>
                {SCRIPT_LANGUAGES[lang].label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="muted small mono">{fileName}</span>
        <span className="flex-gap" />
        <Button type="button" variant="outline" size="sm" onClick={copy} title={`Copy the ${label} script`}>
          {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => void saveScript()} title={`Save the ${label} script to a file`}>
          <Save className="size-3.5" />
          Save to file…
        </Button>
      </div>
      <div className="code-view-frame script-export-code overflow-hidden rounded-md border border-border bg-card">
        <CodeEditor value={script} language={language} readOnly ariaLabel={`${label} script`} />
      </div>
      <p className="muted small">
        To run a copied script, paste it into a file named <code>{fileName}</code>, then run{" "}
        <code>{scriptRunCommand(language, fileName, input.csvName, windows)}</code>.
      </p>
      {status && <p className={`small ${status.ok ? "muted" : "warning"}`}>{status.text}</p>}
    </div>
  );
}
