/**
 * translate(): positional -> named-template-tag translation.
 *
 * The obvious shim is to interpolate: replace $1 with the quoted value and
 * post the resulting string. That is SQL injection with extra steps. The
 * contract here is that parameter VALUES never enter the SQL string — they
 * travel in the parameter array, bound by the BI tool's own query engine,
 * and the SQL text only ever gains a placeholder token. That property is
 * the security test (see translate.test.ts): for any params array, no
 * rendered value ever appears in TranslatedQuery.sql.
 */

import {
  ParameterMismatchError,
  UnsupportedParameterTypeError,
} from "./errors.js";
import type {
  NullHandling,
  ParamBinding,
  ParamValue,
  TagDeclaration,
  TagType,
  TranslatedQuery,
} from "./types.js";

const DIGIT = /[0-9]/;
const IDENT_CHAR = /[A-Za-z0-9_]/;
const DOLLAR_TAG = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/;

interface PlaceholderSpan {
  start: number;
  end: number; // exclusive
  index: number; // 1-based
}

/** sqlNull(): a readability sentinel — identical to `null`, but makes
 * caller code state its intent ("this parameter is genuinely absent")
 * instead of leaving a bare `null` in a params array. */
export function sqlNull(): null {
  return null;
}

function scanPlaceholders(sql: string): PlaceholderSpan[] {
  const spans: PlaceholderSpan[] = [];
  const n = sql.length;
  let i = 0;

  while (i < n) {
    const ch = sql[i];

    if (ch === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }

    if (ch === "'") {
      i += 1;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === "$" && !DIGIT.test(sql[i + 1] ?? "")) {
      const tagMatch = DOLLAR_TAG.exec(sql.slice(i));
      if (tagMatch) {
        const opener = tagMatch[0];
        const closeIdx = sql.indexOf(opener, i + opener.length);
        i = closeIdx === -1 ? n : closeIdx + opener.length;
        continue;
      }
    }

    if (ch === "$" && DIGIT.test(sql[i + 1] ?? "")) {
      let j = i + 1;
      while (j < n && DIGIT.test(sql[j] as string)) j += 1;
      const trailing = sql[j];
      // $1 must never partially match inside $12, and $1a is not a placeholder
      if (trailing !== undefined && IDENT_CHAR.test(trailing)) {
        i += 1;
        continue;
      }
      spans.push({ start: i, end: j, index: parseInt(sql.slice(i + 1, j), 10) });
      i = j;
      continue;
    }

    i += 1;
  }

  return spans;
}

function inferTag(
  index: number,
  value: Exclude<ParamValue, null>,
): { type: TagType; bound: string | number | boolean } {
  if (typeof value === "number") return { type: "number", bound: value };
  if (typeof value === "boolean") return { type: "boolean", bound: value };
  if (value instanceof Date) return { type: "date", bound: value.toISOString() };
  if (typeof value === "string") return { type: "text", bound: value };
  if (typeof value === "bigint") return { type: "number", bound: value.toString() };
  throw new UnsupportedParameterTypeError(
    `param at position $${index} has unsupported type '${typeof value}'; ` +
      "objects, arrays, functions and symbols are rejected rather than stringified",
  );
}

export function translate(
  sql: string,
  params: readonly ParamValue[] = [],
  options: { nullHandling?: NullHandling } = {},
): TranslatedQuery {
  const nullHandling: NullHandling = options.nullHandling ?? "inline-null";
  const spans = scanPlaceholders(sql);

  const distinctIndexes = [...new Set(spans.map((s) => s.index))].sort((a, b) => a - b);
  const maxIndex = distinctIndexes.length > 0 ? Math.max(...distinctIndexes) : 0;

  for (let n = 1; n <= maxIndex; n += 1) {
    if (!distinctIndexes.includes(n)) {
      throw new ParameterMismatchError(
        `placeholder $${n} is missing from the query (found: ${distinctIndexes
          .map((i) => `$${i}`)
          .join(", ") || "none"}); placeholders must be a contiguous 1..N run`,
      );
    }
  }
  if (params.length !== maxIndex) {
    throw new ParameterMismatchError(
      `query references ${maxIndex} placeholder(s) but ${params.length} param(s) were ` +
        "supplied; every placeholder needs a param and every param must be referenced",
    );
  }

  const tags: Record<string, TagDeclaration> = {};
  const bindings: ParamBinding[] = [];
  const inlinedNullIndexes: number[] = [];
  const replacementByIndex = new Map<number, string>();

  for (let idx = 1; idx <= maxIndex; idx += 1) {
    const value = params[idx - 1] as ParamValue;
    const tagName = `p${idx}`;

    if (value === null) {
      if (nullHandling === "throw") {
        throw new UnsupportedParameterTypeError(
          `param $${idx} is null and nullHandling is 'throw'; use sqlNull() intentionally ` +
            "with nullHandling: 'inline-null', or rewrite as " +
            "'col IS NOT DISTINCT FROM $N' / branch the SQL instead — " +
            "'col = $N' with a null becomes 'col = NULL', which is never true",
        );
      }
      replacementByIndex.set(idx, "NULL");
      inlinedNullIndexes.push(idx);
      continue;
    }

    const { type, bound } = inferTag(idx, value);
    tags[tagName] = { name: tagName, type, displayName: tagName };
    bindings.push({ tagName, type, value: bound });
    replacementByIndex.set(idx, `{{${tagName}}}`);
  }

  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += sql.slice(cursor, span.start);
    out += replacementByIndex.get(span.index) as string;
    cursor = span.end;
  }
  out += sql.slice(cursor);

  return { sql: out, tags, bindings, inlinedNullIndexes };
}
