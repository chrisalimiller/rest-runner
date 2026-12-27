import { useActiveEnvironmentId } from "../../lib/activeEnvironment";
import type { Environment } from "../../lib/environments";
import { suiteViews } from "../../lib/testing/suiteView";
import { deferDeleteTestRun } from "../../lib/testing/testRunStore";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { SuitePane } from "../testing/SuitePane";
import { TestRunExplorer } from "../testing/TestRunExplorer";
import { useItemState } from "../useItemState";

interface Props extends React.ComponentProps<typeof SuitePane> {
  environments: Environment[];
  onOpenFlowRun: (id: string) => void;
}

const nothing = () => {};

/** The tab of a suite: its editor, or the report of one of its runs. */
export function SuiteTab({ onOpenFlowRun, ...pane }: Props) {
  const { suiteId, environments } = pane;
  const { report } = useItemState(suiteViews, suiteId);
  const environmentId = useActiveEnvironmentId();
  const runDelete = useDeferredDelete(nothing, deferDeleteTestRun);
  const back = () => suiteViews.set(suiteId, { report: null });
  return (
    <div className="testing-mode">
      <div className={`runbook ${report ? "no-last-run" : ""}`}>
        {report ? (
          <main className="workspace full-view">
            <TestRunExplorer
              key={report.id}
              runId={report.id}
              currentEnvironment={environments.find((e) => e.id === environmentId) ?? null}
              initialCaseId={report.caseId}
              initialIndex={report.index}
              initialCheck={report.check}
              onBack={back}
              onOpenFlowRun={onOpenFlowRun}
              onDelete={(id) => {
                runDelete.request(id, "Deleted the test run");
                back();
              }}
            />
          </main>
        ) : (
          <SuitePane {...pane} />
        )}
      </div>
    </div>
  );
}
