import { assertion, expect, suite, test, testCase } from "../check";

const smoke = suite("smoke", "Smoke", [
  testCase("ada", "Ada is found", "{{baseUrl}}/people/1", [assertion("a1", "status", "", "eq", "200"), assertion("a2", "json", "$.name", "eq", "Ada")]),
  testCase("alan", "Alan is found", "{{baseUrl}}/people/2", [assertion("a3", "json", "$.name", "eq", "Alan")]),
]);
const seed = { section: "testing", suites: [smoke], more: { "test-open-suite": "smoke" } } as const;

test("runs a suite and tells a passed case from a failed one", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: { name: "Ada" } });
  api.on("GET /local/people/2", { json: { name: "Someone else" } });
  await app.open({ ...seed, suites: [smoke] });
  await app.root.getByRole("button", { name: "Run suite" }).click();
  // The panel of the finished run. A hidden option in the run picker also says "1 failed".
  const last = app.root.getByRole("complementary", { name: "Last run" });
  await expect(last.getByText("of 2 case runs passed")).toBeVisible();
  await expect(last.locator(".big-num")).toHaveText("1");
  await expect(last.getByRole("button", { name: /Alan is found/ })).toBeVisible();
  await expect(app.root.getByRole("button", { name: /Open report/ }).first()).toBeVisible();
  expect(api.calls).toEqual(["GET /local/people/1", "GET /local/people/2"]);
  await app.shot("finished");
});

test("asks before running a suite on production", async ({ app, api }) => {
  await app.open({ ...seed, suites: [smoke], environment: "production" });
  await app.root.locator("button.send.guarded").click();
  const question = app.page.getByRole("dialog").or(app.page.getByRole("alertdialog"));
  await expect(question).toContainText("Production");
  await app.shot("question");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  expect(api.calls).toEqual([]);
});
