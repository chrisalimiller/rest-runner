import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { csvIdentity } from "./csvIdentity";

const id = (text: string) => csvIdentity(parseCsv(text));
const BASE = "id,name\n1,Ada\n2,Grace\n3,Linus\n";

describe("csvIdentity", () => {
  it("is versioned", () => expect(id(BASE)).toMatch(/^v1:/));
  it("ignores quoting, line endings, separators and a byte-order mark", () => {
    expect(id('"id","name"\r\n"1","Ada"\r\n"2","Grace"\r\n"3","Linus"')).toBe(id(BASE));
    expect(id("\ufeffid;name\n1;Ada\n\n2;Grace\n3;Linus\n")).toBe(id(BASE));
  });
  it("changes with a value, a header or the row order", () => {
    const others = [
      "id,name\n1,Ada\n2,Grace\n3,linus\n",
      "id,name\n1,Ada\n2,Grace \n3,Linus\n",
      "id,title\n1,Ada\n2,Grace\n3,Linus\n",
      "name,id\nAda,1\nGrace,2\nLinus,3\n",
      "id,name\n2,Grace\n1,Ada\n3,Linus\n",
      "id,name\n1,Ada\n2,Grace\n",
    ].map(id);
    expect(new Set([id(BASE), ...others]).size).toBe(others.length + 1);
  });
  it("does not confuse where one value ends and the next starts", () => {
    expect(id('a,b\n"x,",y\n')).not.toBe(id('a,b\nx,",y"\n'));
  });
  it("reads a column named __proto__ as data", () => {
    expect(id("__proto__\n1\n")).not.toBe(id("__proto__\n2\n"));
  });
});
