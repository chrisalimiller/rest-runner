import { OP_LABELS, SOURCE_LABELS, opNeedsValue } from "../../testing/assertions";
import type { Vars } from "../../template";
import { formatMs } from "../flows";
import type { FlowItems } from "../items";
import { describeSchedule } from "../schedule";
import type { Flow, FlowNode, FlowOutput, RunRequestNode } from "../types";
import { describeKeep, displayKeepPath, takeNameSuggestions, takeValueSuggestions } from "../values";
import type { StepEnd } from "./model";

export type StepPart =
  | { kind: "words"; text: string }
  | { kind: "chip"; text: string; field: string; id?: string; method?: string }
  | { kind: "value"; text: string; name?: string };

export interface SentenceLine {
  parts: StepPart[];
  label?: string;
  enabled?: boolean;
}

export interface StepSentence {
  main: SentenceLine;
  details: SentenceLine[];
}

const words = (text: string): StepPart => ({ kind: "words", text });
const chip = (field: string, text: string, id?: string, method?: string): StepPart =>
  ({ kind: "chip", field, text, ...(id === undefined ? {} : { id }), ...(method ? { method } : {}) });
const value = (text: string, name?: string): StepPart => ({ kind: "value", text, ...(name ? { name } : {}) });
const line = (...parts: StepPart[]): SentenceLine => ({ parts });

export function describeStep(node: FlowNode, items: FlowItems, _number?: number): StepSentence {
  const details: SentenceLine[] = [];
  let main: SentenceLine;
  switch (node.type) {
    case "start":
      main = line(words("Start when I press "), chip("trigger", "Run"));
      break;
    case "schedule":
      main = line(words("Start on a schedule "), chip("schedule", describeSchedule(node.schedule)), ...(node.enabled ? [] : [words(" (off)")]));
      break;
    case "run-request": {
      const request = items.findRequest(node.requestId);
      const requestText = request
        ? (request.name.trim() || "Untitled request")
        : node.requestId
          ? "Deleted request"
          : "Pick a saved request";
      main = line(words("Send "), chip("requestId", requestText, node.requestId, request?.method));
      let takeCount = 0;
      for (const take of node.takes ?? []) {
        const takeName = take.name.trim();
        if (!takeName) continue;
        main.parts.push(words(takeCount === 0 ? " with " : ", "), words(takeName), words(" set to "), value(take.value, takeName));
        takeCount += 1;
      }
      for (const keep of node.keeps ?? []) {
        const path = displayKeepPath(keep.path);
        const name = keep.name.trim();
        const label = describeKeep(keep);
        details.push({ label, parts: path && name ? [words("Keep "), value(path), words(" as "), value(`{{${name}}}`, name)] : [words(label)] });
      }
      for (const check of node.assertions ?? []) {
        const subject = check.source === "json"
          ? (check.property.trim() || "a JSON path")
          : check.source === "header"
            ? (check.property.trim() || "a header")
            : SOURCE_LABELS[check.source];
        const parts = [words("Check "), chip("assertion", subject, check.id), words(` ${OP_LABELS[check.op]}`)];
        if (opNeedsValue(check.op)) parts.push(words(" "), value(check.expected));
        details.push({ enabled: check.enabled, parts });
      }
      break;
    }
    case "run-case": {
      const suite = items.suites.find((s) => s.id === node.suiteId);
      const tc = suite?.cases.find((c) => c.id === node.caseId);
      const caseText = node.label?.trim() || (
        tc
          ? `${suite!.name.trim() || "Untitled suite"} › ${tc.name.trim() || "Untitled case"}`
          : node.suiteId || node.caseId
            ? "Deleted case"
            : "Pick a case"
      );
      main = line(words("Run case "), chip("caseId", caseText, node.caseId));
      break;
    }
    case "run-suite": {
      const suite = items.suites.find((s) => s.id === node.suiteId);
      const suiteText = node.label?.trim() || (
        suite
          ? (suite.name.trim() || "Untitled suite")
          : node.suiteId
            ? "Deleted suite"
            : "Pick a suite"
      );
      main = line(words("Run suite "), chip("suiteId", suiteText, node.suiteId));
      break;
    }
    case "if": {
      const { condition } = node;
      const subject = condition.source === "last-result" ? "the last Run step" :
        condition.source === "variable" ? (condition.property.trim() || "a variable") :
          condition.source === "json" ? (condition.property.trim() || "a JSON path") :
            condition.source === "header" ? (condition.property.trim() || "a header") :
              SOURCE_LABELS[condition.source];
      if (condition.source === "last-result" && condition.op === "eq") {
        main = line(words("If "), chip("condition", subject), words(" "), value(condition.expected));
      } else {
        main = line(words("If "), chip("condition", subject), words(` ${OP_LABELS[condition.op]}`));
        if (opNeedsValue(condition.op)) main.parts.push(words(" "), value(condition.expected));
      }
      break;
    }
    case "wait":
      main = line(words("Wait "), chip("ms", formatMs(node.ms)));
      break;
    case "set-var":
      main = line(words("Set "), chip("name", node.name.trim() || "variable"), words(" to "), value(node.value));
      break;
    case "loop":
      main = line(words("Repeat for each row of "), chip("data", node.data ? (node.data.name.trim() || "Untitled CSV") : "a CSV"));
      break;
    case "parallel":
      main = line(words("Run these branches in parallel"));
      break;
    case "join":
      main = line(words("Wait for all branches to finish"));
      break;
    case "end-row":
      main = line(words("End this row as "), chip("result", node.result));
      if (node.reason) main.parts.push(words(" because "), value(node.reason));
      break;
    case "note":
      main = line(words(node.text));
      break;
  }
  if ("retry" in node && node.retry.times > 0) {
    details.push(line(
      ...(node.retry.delayMs
        ? [words("If it fails, wait "), chip("retry.delayMs", formatMs(node.retry.delayMs)), words(" and try again, up to ")]
        : [words("If it fails, try again, up to ")]),
      chip("retry.times", node.retry.times === 1 ? "1 time" : `${node.retry.times} times`),
    ));
  }
  return { main, details };
}

export function describeStepSide(output: FlowOutput, number: number): SentenceLine {
  switch (output) {
    case "passed":
    case "failed": return line(words(`If step ${number} `), chip("output", output));
    case "true": return line(words("Then"));
    case "false": return line(words("Otherwise"));
    case "row": return line(words("For each row"));
    case "branches": return line(words("Branch"));
    default: return line(words("Then"));
  }
}

export function describeStepEnd(end: StepEnd, { inLoop, output }: { inLoop: boolean; output?: FlowOutput }): SentenceLine | null {
  if (end === "continue") return null;
  if (end === "loop-back") return line(words("Finish this row and go to the next row"));
  if (output === "failed" && inLoop) return line(words("End this row here"));
  if (inLoop && output === "false") return line(words("Otherwise skip the row"));
  if (inLoop && output === "true") return line(words("Skip the row"));
  return line(words(inLoop ? "Finish this row" : "End this path"));
}

export function stepTakeSuggestions(flow: Flow, node: RunRequestNode, items: FlowItems, envVars: Vars) {
  return { names: takeNameSuggestions(node, items), values: takeValueSuggestions(flow, node.id, items, envVars) };
}
