import React from "react";
import ReactDOM from "react-dom/client";
import Root from "./Root";
import { ErrorBoundary } from "./components/shell/ErrorBoundary";
import { SecretsNotice } from "./components/shell/SecretsNotice";
import { ToastProvider } from "./components/shell/Toast";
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

function render() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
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

// Load secrets from the keychain first (bounded by an internal timeout) so the first render has them.
// If that ever throws, the app still renders (without secrets) instead of showing a blank screen.
// Which requests are sheets is read beside it (it never rejects), so none first opens without its rows.
void Promise.all([initSecretStore().catch(() => undefined), startSheets()]).then(render);
