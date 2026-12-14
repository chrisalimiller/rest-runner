import { describe, expect, it } from "vitest";
import { csvData, parseXml, type DataRead } from "./bodyData";

const value = (r: DataRead) => {
  if (!r.ok) throw new Error(r.message);
  return r.value;
};
const message = (r: DataRead) => (r.ok ? "" : r.message);

describe("CSV as data", () => {
  it("is a list of records keyed by the header row, cells kept as text", () => {
    expect(value(csvData("id,name,zip\r\n1,Ada,02134\r\n2,Grace,10001\r\n"))).toEqual([
      { id: "1", name: "Ada", zip: "02134" },
      { id: "2", name: "Grace", zip: "10001" },
    ]);
  });

  it("reads quoted cells: delimiters, line breaks and doubled quotes inside", () => {
    const text = 'name,note\n"Lovelace, Ada","said ""hi""\nthen left"\nGrace,""\n';
    expect(value(csvData(text))).toEqual([
      { name: "Lovelace, Ada", note: 'said "hi"\nthen left' },
      { name: "Grace", note: "" },
    ]);
  });

  it("finds the delimiter from the header line", () => {
    expect(value(csvData("a;b\n1;2,5"))).toEqual([{ a: "1", b: "2,5" }]);
    expect(value(csvData("a|b\n1|2"))).toEqual([{ a: "1", b: "2" }]);
    expect(value(csvData("a\tb\n1\t2"))).toEqual([{ a: "1", b: "2" }]);
    // A delimiter inside a quoted header does not count.
    expect(value(csvData('"a;b",c\n1,2'))).toEqual([{ "a;b": "1", c: "2" }]);
    expect(value(csvData("total\n42"))).toEqual([{ total: "42" }]);
  });

  it("uses tab for TSV whatever the header holds", () => {
    expect(value(csvData("a,b\tc\n1,2\t3", "text/tab-separated-values"))).toEqual([{ "a,b": "1,2", c: "3" }]);
  });

  it("gives rows as lists of cells when the Content-Type says there is no header row", () => {
    expect(value(csvData("1,Ada\n2,Grace", "text/csv; header=absent"))).toEqual([["1", "Ada"], ["2", "Grace"]]);
  });

  it("names empty and repeated headers, fills short rows and ignores extra cells", () => {
    expect(value(csvData(" id ,,id\n1,2,3,4\n5"))).toEqual([
      { id: "1", column2: "2", id_2: "3" },
      { id: "5", column2: "", id_2: "" },
    ]);
  });

  it("never gives two columns one name, even when a numbered copy is already a header", () => {
    expect(value(csvData("id,id,id_2,id\n1,2,3,4"))).toEqual([{ id: "1", id_2: "2", id_2_2: "3", id_3: "4" }]);
  });

  it("finds the delimiter after blank lines at the top", () => {
    expect(value(csvData("\n \r\nid;name\n1;Ada"))).toEqual([{ id: "1", name: "Ada" }]);
  });

  it("skips blank lines and a byte order mark, and gives no rows for a header alone", () => {
    expect(value(csvData("﻿a,b\n\n1,2\n\n"))).toEqual([{ a: "1", b: "2" }]);
    expect(value(csvData("a,b\n"))).toEqual([]);
  });

  it("keeps a header named __proto__ as a field", () => {
    const [row] = value(csvData("__proto__,b\nx,y")) as Record<string, unknown>[];
    expect(Object.keys(row)).toEqual(["__proto__", "b"]);
    expect(row.__proto__).toBe("x");
  });

  it("says a quote that never closes, instead of throwing", () => {
    expect(message(csvData('a,b\n"1,2\n3,4'))).toBe("a quoted value is never closed");
  });
});

