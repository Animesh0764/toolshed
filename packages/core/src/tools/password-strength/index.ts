import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const LABELS = ["very weak", "weak", "fair", "strong", "very strong"];

type Factory = { check: (p: string, userInputs?: string[]) => ZResult };
interface ZResult {
  score: number;
  guessesLog10: number;
  feedback: { warning: string | null; suggestions: string[] };
  crackTimes: Record<string, { display: string }>;
  sequence: {
    pattern: string;
    token: string;
    l33t?: boolean;
    reversed?: boolean;
    dictionaryName?: string;
    sequenceName?: string;
    regexName?: string;
    graph?: string;
    guessesLog10: number;
  }[];
}

let factory: Factory | undefined;
async function load(): Promise<Factory> {
  if (factory) return factory;
  const [{ ZxcvbnFactory }, common, en] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  factory = new ZxcvbnFactory({
    dictionary: { ...common.dictionary, ...en.dictionary },
    graphs: common.adjacencyGraphs,
    translations: en.translations,
  }) as unknown as Factory;
  return factory;
}

/** Describe a matched part without revealing it. */
function describe(m: ZResult["sequence"][number]): string {
  const n = [...m.token].length;
  const len = `${n} char${n === 1 ? "" : "s"}`;
  switch (m.pattern) {
    case "dictionary":
    case "wordSequence": {
      const src =
        {
          passwords: "common password",
          englishWikipedia: "English word",
          commonWords: "common word",
          firstnames: "first name",
          lastnames: "last name",
          userInputs: "your personal info",
          diceware: "diceware word",
        }[m.dictionaryName ?? ""] ?? "dictionary word";
      return `${src}${m.pattern === "wordSequence" ? "s" : ""}${m.l33t ? " with l33t substitutions" : ""}${m.reversed ? ", reversed" : ""} (${len})`;
    }
    case "spatial":
      return `keyboard pattern (${len})`;
    case "repeat":
      return `repeated characters (${len})`;
    case "sequence":
      return `sequence like abc or 123 (${len})`;
    case "date":
      return `date (${len})`;
    case "regex":
      return m.regexName === "recentYear" ? `recent year (${len})` : `pattern (${len})`;
    case "bruteforce":
      return `random characters (${len})`;
    default:
      return `${m.pattern} (${len})`;
  }
}

