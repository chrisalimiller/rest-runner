import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, request, saved, test } from "../check";

// UI review findings R13-U06, R14-U05 and R27-U12, in the window size and theme the review used.
const review = { width: 1280, height: 850 };
const light = { theme: "light" } as const;

interface Failure {
  kind: string;
  message: string;
}

/** Runs the app as the desktop build. A stand-in for Rust fails each send with the failure given for its URL. */
async function desktop(page: Page, failures: Record<string, Failure>) {
  await page.addInitScript((failures) => {
    let callbacks = 0;
    Object.assign(window, {
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++callbacks,
        unregisterCallback() {},
        async invoke(command: string, args: { request: { url: string } }) {
          if (command === "secrets_list_envs") return [];
          if (command !== "http_send") return null;
          const failure = failures[args.request.url];
          // Rust used to answer with the message alone. The app that expects a kind also passes `started`.
          throw "started" in args ? failure : failure.message;
        },
      },
    });
  }, failures);
}

/** Pictures one part of the window, so its text can still be read beside the other version's. */
async function crop(page: Page, file: string, part: Locator, height: number) {
  const box = (await part.boundingBox())!;
  await page.screenshot({ path: file, animations: "disabled", clip: { ...box, height: Math.min(height, page.viewportSize()!.height - box.y) } });
}

const failing = (url: string) => ({ ...light, collections: [{ id: "c", name: "People", items: [saved(request("get", url, { name: "Get people" }))] }] });

// The messages are what src-tauri/src/http.rs returned on Windows for these URLs.
const refused = { url: "http://127.0.0.1:1/people", kind: "refused", message: "error sending request for url (http://127.0.0.1:1/people): client error (Connect): tcp connect error: No connection could be made because the target machine actively refused it. (os error 10061)" };

test("R13-U06 a refused connection leads with a plain sentence", async ({ app, shots }) => {
  await app.page.setViewportSize(review);
  await desktop(app.page, { [refused.url]: refused });
  await app.open(failing(refused.url));
  await app.page.getByText("Get people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const box = app.root.locator(".error-box");
  await expect(box).toBeVisible();
  await crop(app.page, path.join(shots, "R13-U06.png"), app.root.locator(".response-col"), 330);

  await expect(box.locator(".error-title")).toHaveText("127.0.0.1:1 refused the connection.");
  await expect(box.getByText("os error 10061")).toBeHidden();
  await box.getByText("Details", { exact: true }).click();
  await expect(box.getByText(refused.message)).toBeVisible();
});

for (const { title, ...failure } of [
  { title: "The host name for no-such-host.invalid:80 could not be found.", url: "http://no-such-host.invalid/people", kind: "dns", message: "error sending request for url (http://no-such-host.invalid/people): client error (Connect): dns error: host name lookup failed: No such host is known. (os error 11001)" },
  { title: "The certificate from localhost:8443 is untrusted, so add the CA file under Certificates if it comes from a private CA.", url: "https://localhost:8443/people", kind: "tls", message: "error sending request for url (https://localhost:8443/people): client error (Connect): invalid peer certificate: UnknownIssuer" },
  { title: "The connection to 192.0.2.1:81 timed out.", url: "http://192.0.2.1:81/", kind: "connection-timeout", message: "error sending request for url (http://192.0.2.1:81/): client error (Connect): tcp connect error: A connection attempt failed because the connected party did not properly respond after a period of time, or established connection failed because connected host has failed to respond. (os error 10060)" },
  { title: "127.0.0.1:81 answered, but the response could not be read.", url: "http://127.0.0.1:81/", kind: "unreadable-response", message: "error decoding response body: Invalid gzip header" },
  { title: "The request timed out after 5 minutes.", url: "http://127.0.0.1:82/", kind: "timeout", message: "The native request deadline elapsed" },
])
  test(`a ${failure.kind} failure leads with a plain sentence`, async ({ app }) => {
    await desktop(app.page, { [failure.url]: failure });
    await app.open(failing(failure.url));
    await app.page.getByText("Get people", { exact: true }).click();
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect(app.root.locator(".error-title")).toHaveText(title);
    await expect(app.root.getByText(failure.message)).toBeHidden();
  });

test("R14-U05 a send with an unfilled placeholder says so beside its status", async ({ app, api, shots }) => {
  api.on("GET /local/people/%7B%7BpersonId%7D%7D", { json: { path: "/people/{{personId}}" } });
  api.on("GET /local/people", { json: [] });
  await app.page.setViewportSize(review);
  await app.open({ ...light, collections: [{ id: "c", name: "People", items: [saved(request("get", "{{baseUrl}}/people/{{personId}}", { name: "Get person" })), saved(request("list", "{{baseUrl}}/people", { name: "List people" }))] }] });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.root.getByRole("button", { name: /Send/ }).first().click();
  await expect(app.root.getByText(/200\s*OK/).first()).toBeVisible();
  await crop(app.page, path.join(shots, "R14-U05.png"), app.root.locator(".inspector"), 260);

  const tag = app.root.getByRole("img", { name: "Sent with 1 unfilled placeholder. {{personId}}" });
  await expect(tag).toBeVisible();
  expect(await tag.evaluate((e) => e.scrollWidth - e.clientWidth), "the tag is not cut short").toBeLessThanOrEqual(0);

  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => api.calls.length).toBe(2);
  await expect(app.root.getByText(/200\s*OK/).first()).toBeVisible();
  await expect(app.root.getByText(/unfilled placeholder/)).toHaveCount(0);
});

for (const size of [review, { width: 900, height: 600 }])
  test(`R27-U12 the row range stays on one line and Run in view at ${size.width}x${size.height}`, async ({ app, shots }) => {
    const rows = Array.from({ length: 10 }, (_, i) => `${i + 1},customer ${i + 1}`);
    await app.open({ ...light, collections: [{ id: "c", name: "People", items: [saved(request("get", "{{baseUrl}}/people/{{id}}", { name: "Get person", preScript: 'rr.log("next")' }))] }] });
    await app.page.getByText("Get person", { exact: true }).click();
    // The sidebar with the requests folds away in the small window.
    await app.page.setViewportSize(size);
    await app.command("Run with CSV");
    await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(["id,label", ...rows].join("\n")) });
    const run = app.root.getByRole("button", { name: "Run 10 requests" });
    await expect(run).toBeAttached();
    if (size === review) await crop(app.page, path.join(shots, "R27-U12.png"), app.root.locator(".response-col"), size.height);

    const middle = async (label: string) => {
      const box = (await app.root.getByLabel(label, { exact: true }).boundingBox())!;
      return box.y + box.height / 2;
    };
    expect(Math.abs((await middle("From row")) - (await middle("First row"))), "the first number is beside the slider").toBeLessThan(3);
    expect(Math.abs((await middle("To row")) - (await middle("First row"))), "the last number is beside the slider").toBeLessThan(3);
    await expect(run).toBeInViewport({ ratio: 1 });
  });
