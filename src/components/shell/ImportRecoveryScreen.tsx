import { useState } from "react";
import { buildRecoveryExport, recoverImportJournal, type ImportJournalEntry } from "../../lib/importJournal";
import "./shell.css";

interface Props {
  entry: ImportJournalEntry | null;
  error: string;
  failedKeys: string[];
  onRecovered: () => void;
}

/**
 * Shown in place of the workspace when a prior import or undo left an unresolved recovery journal.
 * Blocks normal reads, migrations, and writes until storage accepts the saved before-snapshot.
 */
export function ImportRecoveryScreen({ entry, error: initialError, failedKeys: initialKeys, onRecovered }: Props) {
  const [error, setError] = useState(initialError);
  const [failedKeys, setFailedKeys] = useState(initialKeys);
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    setBusy(true);
    try {
      const res = await recoverImportJournal();
      if (res.status === "clean" || res.status === "recovered") {
        onRecovered();
        return;
      }
      if (res.status === "blocked") {
        setFailedKeys(res.failedKeys);
        setError(res.error);
      } else {
        setError(`Could not open the recovery journal: ${res.error}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!entry) return;
    const blob = new Blob([buildRecoveryExport(entry)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rest-runner-recovery-${entry.txnId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="first-run" role="alert">
      <div className="first-run-card">
        <h1>Recovery needed</h1>
        <p className="muted">
          A previous {entry?.op === "undo" ? "undo" : "import"} did not finish, and local storage refused to put everything back.
          REST Runner stopped before opening your workspace so partial data is not overwritten.
        </p>
        <pre className="crash-message">{error}</pre>
        {failedKeys.length > 0 && (
          <p className="muted">Keys still waiting to be restored: {failedKeys.join(", ")}.</p>
        )}
        {entry && entry.auxiliaryNotes.length > 0 && (
          <p className="muted">
            Additional data that may also have been touched (not covered by local storage snapshots): {entry.auxiliaryNotes.join(", ")}.
          </p>
        )}
        <p className="muted">
          Free some storage space, then retry recovery. You can also export a non-secret copy of the saved recovery snapshot first.
        </p>
        <div className="crash-actions">
          <button className="primary-outline" disabled={busy} onClick={() => void retry()}>
            {busy ? "Retrying…" : "Retry recovery"}
          </button>
          {entry && (
            <button disabled={busy} onClick={download}>
              Export recovery snapshot
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
