import { useState } from "react";
import { certificatesForExport } from "../lib/certificatesFile";
import { loadCertificates } from "../lib/certificates";
import { listRequests } from "../lib/collections";
import type { Environment } from "../lib/environments";
import { isTauri } from "../lib/http";
import { libraryStore } from "../lib/library/libraryStore";
import { saveTextFile } from "../lib/saveFile";
import { secretValues } from "../lib/secrets";
import { rowsWarning, sheetsForFile, type FileSheet } from "../lib/sheet/sheetFile";
import { toWorkspaceFile } from "../lib/workspace";
import { ExportWorkspaceDialog } from "./CollectionDialogs";

/** Export workspace, with the question about secret values and certificate files. */
export function useWorkspaceExport(environments: Environment[], notify: (message: string) => void) {
  /** What the file will hold, while the dialog asks. */
  const [asking, setAsking] = useState<{ sheets: FileSheet[]; rows: string | null } | null>(null);
  /** Entries whose files the desktop app holds, so an export could carry them. */
  const certificateFileCount = () => (isTauri() ? loadCertificates().filter((c) => !c.needsFile).length : 0);

  const exportWorkspace = async (sheets: FileSheet[], includeSecrets: boolean, includeCertificateFiles = false) => {
    try {
      const certificates = await certificatesForExport(loadCertificates(), includeCertificateFiles && isTauri());
      const { projects, collections, suites, flows, tools } = libraryStore.get();
      const result = await saveTextFile("rest-runner-export.json", toWorkspaceFile(collections, environments, { includeSecrets, projects, suites, flows, tools, certificates, sheets }), "REST Runner export", "json");
      if (result.saved) notify(result.path ? `Exported to ${result.path}` : "Export downloaded.");
    } catch (e) {
      notify(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Asks first when there is something to decide or to know: secret values, certificate files, rows of data. */
  const startExport = async () => {
    const requests = listRequests(libraryStore.get().collections).map((r) => r.request);
    let sheets: FileSheet[];
    try {
      sheets = await sheetsForFile(requests.map((r) => r.id));
    } catch (e) {
      // A file that lacks rows without a word would be worse than none.
      return notify(`Could not export: the rows of a request could not be read. ${e instanceof Error ? e.message : String(e)}`);
    }
    const rows = rowsWarning(sheets, (id) => requests.find((r) => r.id === id)?.name || "Untitled request");
    if (rows || secretValues(environments).length > 0 || certificateFileCount() > 0) setAsking({ sheets, rows });
    else void exportWorkspace(sheets, false);
  };

  return { startExport: () => void startExport(), exportDialog: asking ? (
        <ExportWorkspaceDialog
          secretCount={secretValues(environments).length}
          rows={asking.rows}
          onClose={() => setAsking(null)}
          certificateFileCount={certificateFileCount()}
          onExport={(include, includeCertificateFiles) => {
            setAsking(null);
            void exportWorkspace(asking.sheets, include, includeCertificateFiles);
          }}
        />
  ) : null };
}