export default defineTool({
  id: "password-strength",
  name: "Password Strength Checker",
  short: "Estimate how long a password takes to crack (zxcvbn): common words, patterns and dates.",
  category: "security",
  keywords: [
    "password strength checker",
    "how secure is my password",
    "password crack time",
    "zxcvbn",
    "test password strength",
    "password entropy",
    "strong password check",
  ],
  aliases: ["password-check", "zxcvbn", "pwstrength"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    password: z.string().describe("Password").meta({ widget: "text", secret: true, placeholder: "Type a password to test" }),
    userInputs: z.array(z.string()).default([]).describe("Personal words to penalize (name, email, company)"),
  }),
  output: z.object({
    summary: z.string(),
    score: z.number().describe("0 (very weak) to 4 (very strong)"),
    strength: z.string(),
    guessesLog10: z.number(),
    crackTimes: z.array(z.object({ scenario: z.string(), time: z.string() })),
    patterns: z.array(z.string()).describe("What the password is made of (without revealing it)"),
    feedback: z.array(z.string()),
  }),
  primary: "password",
  async run({ password, userInputs }) {
    if (!password)
      throw new ToolError("empty_input", "Type a password to check.", {
        hint: "It's checked locally; nothing is sent or stored.",
      });
    if (password.length > 256)
      throw new ToolError("too_long", "Passwords over 256 characters aren't checked.", {
        hint: "Anything that long is already beyond brute force.",
      });
    const z = await load();
    const r = z.check(password, userInputs);
    const times: [string, string][] = [
      ["Online, rate-limited (10/hour)", "onlineThrottlingXPerHour"],
      ["Online, no rate limit (10/second)", "onlineNoThrottlingXPerSecond"],
      ["Offline, slow hash like bcrypt (10k/second)", "offlineSlowHashingXPerSecond"],
      ["Offline, fast hash like SHA-256 (10B/second)", "offlineFastHashingXPerSecond"],
    ];
    const feedback = [r.feedback.warning, ...r.feedback.suggestions].filter((x): x is string => Boolean(x));
    if ([...password].length < 12 && r.score >= 3)
      feedback.push("Length is the strongest defense; 15 or more characters are better still (NIST SP 800-63B).");
    return {
      summary: `${LABELS[r.score]} (${r.score}/4) · about 10^${Math.round(r.guessesLog10 * 10) / 10} guesses · ${r.crackTimes.offlineSlowHashingXPerSecond?.display ?? "?"} against a slow hash`,
      score: r.score,
      strength: LABELS[r.score] as string,
      guessesLog10: Math.round(r.guessesLog10 * 100) / 100,
      crackTimes: times.map(([scenario, k]) => ({ scenario, time: r.crackTimes[k]?.display ?? "?" })),
      patterns: r.sequence.map(describe),
      feedback,
    };
  },
  examples: [
    {
      name: "A typical 'strong' password",
      input: { password: "P@ssw0rd2024" },
      expect: (o: unknown) => (o as { score: number }).score <= 1,
    },
    {
      name: "A passphrase",
      input: { password: "correct horse battery staple" },
      expect: (o: unknown) => (o as { score: number }).score === 4,
    },
    {
      name: "Contains your name",
      input: { password: "AshaRao1990!", userInputs: ["asha", "rao"] },
      expect: (o: unknown) => (o as { patterns: string[] }).patterns.some((p) => p.startsWith("your personal info")),
    },
  ],
  related: ["secret-generator", "bcrypt", "hash-generator", "totp-generator"],
  references: [
    {
      label: "zxcvbn: realistic password strength estimation (USENIX Security 2016)",
      url: "https://www.usenix.org/conference/usenixsecurity16/technical-sessions/presentation/wheeler",
    },
    { label: "NIST SP 800-63B: memorized secrets", url: "https://pages.nist.gov/800-63-4/sp800-63b.html" },
  ],
  seo: {
    title: "Password Strength Checker — realistic crack times",
    description:
      "Check how strong a password really is with zxcvbn: common passwords, words, l33t, keyboard patterns and dates, with crack times for online and offline attacks.",
    intro:
      "Type a password to see a realistic strength score and how long it would take to crack, plus what makes it weak. It's checked in your browser; nothing is sent or stored.",
    body: `## What this tool does

Most strength meters count character classes, so \`P@ssw0rd2024\` looks excellent: upper, lower, digit, symbol, twelve characters. Attackers don't guess character by character; they try leaked passwords, dictionary words with predictable substitutions, keyboard walks and dates first. This checker uses **zxcvbn**, the estimator developed at Dropbox and described in a USENIX Security paper, which models exactly those guesses. It reports:

- a **score** from 0 (very weak) to 4 (very strong) and the estimated number of guesses;
- **crack times** for four attack scenarios, from a rate-limited login form to an offline attacker with a fast hash;
- the **patterns** found, such as "common password with l33t substitutions" or "keyboard pattern", described without revealing the password;
- **feedback** on how to improve it.

## Personal information

Add your name, email or company as personal words, and the checker treats them as the first guesses an attacker would try, which they are.

## Reading the crack times

Online attacks are slow because the server limits attempts; offline attacks happen after a database leak. Against a properly slow hash (bcrypt, scrypt, Argon2), even a "fair" password survives a while; against a fast unsalted hash it doesn't. That's why sites must hash passwords slowly, and why you should use a different password everywhere.

## What makes a strong password

Length and unpredictability. A passphrase of four or more random words, or a password manager's random string, beats a short complex password. NIST SP 800-63B recommends allowing long passwords, checking them against breached lists, and not forcing composition rules.

## Privacy

The password never leaves this page: no request is made, nothing is logged, saved or shareable by link, and the check runs in a background worker in your browser. Still, testing your real passwords on any website is a habit to avoid; use this to understand patterns.`,
    faq: [
      {
        q: "How long would it take to crack my password?",
        a: "It depends on the attack: online guessing is limited by the server, offline cracking by the hash. The tool shows four scenarios; a strong password should take centuries even offline against a slow hash.",
      },
      {
        q: "Why is my complex password rated weak?",
        a: "Substitutions like @ for a and 0 for o, appended years and keyboard patterns are the first things cracking tools try. zxcvbn recognizes them, so the estimate reflects real attacks.",
      },
      {
        q: "Is a passphrase better than a complex password?",
        a: "Usually, yes. Four or more randomly chosen words are long and easy to type, and have far more guesses than a short password with symbols.",
      },
    ],
  },
  since: "2026-12-05",
});
