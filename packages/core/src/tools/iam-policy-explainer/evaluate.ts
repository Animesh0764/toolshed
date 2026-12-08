/**
 * Single-policy evaluation for one action and resource, following the IAM policy evaluation logic
 * (docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html):
 * an explicit Deny wins, otherwise an Allow is needed, otherwise the request is implicitly denied.
 * Conditions can't be evaluated without request context, so statements with a Condition are reported as conditional.
 */

export interface Statement {
  Sid?: string;
  Effect: "Allow" | "Deny";
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Principal?: unknown;
  NotPrincipal?: unknown;
  Condition?: Record<string, Record<string, unknown>>;
}

export const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);

/** IAM wildcards: * matches any run of characters (including /), ? matches one character. */
export function wildcardMatch(pattern: string, value: string, caseInsensitive: boolean): boolean {
  const re = new RegExp(
    `^${pattern
      .split("")
      .map((c) => (c === "*" ? ".*" : c === "?" ? "." : c.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
    caseInsensitive ? "is" : "s",
  );
  return re.test(value);
}

const actionMatches = (patterns: string[], action: string) => patterns.some((p) => wildcardMatch(p, action, true));
const resourceMatches = (patterns: string[], resource: string) => patterns.some((p) => wildcardMatch(p, resource, false));

export type Decision = "allowed" | "explicitly denied" | "implicitly denied" | "depends on conditions";

export interface Evaluation {
  decision: Decision;
  matched: { sid: string; effect: string; conditional: boolean }[];
}

/** Does this statement apply to the request? Policies without Resource (trust policies) match any resource. */
export function statementApplies(s: Statement, action: string, resource: string): boolean {
  const a =
    s.Action !== undefined
      ? actionMatches(list(s.Action), action)
      : s.NotAction !== undefined
        ? !actionMatches(list(s.NotAction), action)
        : false;
  if (!a) return false;
  if (s.Resource !== undefined) return resourceMatches(list(s.Resource), resource);
  if (s.NotResource !== undefined) return !resourceMatches(list(s.NotResource), resource);
  return true;
}

export function evaluate(statements: Statement[], action: string, resource: string): Evaluation {
  const matched = statements
    .map((s, i) => ({ s, sid: s.Sid || `statement ${i + 1}` }))
    .filter(({ s }) => statementApplies(s, action, resource))
    .map(({ s, sid }) => ({
      sid,
      effect: s.Effect,
      conditional: s.Condition !== undefined && Object.keys(s.Condition).length > 0,
    }));
  const deny = matched.filter((m) => m.effect === "Deny");
  const allow = matched.filter((m) => m.effect === "Allow");
  let decision: Decision;
  if (deny.some((m) => !m.conditional)) decision = "explicitly denied";
  else if (allow.some((m) => !m.conditional) && !deny.length) decision = "allowed";
  else if (allow.length || deny.length) decision = "depends on conditions";
  else decision = "implicitly denied";
  return { decision, matched };
}
