import { libraryStore } from "../../lib/library/libraryStore";
import { requestLookup } from "../../lib/testing/requestSources";
import { saveBlockers } from "../../lib/tools/builder";
import { saveDraft, savedTool, setDraft, toolViews } from "../../lib/tools/toolView";
import { useToast } from "../shell/Toast";
import { UnsavedDialog } from "../tools/UnsavedDialog";

/** Asks what becomes of the edits of a tool before its tab closes or Build is left. */
export function ToolLeaving({ toolId, onDone }: { toolId: string; /** `left` is false when the person goes on editing. */ onDone: (left: boolean) => void }) {
  const toast = useToast();
  const { draft } = toolViews.get(toolId);
  const blocked = draft ? saveBlockers(draft, requestLookup(libraryStore.get().collections))[0]?.message : undefined;
  return (
    <UnsavedDialog
      toolName={draft?.name ?? savedTool(toolId)?.name ?? ""}
      blocked={blocked}
      onCancel={() => onDone(false)}
      onDiscard={() => {
        setDraft(toolId, null);
        onDone(true);
      }}
      onSave={() => {
        if (saveDraft(toolId, toast.show)) onDone(true);
      }}
    />
  );
}
