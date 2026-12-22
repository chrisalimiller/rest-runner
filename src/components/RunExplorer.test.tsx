import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UrlCell } from "./RunExplorer";

const url = "http://127.0.0.1:4599/row?name=Ada";

describe("run explorer URL cell", () => {
  it("shows the path and query, with the full URL on hover and for screen readers", () => {
    const html = renderToStaticMarkup(<UrlCell label={{ url, path: "/row?name=Ada", values: null }} />);
    expect(html).toContain(`title="${url}"`);
    expect(html).toContain('<span aria-hidden="true">/row?name=Ada</span>');
    expect(html).toContain(`<span class="visually-hidden">${url}</span>`);
  });

  it("shows the row's values and names them on hover", () => {
    const html = renderToStaticMarkup(<UrlCell label={{ url, path: "/row?name=Ada", values: [["name", "Ada"], ["id", "7"]] }} />);
    expect(html).toContain(`title="${url}\nname=Ada\nid=7"`);
    expect(html).toContain("<span>Ada · 7</span>");
    expect(html).toContain(`<span class="visually-hidden">${url}</span>`);
  });
});
