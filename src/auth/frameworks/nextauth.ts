/**
 * Thin adapter for NextAuth's `signIn` callback shape. Not a NextAuth
 * dependency — this file just maps its callback arguments onto
 * DomainGate.check() so the gate stays a pure, provider-agnostic
 * predicate. Copy this file if your auth framework's shape differs;
 * it is intentionally small.
 */

import type { DomainGate } from "../index.js";

export interface NextAuthProfile {
  email?: string | null;
  email_verified?: boolean;
}

export function nextAuthSignInCallback(gate: DomainGate) {
  return ({ profile }: { profile?: NextAuthProfile | null }): boolean => {
    const result = gate.check(profile?.email, { emailVerified: profile?.email_verified });
    return result.allowed;
  };
}
