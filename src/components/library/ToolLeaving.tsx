import type { ComponentProps } from "react";
import type { DraftAnswer } from "../../lib/importCommit";
import { libraryStore } from "../../lib/library/libraryStore";
import { requestLookup } from "../../lib/testing/requestSources";
import { saveBlockers } from "../../lib/tools/builder";
import { saveDraft, savedTool, setDraft, toolViews } from "../../lib/tools/toolView";
import { useToast } from "../shell/Toast";
import { UnsavedDialog } from "../tools/UnsavedDialog";

interface QuestionProps extends Pick<ComponentProps<typeof UnsavedDialog>, "why" | "cancelLabel"> {
  toolId: string;
  /** Null when the person goes on editing. */
  onAnswer: (answer: DraftAnswer | null) => void;
}

/** Asks what becomes of the edits of a tool. It changes nothing itself. */
export function ToolDraftQuestion({ toolId, onAnswer, ...text }: QuestionProps) {
  const { draft } = toolViews.get(toolId);
  const blocked = draft ? saveBlockers(draft, requestLookup(libraryStore.get().collections))[0]?.message : undefined;
  return (
    <UnsavedDialog
      {...text}
      toolName={draft?.name ?? savedTool(toolId)?.name ?? ""}
      blocked={blocked}
      onCancel={() => onAnswer(null)}
      onDiscard={() => onAnswer("discard")}
      onSave={() => onAnswer("save")}
    />
  );
}

/** Asks before the tab of a tool closes or editing is left. */
export function ToolLeaving({ toolId, onDone }: { toolId: string; /** `left` is false when the person goes on editing. */ onDone: (left: boolean) => void }) {
  const toast = useToast();
  return (
    <ToolDraftQuestion
      toolId={toolId}
      onAnswer={(answer) => {
        if (answer === "discard") setDraft(toolId, null);
        if (answer !== "save" || saveDraft(toolId, toast.show)) onDone(answer !== null);
      }}
    />
  );
}
