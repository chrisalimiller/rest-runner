import fs from "node:fs";
import type { Tool } from "../../src/lib/tools/types";
import { API, expect, request, saved, test } from "../check";

// A saved image is rebuilt from the parts that draw it. It must still show, without what rode along.
const HIDDEN = "made-up-image-comment-5521";
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const l32 = (n: number) => u32(n).reverse();
const note = Buffer.from(HIDDEN);

// A quarter turn, as a phone notes it: little-endian EXIF with the orientation tag and nothing else.
const TURNED = Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from("Exif\0\0II*\0"), ...l32(8), 1, 0, 0x12, 1, 3, 0, ...l32(1), 6, 0, 0, 0, ...l32(0)]);

/** The picture with a comment put where each format allows one. */
const WITH_COMMENT: Record<string, (file: Buffer) => Buffer> = {
  png: (f) => Buffer.concat([f.subarray(0, 33), Buffer.from([...u32(note.length), ...Buffer.from("tEXt"), ...note, 0, 0, 0, 0]), f.subarray(33)]),
  jpeg: (f) => Buffer.concat([f.subarray(0, 2), TURNED, Buffer.from([0xff, 0xfe, 0, note.length + 2]), note, f.subarray(2)]),
  gif: (f) => Buffer.concat([f.subarray(0, 19), Buffer.from([0x21, 0xfe, note.length]), note, Buffer.from([0]), f.subarray(19)]),
  webp: (f) => {
    const chunk = Buffer.concat([Buffer.from("EXIF"), Buffer.from(l32(note.length)), note, Buffer.alloc(note.length & 1)]);
    return Buffer.concat([Buffer.from("RIFF"), Buffer.from(l32(f.length - 8 + chunk.length)), f.subarray(8), chunk]);
  },
};

for (const [kind, withComment] of Object.entries(WITH_COMMENT)) {
  test(`a saved ${kind.toUpperCase()} still shows after it is rebuilt`, async ({ app }, info) => {
    const tool: Tool = {
      id: "pic", name: "Picture", description: "", inputs: [],
      calls: [{ id: "c1", name: "Picture", requestId: "picture", mappings: {}, write: false }],
      blocks: [{ id: "b1", type: "image", title: "Picture", fields: [], row: 0, callId: "c1" }],
      settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
    };
    await app.page.goto("about:blank");
    // A GIF of one white pixel; the browser makes the others.
    const original = kind === "gif"
      ? Buffer.from("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=", "base64")
      : Buffer.from((await app.page.evaluate((type) => {
          const canvas = document.createElement("canvas");
          canvas.width = 12;
          canvas.height = 8;
          canvas.getContext("2d")!.fillRect(0, 0, 6, 8);
          return canvas.toDataURL(type);
        }, `image/${kind}`)).split(",")[1], "base64");
    await app.page.route(`${API}/local/picture`, (route) =>
      route.fulfill({ status: 200, contentType: `image/${kind}`, headers: { "access-control-allow-origin": "*" }, body: withComment(original) }));
    await app.open({ section: "tools", tools: [tool], collections: [{ id: "c", name: "C", items: [saved(request("picture", `${API}/local/picture`))] }], more: { "tool-open": "pic" } });
    await app.root.getByRole("button", { name: /^Look up/ }).first().click();
    await expect(app.root.locator("img.tool-image")).toBeVisible();

    await app.goTo("Runs");
    await app.root.locator(".runs-row").first().click();
    await app.root.locator(".runs-panel").getByRole("button", { name: /^Export/ }).click();
    const downloading = app.page.waitForEvent("download");
    await app.root.getByRole("menuitem", { name: /HTML/ }).click();
    const path = info.outputPath("saved.html");
    await (await downloading).saveAs(path);
    const html = fs.readFileSync(path, "utf8");
    const data = /src="(data:image\/[a-z]+;base64,[^"]+)"/.exec(html)?.[1];
    expect(data).toBeTruthy();
    const bytes = Buffer.from(data!.split(",")[1], "base64");
    expect(bytes.toString("latin1")).not.toContain(HIDDEN);
    const width = await app.page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return image.naturalWidth;
    }, data!);
    // The JPEG is 12 wide and 8 high as coded, and stands on its side.
    expect(width).toBe(kind === "gif" ? 1 : kind === "jpeg" ? 8 : 12);
  });
}
