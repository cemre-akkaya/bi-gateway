/**
 * bi-gateway/auth: a provider-agnostic sign-in predicate. Internal tools
 * built on this pattern all need the same door: anyone with a company
 * email, nobody else.
 */

export interface DomainGateConfig {
  allowedDomains: string[];
  allowedEmails?: string[]; // explicit exceptions
  blockedEmails?: string[];
  requireVerifiedEmail?: boolean;
  allowSubdomains?: boolean;
  onDeny?: (email: string, reason: string) => void;
}

export interface GateResult {
  allowed: boolean;
  reason?: string;
}

export interface DomainGate {
  check(email: string | undefined | null, opts?: { emailVerified?: boolean }): GateResult;
}

function extractDomain(email: string): string | null {
  // match on the domain part only, after the LAST @, lowercased — never
  // endsWith("@domain") on the raw string, which a crafted display name
  // can confuse (e.g. "attacker@evil.test@example-internal.test" as a
  // naive endsWith check would wrongly treat as internal)
  const at = email.lastIndexOf("@");
  if (at === -1 || at === email.length - 1) return null;
  return email.slice(at + 1).toLowerCase();
}

function domainMatches(domain: string, allowed: string, allowSubdomains: boolean): boolean {
  if (domain === allowed) return true;
  if (allowSubdomains && domain.endsWith(`.${allowed}`)) return true;
  return false;
}

export function createDomainGate(config: DomainGateConfig): DomainGate {
  const allowedDomains = config.allowedDomains.map((d) => d.toLowerCase());
  const allowedEmails = new Set((config.allowedEmails ?? []).map((e) => e.toLowerCase()));
  const blockedEmails = new Set((config.blockedEmails ?? []).map((e) => e.toLowerCase()));
  const requireVerified = config.requireVerifiedEmail ?? true;
  const allowSubdomains = config.allowSubdomains ?? false;
  const onDeny = config.onDeny ?? (() => {});

  return {
    check(email, opts = {}) {
      // deny is the default outcome for any parse failure
      if (!email) return deny("", "no email provided");
      const normalized = email.toLowerCase();

      if (blockedEmails.has(normalized)) return deny(email, "email is explicitly blocked");

      if (requireVerified && opts.emailVerified === false) {
        return deny(email, "email is not verified");
      }

      if (allowedEmails.has(normalized)) return { allowed: true };

      const domain = extractDomain(email);
      if (domain === null) return deny(email, "could not parse a domain from the email");

      const matches = allowedDomains.some((allowed) =>
        domainMatches(domain, allowed, allowSubdomains),
      );
      if (!matches) return deny(email, `domain '${domain}' is not in the allowed list`);

      return { allowed: true };
    },
  };

  function deny(email: string, reason: string): GateResult {
    onDeny(email, reason);
    return { allowed: false, reason };
  }
}
