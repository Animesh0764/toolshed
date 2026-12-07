import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** 4th character of a PAN: the holder's status. */
export const PAN_TYPES: Record<string, string> = {
  P: "Individual (person)",
  C: "Company",
  H: "Hindu Undivided Family (HUF)",
  F: "Firm / LLP",
  A: "Association of Persons (AOP)",
  T: "Trust",
  B: "Body of Individuals (BOI)",
  L: "Local Authority",
  J: "Artificial Juridical Person",
  G: "Government",
};

export default defineTool({
  id: "pan-validator",
  name: "PAN Validator",
  short: "Check an Indian PAN's format and read the holder type, offline, with clear limits.",
  category: "india",
  keywords: [
    "pan validator",
    "pan card format",
    "pan number check",
    "validate pan",
    "pan 4th character",
    "pan card holder type",
    "pan regex",
  ],
  aliases: ["pan", "pan-card"],
  runtime: "pure",
  input: z.object({
    pan: z.string().describe("PAN (10 characters)").meta({ widget: "text", placeholder: "AAPFU0939F" }),
    name: z
      .string()
      .default("")
      .describe("Holder's name, to check the 5th character (optional)")
      .meta({ widget: "text", placeholder: "Rao" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Format is valid (not proof the PAN exists)"),
    pan: z.string(),
    holderType: z.string().nullable(),
    regex: z.string(),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "pan",
  async run({ pan: raw, name }) {
    const pan = raw.replace(/\s+/g, "").toUpperCase();
    if (!pan)
      throw new ToolError("empty_input", "Enter a PAN.", {
        hint: "A PAN is 10 characters: 5 letters, 4 digits, 1 letter, such as ABCPE1234F.",
      });
    const reasons: string[] = [];
    const warnings: string[] = [];
    if (raw.trim() !== raw.trim().toUpperCase()) warnings.push("Converted to uppercase; PANs are always uppercase.");
    if (pan.length !== 10) reasons.push(`A PAN has 10 characters; this one has ${pan.length}.`);
    else {
      if (!/^[A-Z]{5}$/.test(pan.slice(0, 5))) reasons.push("Characters 1–5 must be letters.");
      if (!/^\d{4}$/.test(pan.slice(5, 9))) reasons.push("Characters 6–9 must be digits.");
      else if (pan.slice(5, 9) === "0000") reasons.push("The number part 0000 isn't issued.");
      if (!/^[A-Z]$/.test(pan[9] as string)) reasons.push("The 10th character must be a letter.");
    }
    const holderType = pan.length >= 4 ? (PAN_TYPES[pan[3] as string] ?? null) : null;
    if (pan.length >= 4 && /[A-Z]/.test(pan[3] as string) && !holderType)
      reasons.push(`"${pan[3]}" isn't a known holder type for the 4th character.`);
    if (name.trim() && pan.length >= 5 && /^[A-Z]$/.test(pan[4] as string)) {
      const initial = name.trim()[0]?.toUpperCase();
      if (initial && initial !== pan[4])
        warnings.push(
          pan[3] === "P"
            ? `The 5th character is "${pan[4]}", but for individuals it's the first letter of the surname (or last name). "${name.trim()}" starts with "${initial}".`
            : `The 5th character is "${pan[4]}", but for non-individuals it's the first letter of the entity's name. "${name.trim()}" starts with "${initial}".`,
        );
    }
    const valid = reasons.length === 0;
    warnings.push(
      "The last character is a check character, but its algorithm isn't published, so some typos can't be detected offline. Verify the PAN with the Income Tax e-filing portal or your KYC provider.",
    );
    return {
      summary: valid ? `Valid PAN format · ${holderType}` : `Invalid PAN: ${reasons[0]}`,
      valid,
      pan,
      holderType,
      regex: "^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$",
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Individual",
      input: { pan: "ABCPR1234F", name: "Rao" },
      expect: {
        summary: "Valid PAN format · Individual (person)",
        valid: true,
        pan: "ABCPR1234F",
        holderType: "Individual (person)",
        regex: "^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$",
        reasons: [],
        warnings: [
          "The last character is a check character, but its algorithm isn't published, so some typos can't be detected offline. Verify the PAN with the Income Tax e-filing portal or your KYC provider.",
        ],
      },
    },
    {
      name: "Wrong holder type",
      input: { pan: "ABCXR1234F" },
      expect: (o: unknown) => (o as { valid: boolean; reasons: string[] }).reasons[0]?.includes("holder type") === true,
    },
  ],
  related: ["gstin-validator", "ifsc-lookup", "indian-number-format", "upi-link-generator"],
  seo: {
    title: "PAN Validator — check PAN card number format",
    description:
      "Validate an Indian PAN number's format in your browser and see the holder type from its 4th character: individual, company, firm, HUF or trust. Nothing is sent.",
    intro:
      "Type a PAN to check its 10-character structure and see what kind of holder it belongs to. Optionally add the name to check the 5th character. Nothing is looked up online.",
    body: `## What this tool does

A PAN (Permanent Account Number) is the 10-character tax ID issued by India's Income Tax Department. Its structure is fixed:

| Characters | Meaning |
| --- | --- |
| 1–3 | Alphabetic series, AAA to ZZZ |
| 4 | Holder type: P individual, C company, H HUF, F firm/LLP, A AOP, T trust, B BOI, L local authority, J artificial juridical person, G government |
| 5 | First letter of the surname (individuals) or of the name (everyone else) |
| 6–9 | Sequence number, 0001 to 9999 |
| 10 | Check character |

The tool checks each part, tells you the holder type, and, if you enter the holder's name, whether the 5th character matches its initial.

## What it can't check

The 10th character is a check character, but the Income Tax Department has never published the algorithm, so no offline tool can verify it the way a GSTIN's check character can. A PAN with a correct format may still be a typo, unissued, or someone else's. For KYC, verify it through the Income Tax e-filing portal, a KYC provider or your bank's API. This tool makes no network requests and never stores what you type.

## For developers

The regular expression \`^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$\` validates the structure including the holder type. Many codebases use the looser \`[A-Z]{5}[0-9]{4}[A-Z]\`, which accepts impossible holder types. A company's PAN also appears inside its GSTIN (characters 3 to 12), so the GSTIN validator can extract and check it.

## Common data-entry mistakes

Most invalid PANs in real data come from a few slips: the letter O typed as the digit 0 (or I as 1) in the letter positions, a missing character, or lowercase letters from a form that didn't normalize input. The tool uppercases input, ignores spaces, and names the exact position that breaks the format, which makes bulk cleanup of customer records faster.

## Privacy

PANs are personal data under India's DPDP Act. Validation runs in your browser; nothing is logged or sent.`,
    faq: [
      {
        q: "What does the 4th letter of a PAN mean?",
        a: "The holder type: P for an individual, C company, H Hindu Undivided Family, F firm or LLP, A association of persons, T trust, B body of individuals, L local authority, J artificial juridical person, G government.",
      },
      {
        q: "Can I verify a PAN is real with this tool?",
        a: "No. It checks the format only. Whether a PAN exists and matches a name can only be confirmed by the Income Tax Department, through the e-filing portal or an authorized KYC service.",
      },
      {
        q: "What is the regex for a PAN number?",
        a: "^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$ checks the structure, including a valid holder type in the 4th position.",
      },
    ],
  },
  since: "2026-12-05",
});
