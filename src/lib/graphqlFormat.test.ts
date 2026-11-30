import { describe, expect, it } from "vitest";
import { findGraphqlProblem, formatGraphql, graphqlOperations } from "./graphqlFormat";

describe("formatGraphql", () => {
  it("puts one field per line and indents selection sets", () => {
    expect(formatGraphql("query Q($id: ID!) { user(id: $id) { id, name friends(first: 5) { edges { node { id } } } } }")).toBe(
      [
        "query Q($id: ID!) {",
        "  user(id: $id) {",
        "    id",
        "    name",
        "    friends(first: 5) {",
        "      edges {",
        "        node {",
        "          id",
        "        }",
        "      }",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("handles an anonymous query, aliases, fragments and directives", () => {
    expect(formatGraphql("{ a: user @include(if: $x) { ...F ... on Admin { level } } }\nfragment F on User { id }")).toBe(
      [
        "{",
        "  a: user @include(if: $x) {",
        "    ...F",
        "    ... on Admin {",
        "      level",
        "    }",
        "  }",
        "}",
        "",
        "fragment F on User {",
        "  id",
        "}",
      ].join("\n"),
    );
  });

  it("keeps comments, strings, placeholders and object values", () => {
    const out = formatGraphql('# top\nquery { # trailing\n  search(q: "a {b}", filter: {tag: {{tag}}, n: [1,2]}) {id}\n}');
    expect(out).toBe(['# top', 'query { # trailing', '  search(q: "a {b}", filter: { tag: {{tag}}, n: [1, 2] }) {', "    id", "  }", "}"].join("\n"));
  });

  it("is stable when run twice", () => {
    const once = formatGraphql("query { a(x: {y: 1}) { b c } }")!;
    expect(formatGraphql(once)).toBe(once);
  });

  it("keeps a placeholder as a field and empty braces", () => {
    expect(formatGraphql("{ {{field}} other }")).toBe("{\n  {{field}}\n  other\n}");
  });

  it("refuses broken text", () => {
    expect(formatGraphql("{ a(")).toBeNull();
    expect(formatGraphql('{ a(x: "oops) }')).toBeNull();
    expect(formatGraphql("   ")).toBeNull();
  });
});

describe("findGraphqlProblem", () => {
  it("finds unmatched and unclosed brackets", () => {
    expect(findGraphqlProblem("{ a }")).toBeNull();
    expect(findGraphqlProblem("{ a ")?.message).toMatch(/never closed/);
    expect(findGraphqlProblem("{ a ) }")?.message).toMatch(/does not match/);
    expect(findGraphqlProblem("a }")?.message).toMatch(/no matching/);
  });
  it("ignores brackets in strings, block strings and comments", () => {
    expect(findGraphqlProblem('{ a(x: "}") } # {\n')).toBeNull();
    expect(findGraphqlProblem('{ a(x: """ { """) }')).toBeNull();
  });
});

describe("graphqlOperations", () => {
  it("lists named, anonymous and ignores fragments", () => {
    expect(graphqlOperations("query A { x } mutation B($i: Int) { y } fragment F on T { z }")).toEqual(["A", "B"]);
    expect(graphqlOperations("{ x }")).toEqual([""]);
    expect(graphqlOperations("query A { x }\n{ y }")).toEqual(["A", ""]);
    expect(graphqlOperations("")).toEqual([]);
  });
});
