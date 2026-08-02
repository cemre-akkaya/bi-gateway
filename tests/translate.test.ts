import { describe, expect, it } from "vitest";
import { ParameterMismatchError, UnsupportedParameterTypeError } from "../src/errors.js";
import { sqlNull, translate } from "../src/translate.js";

describe("translate — the security property", () => {
  it("no rendered value from params ever appears in TranslatedQuery.sql, for any params array", () => {
    const cases: { sql: string; params: readonly (string | number | boolean | Date | null)[] }[] = [
      { sql: "SELECT * FROM accounts WHERE region = $1", params: ["'; DROP TABLE accounts; --"] },
      { sql: "SELECT * FROM t WHERE a = $1 AND b = $2", params: [12345, "secret-token-xyz"] },
      { sql: "SELECT * FROM t WHERE d = $1", params: [new Date("2031-01-01T00:00:00Z")] },
      { sql: "SELECT * FROM t WHERE a = $1", params: [true] },
    ];
    for (const { sql, params } of cases) {
      const result = translate(sql, params);
      for (const param of params) {
        if (param === null) continue;
        const rendered = param instanceof Date ? param.toISOString() : String(param);
        expect(result.sql.includes(rendered)).toBe(false);
      }
    }
  });
});

describe("translate — placeholder scanning", () => {
  it("replaces every occurrence of a repeated placeholder", () => {
    const result = translate("SELECT * FROM t WHERE a = $1 OR b = $1", ["x"]);
    expect(result.sql).toBe("SELECT * FROM t WHERE a = {{p1}} OR b = {{p1}}");
    expect(result.bindings).toHaveLength(1);
  });

  it("$1 never partially matches inside $12 — the full multi-digit run is one index", () => {
    const cols = Array.from({ length: 12 }, (_, i) => `c${i + 1} = $${i + 1}`).join(" AND ");
    const params = Array.from({ length: 12 }, (_, i) => `v${i + 1}`);
    const result = translate(`SELECT * FROM t WHERE ${cols}`, params);
    expect(result.sql).toContain("c1 = {{p1}}");
    expect(result.sql).toContain("c12 = {{p12}}");
    expect(result.sql).not.toContain("{{p1}}2"); // never split into p1 + literal "2"
  });

  it("placeholders inside single-quoted string literals are untouched", () => {
    const result = translate("SELECT '$1 is not a param' AS label, name FROM t WHERE a = $1", ["x"]);
    expect(result.sql).toBe("SELECT '$1 is not a param' AS label, name FROM t WHERE a = {{p1}}");
  });

  it("placeholders inside line comments are untouched", () => {
    const result = translate("SELECT a FROM t -- ignore $1 here\nWHERE a = $1", ["x"]);
    expect(result.sql).toContain("-- ignore $1 here");
    expect(result.sql).toContain("WHERE a = {{p1}}");
  });

  it("placeholders inside block comments are untouched", () => {
    const result = translate("SELECT a FROM t /* ignore $1 here */ WHERE a = $1", ["x"]);
    expect(result.sql).toContain("/* ignore $1 here */");
    expect(result.sql).toContain("WHERE a = {{p1}}");
  });

  it("escaped quotes inside a string literal do not end the literal early", () => {
    const result = translate("SELECT 'it''s $1 not a param' FROM t WHERE a = $1", ["x"]);
    expect(result.sql).toContain("'it''s $1 not a param'");
    expect(result.sql).toContain("WHERE a = {{p1}}");
  });
});

describe("translate — validation", () => {
  it("throws on a gap in placeholder indices ($1, $3 with no $2)", () => {
    expect(() => translate("SELECT * FROM t WHERE a = $1 AND c = $3", ["x", "y", "z"])).toThrow(
      ParameterMismatchError,
    );
  });

  it("throws when extra params are supplied beyond what is referenced", () => {
    expect(() => translate("SELECT * FROM t WHERE a = $1", ["x", "extra"])).toThrow(
      ParameterMismatchError,
    );
  });

  it("throws when fewer params are supplied than referenced", () => {
    expect(() => translate("SELECT * FROM t WHERE a = $1 AND b = $2", ["x"])).toThrow(
      ParameterMismatchError,
    );
  });

  it("supported types: number, string, boolean, Date, bigint", () => {
    const result = translate("SELECT * FROM t WHERE a=$1 AND b=$2 AND c=$3 AND d=$4 AND e=$5", [
      42,
      "hi",
      true,
      new Date("2031-06-01T00:00:00.000Z"),
      10n,
    ]);
    expect(result.tags.p1?.type).toBe("number");
    expect(result.tags.p2?.type).toBe("text");
    expect(result.tags.p3?.type).toBe("boolean");
    expect(result.tags.p4?.type).toBe("date");
    expect(result.bindings.find((b) => b.tagName === "p4")?.value).toBe(
      "2031-06-01T00:00:00.000Z",
    );
    expect(result.tags.p5?.type).toBe("number");
    expect(result.bindings.find((b) => b.tagName === "p5")?.value).toBe("10");
  });

  it("unsupported type (object) throws rather than stringifying", () => {
    expect(() =>
      translate("SELECT * FROM t WHERE a = $1", [{ nope: true } as unknown as string]),
    ).toThrow(UnsupportedParameterTypeError);
  });

  it("unsupported type (array) throws", () => {
    expect(() =>
      translate("SELECT * FROM t WHERE a = $1", [[1, 2] as unknown as string]),
    ).toThrow(UnsupportedParameterTypeError);
  });

  it("unsupported type (function) throws", () => {
    expect(() =>
      translate("SELECT * FROM t WHERE a = $1", [(() => {}) as unknown as string]),
    ).toThrow(UnsupportedParameterTypeError);
  });
});

describe("translate — null handling", () => {
  it("inline-null mode replaces the placeholder with the literal NULL and drops the binding", () => {
    const result = translate("SELECT * FROM t WHERE a = $1", [null], {
      nullHandling: "inline-null",
    });
    expect(result.sql).toBe("SELECT * FROM t WHERE a = NULL");
    expect(result.bindings).toHaveLength(0);
    expect(result.inlinedNullIndexes).toEqual([1]);
  });

  it("throw mode raises on a null parameter", () => {
    expect(() =>
      translate("SELECT * FROM t WHERE a = $1", [null], { nullHandling: "throw" }),
    ).toThrow(UnsupportedParameterTypeError);
  });

  it("default nullHandling is inline-null for the standalone function", () => {
    const result = translate("SELECT * FROM t WHERE a = $1", [null]);
    expect(result.sql).toBe("SELECT * FROM t WHERE a = NULL");
  });

  it("sqlNull() is a readability sentinel equal to null", () => {
    expect(sqlNull()).toBeNull();
    const result = translate("SELECT * FROM t WHERE a = $1", [sqlNull()]);
    expect(result.sql).toBe("SELECT * FROM t WHERE a = NULL");
  });

  it("a mix of null and non-null params handles each independently", () => {
    const result = translate("SELECT * FROM t WHERE a = $1 AND b = $2", [null, "x"]);
    expect(result.sql).toBe("SELECT * FROM t WHERE a = NULL AND b = {{p2}}");
    expect(result.bindings).toHaveLength(1);
    expect(result.inlinedNullIndexes).toEqual([1]);
  });
});
