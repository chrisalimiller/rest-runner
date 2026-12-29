import React from "react";
import ReactDOM from "react-dom/client";
import Root from "./Root";
import { ErrorBoundary } from "./components/shell/ErrorBoundary";
import { ImportRecoveryScreen } from "./components/shell/ImportRecoveryScreen";
import { SecretsNotice } from "./components/shell/SecretsNotice";
import { ToastProvider } from "./components/shell/Toast";
import { recoverImportJournal, type ImportJournalEntry } from "./lib/importJournal";
import { installStorageRedaction } from "./lib/redactStorage";
import { startRunStore } from "./lib/runs/runStore";
import { initSecretStore } from "./lib/secretStore";
import { hasUnsavedSheets, startSheets } from "./lib/sheet/sheetStore";
import { runSecretsMigration } from "./lib/secretsMigration";
import { installAutocorrectOff } from "./lib/disableAutocorrect";
import { initTheme } from "./lib/theme";
import { initDensity } from "./lib/density";
import { showWindowWhenReady } from "./lib/showWindow";
import { setupWindowChrome } from "./lib/windowChrome";
import "./assets/fonts/red-hat-text/red-hat-text.css";
import "./assets/fonts/red-hat-display/red-hat-display.css";
import "./assets/fonts/jetbrains-mono/jetbrains-mono.css";
import "./styles.css";
import "./components/testing/testing.css";
import "./layout.css";
import "./motion.css";

installStorageRedaction();
installAutocorrectOff();
initTheme();
initDensity();
setupWindowChrome();
showWindowWhenReady();
window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedSheets()) event.preventDefault();
});

const rootEl = document.getElementById("root") as HTMLElement;
const reactRoot = ReactDOM.createRoot(rootEl);

function renderApp() {
  reactRoot.render(
    <React.StrictMode>
      <ErrorBoundary>
        <ToastProvider>
          <Root />
          <SecretsNotice />
        </ToastProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
  // After the first render: moves any plain-text secrets from local storage into the keychain (retried next launch on failure).
  void runSecretsMigration();
  startRunStore();
}

function renderRecovery(entry: ImportJournalEntry | null, error: string, failedKeys: string[]) {
  reactRoot.render(
    <React.StrictMode>
      <ErrorBoundary>
        <ImportRecoveryScreen
          entry={entry}
          error={error}
          failedKeys={failedKeys}
          onRecovered={() => void startApp()}
        />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

async function startApp() {
  // Check and replay any unfinished import recovery journal BEFORE reading stores, migrating schedules/secrets,
  // opening sheets/runs, or rendering the workspace.
  const recovery = await recoverImportJournal();
  if (recovery.status === "blocked") {
    renderRecovery(recovery.entry, recovery.error, recovery.failedKeys);
    return;
  }
  if (recovery.status === "unavailable") {
    renderRecovery(null, `Could not open the recovery journal: ${recovery.error}`, []);
    return;
  }
  // Load secrets from the keychain first (bounded by an internal timeout) so the first render has them.
  // If that ever throws, the app still renders (without secrets) instead of showing a blank screen.
  // Which requests are sheets is read beside it (it never rejects), so none first opens without its rows.
  await Promise.all([initSecretStore().catch(() => undefined), startSheets()]);
  renderApp();
}

void startApp();
