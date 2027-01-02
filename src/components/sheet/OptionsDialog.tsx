import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import type { BatchOptions } from "../../lib/batch";
import type { CaptureRule } from "../../lib/capture";
import { CaptureEditor, type CaptureSample } from "../CaptureEditor";
import { PresetField } from "../PresetField";

interface Props {
  options: BatchOptions;
  captures: readonly CaptureRule[];
  loadSample: () => Promise<CaptureSample>;
  onDone: (options: BatchOptions, captures: CaptureRule[]) => void;
  onClose: () => void;
}

/** How the rows are sent, and the columns that are read from each answer. */
export function OptionsDialog({ options: before, captures: rulesBefore, loadSample, onDone, onClose }: Props) {
  const [options, setOptions] = useState(before);
  const [captures, setCaptures] = useState(() => [...rulesBefore]);
  const set = (change: Partial<BatchOptions>) => setOptions((now) => ({ ...now, ...change }));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="rs-options max-w-lg border-border bg-popover p-5">
        <DialogHeader>
          <DialogTitle>How rows are sent</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            onDone(options, captures);
          }}
        >
          <PresetField label="Concurrent requests" value={options.concurrency} presets={[1, 5, 10, 25]} min={1} max={50} step={1} onChange={(concurrency) => set({ concurrency })} />
          <PresetField
            label="Delay between requests"
            value={options.delayMs}
            presets={[0, 100, 250, 500, 1000]}
            min={0}
            max={600000}
            step={100}
            unit="ms"
            format={(v) => (v === 1000 ? "1 s" : `${v} ms`)}
            onChange={(delayMs) => set({ delayMs })}
          />
          <div className="flex flex-col gap-2 pt-1">
            <Label className="check flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground">
              <Checkbox checked={options.httpErrorsFail} onCheckedChange={(c) => set({ httpErrorsFail: c === true })} />
              Count 4xx and 5xx as failures
            </Label>
            <Label className="check flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground">
              <Checkbox checked={options.stopOnFailure} onCheckedChange={(c) => set({ stopOnFailure: c === true })} />
              Stop at the first failure
            </Label>
          </div>
          <Separator className="my-1" />
          <div className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold text-foreground">Columns from the answer</h4>
            <CaptureEditor rules={captures} onChange={setCaptures} hint="Open a row and click a value in its answer, or add a column with its path here, such as $.data.account.status." loadSample={loadSample} />
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Done
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
