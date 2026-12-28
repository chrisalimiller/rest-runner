// What checks do with the rows of a request: the sheet that a CSV, a paste or typing makes of it.
import type { Locator } from "@playwright/test";
import { expect, type App } from "./check";

export interface CsvFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
export const csvFile = (text: string, name = "people.csv"): CsvFile => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

export const grid = (app: App): Locator => app.page.getByRole("grid");
/** A row by its number in the sheet. */
export const row = (app: App, n: number): Locator => grid(app).getByRole("row").filter({ has: app.page.getByRole("rowheader", { name: new RegExp(`^Row ${n}(,|$)`) }) });
/** A cell by the name of its column, such as "Status", "Time", or the last one, "Check". */
export const cell = (app: App, n: number, column: string): Locator => row(app, n).locator(`[data-col="${column}"]`);
/** The place of a column, for `at`. */
export async function columnOf(app: App, name: string): Promise<number> {
  const head = grid(app).getByRole("columnheader").filter({ hasText: name }).first();
  return Number(await head.getAttribute("aria-colindex")) - 2;
}
export const at = async (app: App, n: number, column: string): Promise<Locator> => row(app, n).locator(`[data-col="${await columnOf(app, column)}"]`);
/** What sending the row said. */
export const verdict = (app: App, n: number): Locator => row(app, n).locator(".rs-check");
export const panel = (app: App, n: number): Locator => app.page.getByRole("group", { name: `Row ${n}, sent and answer` });
export const sendRows = (app: App): Locator => app.page.locator(".rs-line .send");
/** Every row was sent and the run is over. */
export const count = (app: App): Locator => app.page.locator(".rs-count");

/** Opens the rows of the request on screen, and chooses a CSV for them. It takes the place of the rows that are there. */
export async function addRows(app: App, file: CsvFile): Promise<void> {
  await app.command("Add rows or a CSV");
  await expect(grid(app)).toBeVisible();
  const had = await grid(app).getByRole("rowheader", { name: /^Row 1(,|$)/ }).count();
  await app.page.locator(".rs-file").setInputFiles(file);
  if (had) await app.page.getByRole("dialog", { name: `Rows from ${file.name}` }).getByRole("button", { name: /^Replace the/ }).click();
  await expect(grid(app).getByRole("rowheader", { name: /^Row 1(,|$)/ })).toBeVisible();
}

/** Drops a file on an element, as from a folder. */
export async function dropFile(target: Locator, file: CsvFile): Promise<void> {
  const data = await target.page().evaluateHandle(({ name, text }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], name, { type: "text/csv" }));
    return transfer;
  }, { name: file.name, text: file.buffer.toString("utf8") });
  await target.dispatchEvent("dragover", { dataTransfer: data });
  await target.dispatchEvent("drop", { dataTransfer: data });
}

/** The rows that are in the page. */
export const rows = (app: App): Locator => grid(app).locator(".rs-body .rs-row");
/** Adds the rows and sends each of them. */
export async function sendCsv(app: App, file: CsvFile): Promise<void> {
  await addRows(app, file);
  await sendRows(app).click();
}
/** Everything was sent, and the results are saved. */
export const ended = (app: App): Promise<void> => expect(count(app)).toHaveText(/ passed$/, { timeout: 20_000 });
/** Opens the answer of a row. Failed rows open by themselves. */
export async function openAnswer(app: App, n: number): Promise<Locator> {
  if (!(await panel(app, n).isVisible())) await row(app, n).locator(".rs-status").click();
  await expect(panel(app, n)).toBeVisible();
  return panel(app, n);
}
/** The columns that were made from a value of an answer, and their cells. */
export const picks = (app: App): Locator => grid(app).locator(".rs-head .rs-pick .rs-name");
export const pickCells = (app: App, n: number): Locator => row(app, n).locator(".rs-pick");
/** The full report of the last run, with its log and its exports. */
export async function openReport(app: App): Promise<void> {
  await app.page.locator(".rs-tools").getByRole("button", { name: "Export", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Run report…" }).click();
  await expect(app.root.getByRole("button", { name: /Back to request/ })).toBeVisible();
}
