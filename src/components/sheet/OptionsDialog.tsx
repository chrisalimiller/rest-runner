import { useState } from "react";
import type { BatchOptions } from "../../lib/batch";
import type { CaptureRule } from "../../lib/capture";
import { CaptureEditor, type CaptureSample } from "../CaptureEditor";
import { PresetField } from "../PresetField";
import { Modal } from "../shell/Modal";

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
    <Modal label="How rows are sent" onClose={onClose} className="rs-options">
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          onDone(options, captures);
        }}
      >
        <h3>How rows are sent</h3>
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
        <label className="check">
          <input type="checkbox" checked={options.httpErrorsFail} onChange={(e) => set({ httpErrorsFail: e.target.checked })} />
          Count 4xx and 5xx as failures
        </label>
        <label className="check">
          <input type="checkbox" checked={options.stopOnFailure} onChange={(e) => set({ stopOnFailure: e.target.checked })} />
          Stop at the first failure
        </label>
        <h4>Columns from the answer</h4>
        <CaptureEditor rules={captures} onChange={setCaptures} hint="Open a row and click a value in its answer, or add a column with its path here, such as $.data.account.status." loadSample={loadSample} />
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary">
            Done
          </button>
        </div>
      </form>
    </Modal>
  );
}
