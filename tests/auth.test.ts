import { describe, expect, it, vi } from "vitest";
import { createDomainGate } from "../src/auth/index.js";

describe("createDomainGate", () => {
  it("allows an email in an allowed domain", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    expect(gate.check("alice@example-internal.test").allowed).toBe(true);
  });

  it("denies an email outside the allowed domain", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    const result = gate.check("alice@evil.test");
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/not in the allowed list/);
  });

  it("matches case-insensitively", () => {
    const gate = createDomainGate({ allowedDomains: ["Example-Internal.test"] });
    expect(gate.check("Alice@EXAMPLE-INTERNAL.test").allowed).toBe(true);
  });

  it("a domain that merely ends with the allowed string is rejected without a boundary", () => {
    // naive `domain.endsWith(allowed)` would wrongly match
    // "evil-example-internal.test".endsWith("example-internal.test") === true
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    const result = gate.check("attacker@evil-example-internal.test");
    expect(result.allowed).toBe(false);
  });

  it("matches on the domain after the LAST @ only", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    // local part itself contains an @-like substring; only the true domain (after last @) matters
    const result = gate.check("weird.name+tag@example-internal.test");
    expect(result.allowed).toBe(true);
  });

  it("subdomain matching is opt-in, off by default", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    expect(gate.check("alice@eu.example-internal.test").allowed).toBe(false);
  });

  it("subdomain matching allowed when explicitly enabled", () => {
    const gate = createDomainGate({
      allowedDomains: ["example-internal.test"], allowSubdomains: true,
    });
    expect(gate.check("alice@eu.example-internal.test").allowed).toBe(true);
  });

  it("explicit exception email is allowed regardless of domain", () => {
    const gate = createDomainGate({
      allowedDomains: ["example-internal.test"],
      allowedEmails: ["contractor@example-vendor.test"],
    });
    expect(gate.check("contractor@example-vendor.test").allowed).toBe(true);
  });

  it("blocked email denies even within an allowed domain", () => {
    const gate = createDomainGate({
      allowedDomains: ["example-internal.test"],
      blockedEmails: ["fired@example-internal.test"],
    });
    expect(gate.check("fired@example-internal.test").allowed).toBe(false);
  });

  it("unverified email denies when requireVerifiedEmail is true (default)", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    const result = gate.check("alice@example-internal.test", { emailVerified: false });
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/not verified/);
  });

  it("unverified email allowed when requireVerifiedEmail is false", () => {
    const gate = createDomainGate({
      allowedDomains: ["example-internal.test"], requireVerifiedEmail: false,
    });
    expect(gate.check("alice@example-internal.test", { emailVerified: false }).allowed).toBe(true);
  });

  it("deny is the default outcome for any parse failure (no email)", () => {
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"] });
    expect(gate.check(undefined).allowed).toBe(false);
    expect(gate.check(null).allowed).toBe(false);
    expect(gate.check("no-at-sign").allowed).toBe(false);
  });

  it("onDeny fires with the email and reason", () => {
    const onDeny = vi.fn();
    const gate = createDomainGate({ allowedDomains: ["example-internal.test"], onDeny });
    gate.check("alice@evil.test");
    expect(onDeny).toHaveBeenCalledWith("alice@evil.test", expect.stringContaining("not in the allowed list"));
  });
});
