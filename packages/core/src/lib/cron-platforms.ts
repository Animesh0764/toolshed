/**
 * The same schedule in other schedulers' syntax, from a standard 5-field cron expression.
 * Quartz and AWS EventBridge need "?" in one day field and number days of the week 1–7 from Sunday,
 * so day-of-week numbers are written as names (MON-FRI), which both accept unambiguously.
 */

const DAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

export interface Platform {
  platform: string;
  expression: string;
  note?: string;
}

function dowNames(dow: string): string | undefined {
  if (dow === "*") return "*";
  // Only plain numbers, ranges and lists convert cleanly; steps, L and # differ between schedulers.
  if (!/^[0-7](-[0-7])?(,[0-7](-[0-7])?)*$/.test(dow))
    return /^[A-Z]{3}([-,][A-Z]{3})*$/i.test(dow) ? dow.toUpperCase() : undefined;
  return dow.replace(/[0-7]/g, (d) => DAY_NAMES[Number(d)] as string);
}

/** EventBridge documents increments as start/step (0/15) rather than star-slash steps. */
const awsStep = (f: string, start: string) => f.replace(/^\*\//, `${start}/`);

export function cronPlatforms(expression: string, timeZone = "UTC"): Platform[] {
  const parts = expression.trim().split(/\s+/);
  const out: Platform[] = [];
  const k8sTz = timeZone !== "UTC" ? `\ntimeZone: "${timeZone}"` : "";
  if (expression.trim().startsWith("@")) {
    out.push({ platform: "Kubernetes CronJob", expression: `schedule: "${expression.trim()}"${k8sTz}` });
    out.push({
      platform: "GitHub Actions",
      expression: `on:\n  schedule:\n    - cron: "${expression.trim()}"`,
      note: "GitHub Actions doesn't support @ macros; use the 5-field form.",
    });
    return out;
  }
  if (parts.length !== 5) return out;
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  out.push({ platform: "Kubernetes CronJob", expression: `schedule: "${expression.trim()}"${k8sTz}` });
  out.push({
    platform: "GitHub Actions",
    expression: `on:\n  schedule:\n    - cron: "${expression.trim()}"`,
    ...(timeZone !== "UTC"
      ? { note: `GitHub Actions always uses UTC; convert the ${timeZone} times.` }
      : { note: "Always UTC; runs can be delayed at busy times." }),
  });
  const names = dowNames(dow);
  if (names === undefined) return out;
  let qDom: string;
  let qDow: string;
  if (dom !== "*" && dow !== "*") {
    // Standard cron ORs the two day fields; Quartz and EventBridge can't express that.
    return out;
  }
  if (dow === "*") [qDom, qDow] = [dom, "?"];
  else [qDom, qDow] = ["?", names];
  // Day names (WED, SAT…) are safe; steps in day-of-week number days differently, and L/W/# in day-of-month aren't standard cron.
  if (qDow.includes("/") || /[LW#]/.test(qDom)) return out;
  out.push({
    platform: "Quartz / Spring @Scheduled",
    expression: `0 ${min} ${hour} ${qDom} ${mon} ${qDow}`,
    note: "Quartz adds a seconds field first.",
  });
  out.push({
    platform: "AWS EventBridge",
    expression: `cron(${awsStep(min, "0")} ${awsStep(hour, "0")} ${awsStep(qDom, "1")} ${awsStep(mon, "1")} ${qDow} *)`,
    note: "EventBridge adds a year field and is UTC unless you use EventBridge Scheduler with a time zone.",
  });
  return out;
}
