import { useState } from "react";
import { certificatesForExport } from "../lib/certificatesFile";
import { loadCertificates } from "../lib/certificates";
import type { Environment } from "../lib/environments";
import { isTauri } from "../lib/http";
import { libraryStore } from "../lib/library/libraryStore";
import { saveTextFile } from "../lib/saveFile";
import { secretValues } from "../lib/secrets";
import { toWorkspaceFile } from "../lib/workspace";
import { ExportWorkspaceDialog } from "./CollectionDialogs";

/** Export workspace, with the question about secret values and certificate files. */
export function useWorkspaceExport(environments: Environment[], notify: (message: string) => void) {
  const [asking, setExportDialog] = useState(false);
  /** Entries whose files the desktop app holds, so an export could carry them. */
  const certificateFileCount = () => (isTauri() ? loadCertificates().filter((c) => !c.needsFile).length : 0);

  const exportWorkspace = async (includeSecrets: boolean, includeCertificateFiles = false) => {
    try {
      const certificates = await certificatesForExport(loadCertificates(), includeCertificateFiles && isTauri());
      const { projects, collections, suites, flows, tools } = libraryStore.get();
      const result = await saveTextFile("rest-runner-export.json", toWorkspaceFile(collections, environments, { includeSecrets, projects, suites, flows, tools, certificates }), "REST Runner export", "json");
      if (result.saved) notify(result.path ? `Exported to ${result.path}` : "Export downloaded.");
    } catch (e) {
      notify(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Asks about secret values and certificate files first when there are any to ask about. */
  const startExport = () => {
    if (secretValues(environments).length > 0 || certificateFileCount() > 0) setExportDialog(true);
    else void exportWorkspace(false);
  };

  return { startExport, exportDialog: asking ? (
        <ExportWorkspaceDialog
          secretCount={secretValues(environments).length}
          onClose={() => setExportDialog(false)}
          certificateFileCount={certificateFileCount()}
          onExport={(include, includeCertificateFiles) => {
            setExportDialog(false);
            void exportWorkspace(include, includeCertificateFiles);
          }}
        />
  ) : null };
}
