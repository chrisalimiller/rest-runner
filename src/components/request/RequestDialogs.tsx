import { ExampleDialog, MoveDialog, SaveRequestDialog } from "../CollectionDialogs";
import { CurlImportDialog } from "./CurlImportDialog";
import {
canMove, exampleContent, move, requestNode, type Destination
} from "../../lib/collections";
import { redactForStorage } from "../../lib/redactStorage";
import { useLibrary } from "../../lib/library/libraryStore";
import { distinctUsedItems, formatDeleteUsedWarning } from "../../lib/library/usedBy";
import { FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";
import {
updateTabDef
} from "../../lib/library/tabs";
import { planExample, planInsert, resolveDest } from "../../lib/requestSaves";
import "../panelsSidebarMotion.css";

import { rowKey, rowsOf } from "../../lib/library/libraryTree";
import { expand } from "../../lib/library/treeView";
import { sampleOutcome, setCollections, type Requests } from "./useRequests";

/** The dialogs of the open requests and the collections: save, move, delete, example and cURL. */
export function RequestDialogs({ requests }: { requests: Requests }) {
  const { dialog, setDialog, cancelSave, attemptSave, notSaved, notify, commitCollections, applyTabs, openTab, patchRuntime, envVars, requestDelete, deleteNow, curlDialog, setCurlDialog, createFromCurl, activeEnv, certificateList } = requests;
  const collections = useLibrary("collections");
  return (
    <>
      {curlDialog && (
        <CurlImportDialog
          initialText={curlDialog.text}
          initialOpenIn={curlDialog.openIn}
          initialDest={curlDialog.dest}
          saveTicked={curlDialog.saveTicked}
          collections={collections}
          environment={activeEnv}
          certificates={certificateList}
          onCreate={createFromCurl}
          onEdit={() => cancelSave("curl")}
          onClose={() => setCurlDialog(null)}
        />
      )}
      {dialog?.type === "save" && (
        <SaveRequestDialog
          collections={collections}
          initialName={dialog.def.name}
          initialDest={dialog.dest}
          onClose={() => setDialog(null)}
          onEdit={() => cancelSave("dialog")}
          onSave={(name, choice) => attemptSave("dialog", (latest) => {
            const { def } = dialog;
            const copy = { ...structuredClone(def), name };
            const plan = planInsert(latest, choice, [requestNode(copy)]);
            if ("gone" in plan) {
              notSaved(name, plan.gone);
              return "gone";
            }
            if (!commitCollections(plan.next)) return "refused";
            const { dest } = plan;
            applyTabs((t) => updateTabDef(t, dialog.tabId, (current) => current === def ? copy : current));
            expand(...rowsOf(dest));
            setDialog(null);
            notify(`Saved "${name}".`);
            return "saved";
          })}
        />
      )}
      {dialog?.type === "delete-many" && (
        <Modal label={`Delete ${dialog.kind}`} onClose={() => setDialog(null)} className="small-modal">
          <div className="modal-head">
            <h3>Delete {dialog.action.label}?</h3>
          </div>
          <div className="dialog-body">
            <p>
              This {dialog.kind} and the {dialog.count} requests in it will be deleted. You can undo it from the message that appears for a few seconds.
            </p>
          </div>
          <div className="modal-foot">
            <button className="secondary" onClick={() => setDialog(null)} autoFocus>
              Cancel
            </button>
            <span className="flex-gap" />
            <button
              className="secondary danger"
              onClick={() => {
                const a = dialog.action;
                setDialog(null);
                requestDelete(a, true);
              }}
            >
              Delete {dialog.count} requests
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === "delete-used" && (
        <Modal label="Delete used request" onClose={() => setDialog(null)} className="small-modal">
          <div className="modal-head">
            <h3>Delete {dialog.action.label}?</h3>
          </div>
          <div className="dialog-body">
            <p>{formatDeleteUsedWarning(dialog.uses, dialog.rows)}</p>
            <ul className="delete-used-list">
              {distinctUsedItems(dialog.uses).map((item) => (
                <li key={`${item.kind}:${item.id}`}>
                  {item.kind === "suite" ? (
                    <TestingIcon size={13} className="where-used-icon" />
                  ) : item.kind === "flow" ? (
                    <FlowsIcon size={13} className="where-used-icon" />
                  ) : (
                    <ToolsIcon size={13} className="where-used-icon" />
                  )}
                  <span className="delete-used-name" title={item.name}>
                    {item.name}
                  </span>
                  {item.projectName && <span className="where-used-project">{item.projectName}</span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="modal-foot">
            <button className="secondary" onClick={() => setDialog(null)} autoFocus>
              Cancel
            </button>
            <span className="flex-gap" />
            <button
              className="secondary danger"
              onClick={() => {
                const a = dialog.action;
                setDialog(null);
                deleteNow(a);
              }}
            >
              Delete anyway
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === "move" && (
        <MoveDialog
          collections={collections}
          itemName={dialog.name}
          allow={(d) => canMove(collections, dialog.id, d)}
          onClose={() => setDialog(null)}
          onMove={(choice) => {
            let dest: Destination | undefined;
            setCollections((now) => {
              const destination = resolveDest(now, choice);
              if (!destination) return now;
              dest = destination.dest;
              return move(destination.cols, dialog.id, dest);
            });
            if (!dest) return;
            expand(...rowsOf(dest));
            setDialog(null);
          }}
        />
      )}
      {dialog?.type === "example" && (
        <ExampleDialog
          requestName={dialog.requestName}
          initialName={dialog.exampleName}
          choice={dialog.choice.kind}
          responseLabel={dialog.choice.kind === "none" ? "" : `${dialog.choice.sample.response.status} ${dialog.choice.sample.response.statusText}`.trim()}
          onClose={() => setDialog(null)}
          onEdit={() => cancelSave("dialog")}
          onSave={(name, keepResponse) => {
            const content = exampleContent(dialog.base, keepResponse && dialog.choice.kind !== "none" ? dialog.choice.sample : null);
            // Masked now: a secret that is replaced later is no longer known. The new tab still shows the answer as it came.
            const kept = { ...content, response: redactForStorage(content.response) };
            attemptSave("dialog", (latest) => {
              const r = planExample(latest, dialog.requestId, name, kept);
              if ("gone" in r) {
                notify(`"${name}" was not saved: the request "${dialog.requestName}" was deleted.`);
                return "gone";
              }
              if (!commitCollections(r.next)) return "refused";
              expand(rowKey("request", dialog.requestId));
              // The new example opens in its own tab; with a sample kept, that tab shows it.
              const { id } = openTab(r.example.request, { permanent: true });
              if (content.response) patchRuntime(id, { outcome: sampleOutcome(r.example, content.response, envVars), outcomeIsSample: true, runEnvironment: undefined });
              setDialog(null);
              notify(`Saved example "${name}".`);
              return "saved";
            });
          }}
        />
      )}
    </>
  );
}
