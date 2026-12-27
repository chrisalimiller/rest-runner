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

/** Opens the rows of the request on screen, and chooses a CSV for them. */
export async function addRows(app: App, file: CsvFile): Promise<void> {
  await app.command("Add rows or a CSV");
  await app.page.locator(".rs-file").setInputFiles(file);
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