describe("XML as data", () => {
  it("keys the document by its root element; text-only elements are their text", () => {
    expect(value(parseXml('<?xml version="1.0"?>\n<user><name>Ada</name><age>36</age></user>'))).toEqual({ user: { name: "Ada", age: "36" } });
  });

  it("puts attributes under @name and repeats under a list, in document order", () => {
    const xml = `<orders count="2">
      <order id="7"><total currency="EUR">9.50</total></order>
      <order id="8"><total>3</total></order>
      <note>late</note>
    </orders>`;
    expect(value(parseXml(xml))).toEqual({
      orders: {
        "@count": "2",
        order: [
          { "@id": "7", total: { "@currency": "EUR", "#text": "9.50" } },
          { "@id": "8", total: "3" },
        ],
        note: "late",
      },
    });
  });

  it("keeps one element as a value, not a list of one", () => {
    expect(value(parseXml("<orders><order>1</order></orders>"))).toEqual({ orders: { order: "1" } });
  });

  it("keeps text beside child elements as #text, and empty elements as empty text", () => {
    expect(value(parseXml("<p>Hello <b>you</b> there<br/></p>"))).toEqual({ p: { b: "you", br: "", "#text": "Hello  there" } });
  });

  it("reads CDATA as it is and decodes entities and character references", () => {
    expect(value(parseXml('<a t="x &amp; y &#x41;"><![CDATA[<not> & a tag]]> &lt;&gt;&quot;&apos;&#169;</a>'))).toEqual({ a: { "@t": "x & y A", "#text": "<not> & a tag <>\"'©" } });
    // An entity only a DTD knows stays as written; nothing is expanded or fetched.
    expect(value(parseXml('<!DOCTYPE a [<!ENTITY e SYSTEM "file:///etc/passwd">]><a>&e;</a>'))).toEqual({ a: "&e;" });
  });

  it("drops namespace prefixes and xmlns declarations, so paths do not depend on the prefix a server picked", () => {
    const soap = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
      <soap:Body><m:GetPriceResponse xmlns:m="urn:prices"><m:Price xsi:type="decimal">1.90</m:Price></m:GetPriceResponse></soap:Body>
    </soap:Envelope>`;
    expect(value(parseXml(soap))).toEqual({ Envelope: { Body: { GetPriceResponse: { Price: { "@type": "decimal", "#text": "1.90" } } } } });
    expect(value(parseXml('<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title></feed>'))).toEqual({ feed: { title: "t" } });
  });

  it("skips comments, processing instructions and the doctype", () => {
    expect(value(parseXml("<!-- a --><!DOCTYPE r><r><!-- b --><?pi x?><c>1</c></r><!-- end -->"))).toEqual({ r: { c: "1" } });
  });

  it("skips a DOCTYPE whose quotes or comments hold a > or ]", () => {
    const quoted = `<!DOCTYPE r [<!ENTITY e "a > b ] c"><!ENTITY f 'it>s'>]><r>1</r>`;
    expect(value(parseXml(quoted))).toEqual({ r: "1" });
    expect(value(parseXml(`<!DOCTYPE r [<!-- don't > ] --><!ENTITY e "x">]><r>1</r>`))).toEqual({ r: "1" });
    expect(value(parseXml(`<!DOCTYPE r SYSTEM "a>b.dtd"><r>1</r>`))).toEqual({ r: "1" });
    expect(message(parseXml(`<!DOCTYPE r [<!ENTITY e "never closed>]><r/>`))).toBe("line 1: the DOCTYPE is never closed");
  });

  it("allows 200 levels of elements and refuses the 201st, without recursing", () => {
    const nest = (n: number) => "<a>".repeat(n) + "x" + "</a>".repeat(n);
    expect(parseXml(nest(200)).ok).toBe(true);
    expect(message(parseXml(nest(201)))).toBe("line 1: elements are nested more than 200 deep");
    expect(message(parseXml("<a>".repeat(100_000)))).toBe("line 1: elements are nested more than 200 deep");
  });

  it.each([
    ['<a x="1" x="2"/>', "line 1: attribute x appears twice in <a>"],
    ['<a p:x="1" p:x="2"/>', "line 1: attribute p:x appears twice in <a>"],
    ['<a x="1 < 2"/>', "line 1: the value of x in <a> contains a <"],
    ["<a>&#0;</a>", "line 1: &#0; is not a character XML allows"],
    ["<a>x &#xD800; y</a>", "line 1: &#xD800; is not a character XML allows"],
    ['<a x="&#55357;"/>', "line 1: &#55357; is not a character XML allows"],
    ['<a x="&#x0;"/>', "line 1: &#x0; is not a character XML allows"],
  ])("refuses %j with a message, never a throw", (xml, why) => {
    expect(message(parseXml(xml))).toBe(why);
  });

  it("lets the last of two attributes with one local name win, and reads a character reference beyond the surrogates", () => {
    expect(value(parseXml('<a x="1" y:x="2" z="&#x1F600;"/>'))).toEqual({ a: { "@x": "2", "@z": "😀" } });
  });

  it.each([
    ["<a><b></a>", "line 1: expected </b>, found </a>"],
    ["<a>\n<b>", "line 2: the body ends before </b>"],
    ["<a/><b/>", "line 1: a second root element"],
    ["hello <a/>", "line 1: text before the root element"],
    ["<a/> trailing", "line 1: text after the root element"],
    ["<a x=1/>", "line 1: the value of x in <a> is not in quotes"],
    ["<a x/>", "line 1: attribute x in <a> has no value"],
    ["<a><!-- open</a>", "line 1: a comment is never closed"],
    ["<a>< b</a>", "line 1: a < that does not start a tag"],
    ["", "line 1: no root element"],
  ])("says what is wrong with %j instead of throwing", (xml, why) => {
    expect(message(parseXml(xml))).toBe(why);
  });
});
