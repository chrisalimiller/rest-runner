import type { Tool } from "../../src/lib/tools/types";
import { API, environments, expect, request, saved, test } from "../check";

test("Look up again sends no calls when an input was not kept and the environment has a different value", async ({ app, api }) => {
  const tool: Tool = {
    id: "account-lookup",
    name: "Account lookup",
    description: "",
    inputs: [{ kind: "text", name: "account", label: "Account" }],
    calls: [{ id: "profile", name: "Profile", requestId: "profile", mappings: { account: { input: "account" } }, write: false }],
    blocks: [{ id: "name", type: "fields", title: "Profile", callId: "profile", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
  api.on("GET /local/accounts/private-account-123", { json: { name: "Ada" } });
  api.on("GET /local/accounts/default-account", { json: { name: "Grace" } });
  await app.open({
    collections: [{ id: "accounts", name: "Accounts", items: [saved(request("profile", "{{baseUrl}}/accounts/{{account}}", { name: "Profile" }))] }],
    environments: [{
      ...environments[0],
      vars: [
        { id: "base", key: "baseUrl", value: `${API}/local`, enabled: true },
        { id: "default", key: "account", value: "default-account", enabled: true },
        { id: "secret", key: "privateAccount", value: "private-account-123", enabled: true, secret: true },
      ],
    }],
    tools: [tool],
    more: { "tool-open": tool.id, "tools-mode": "use" },
  });
  await app.section("Tools");
  await app.root.getByRole("textbox", { name: "Account", exact: true }).fill("private-account-123");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByText("Ada", { exact: true })).toBeVisible();
  expect(api.calls).toEqual(["GET /local/accounts/private-account-123"]);

  await app.goTo("Runs");
  await app.root.locator(".runs-row").filter({ hasText: "Account lookup" }).click();
  const button = app.root.locator(".runs-panel").getByRole("button", { name: "Look up again" });
  await button.click({ force: true });
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  expect(api.calls).toEqual(["GET /local/accounts/private-account-123"]);
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(app.root.locator(".runs-panel")).toContainText(
    "The value of account in this lookup was not kept (it was a secret). Type it again in the tool and look up there.",
  );
  await app.shot("lookup-input-not-kept");
});
