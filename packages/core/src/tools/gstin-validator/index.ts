import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GST state codes (first two digits). */
const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu (merged into 26 in 2020)",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (before 2014)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

/** 4th character of a PAN. */
const PAN_TYPES: Record<string, string> = {
  P: "Individual",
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

/** GSTIN check character: Luhn mod 36 over the first 14 characters. */
export function checkChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(first14[i] as string) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36] as string;
}

export default defineTool({
  id: "gstin-validator",
  name: "GSTIN Validator",
  short: "Validate an Indian GSTIN: format, check digit, state, PAN and entity type, offline.",
  category: "india",
  keywords: [
    "gstin validator",
    "gst number check",
    "gstin checksum",
    "validate gst number",
    "gstin format",
    "gst number verification offline",
    "pan from gstin",
  ],
  aliases: ["gstin", "gst"],
  runtime: "pure",
  input: z.object({
    gstin: z.string().describe("GSTIN (15 characters)").meta({ widget: "text", placeholder: "27AAPFU0939F1ZV" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    gstin: z.string(),
    state: z.string().nullable(),
    pan: z.string().nullable(),
    entityType: z.string().nullable(),
    registrationNumber: z.string().nullable().describe("13th character: the registration count for this PAN in this state"),
    checkCharacter: z.object({ given: z.string(), expected: z.string() }).nullable(),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "gstin",
  async run({ gstin: raw }) {
    const g = raw.replace(/[\s-]/g, "").toUpperCase();
    if (!g) throw new ToolError("empty_input", "Enter a GSTIN.", { hint: "A GSTIN has 15 characters, such as 27AAPFU0939F1ZV." });
    const reasons: string[] = [];
    const warnings: string[] = [];
    if (raw.trim() !== raw.trim().toUpperCase())
      warnings.push("Lowercase letters were converted to uppercase; GSTINs are always uppercase.");
    if (g.length !== 15) reasons.push(`A GSTIN has 15 characters; this one has ${g.length}.`);
    if (/[^0-9A-Z]/.test(g)) reasons.push("Only digits and capital letters are allowed.");

    const stateCode = g.slice(0, 2);
    const state = STATES[stateCode] ?? null;
    if (!/^\d{2}$/.test(stateCode)) reasons.push("The first two characters must be the state code digits.");
    else if (!state) reasons.push(`${stateCode} isn't a GST state code.`);
    else if (stateCode === "25" || stateCode === "28")
      warnings.push(
        `State code ${stateCode} was retired (${state}); new registrations use ${stateCode === "25" ? "26" : "37 (Andhra Pradesh) or 36 (Telangana)"}.`,
      );

    const pan = g.length >= 12 ? g.slice(2, 12) : null;
    let entityType: string | null = null;
    if (pan) {
      if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(pan))
        reasons.push(`Characters 3–12 must be a PAN (5 letters, 4 digits, 1 letter); got ${pan}.`);
      else {
        entityType = PAN_TYPES[pan[3] as string] ?? null;
        if (!entityType) reasons.push(`The PAN's 4th character "${pan[3]}" isn't a known holder type.`);
      }
    }
    const reg = g.length >= 13 ? (g[12] as string) : null;
    if (reg !== null && !/[1-9A-Z]/.test(reg)) reasons.push("The 13th character must be 1–9 or A–Z (0 isn't used).");
    if (g.length >= 14 && g[13] !== "Z")
      warnings.push(
        `The 14th character is usually Z; here it's "${g[13]}". Some special registrations differ, so check on the GST portal.`,
      );

    let checkCharacter: { given: string; expected: string } | null = null;
    if (g.length === 15 && /^[0-9A-Z]{15}$/.test(g)) {
      const expected = checkChar(g.slice(0, 14));
      checkCharacter = { given: g[14] as string, expected };
      if (expected !== g[14]) reasons.push(`The check character should be ${expected}, not ${g[14]}. The GSTIN has a typo.`);
    }
    const valid = reasons.length === 0;
    if (valid)
      warnings.push(
        "A valid format and check character don't prove the GSTIN is registered or active; confirm on the GST portal for invoices.",
      );
    return {
      summary: valid ? `Valid GSTIN · ${state} · ${entityType}` : `Invalid GSTIN: ${reasons[0]}`,
      valid,
      gstin: g,
      state,
      pan: pan && /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? pan : null,
      entityType,
      registrationNumber: reg,
      checkCharacter,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Valid GSTIN (GST documentation sample)",
      input: { gstin: "27AAPFU0939F1ZV" },
      expect: {
        summary: "Valid GSTIN · Maharashtra · Firm / LLP",
        valid: true,
        gstin: "27AAPFU0939F1ZV",
        state: "Maharashtra",
        pan: "AAPFU0939F",
        entityType: "Firm / LLP",
        registrationNumber: "1",
        checkCharacter: { given: "V", expected: "V" },
        reasons: [],
        warnings: [
          "A valid format and check character don't prove the GSTIN is registered or active; confirm on the GST portal for invoices.",
        ],
      },
    },
    {
      name: "Typo caught by the check character",
      input: { gstin: "27AAPFU0939F1ZW" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; reasons: string[] };
        return out.valid === false && out.reasons[0] === "The check character should be V, not W. The GSTIN has a typo.";
      },
    },
  ],
  related: ["indian-number-format", "upi-link-generator", "pan-validator", "ifsc-lookup"],
  references: [
    { label: "GST portal: Search taxpayer", url: "https://services.gst.gov.in/services/searchtp" },
    { label: "Luhn mod N algorithm", url: "https://en.wikipedia.org/wiki/Luhn_mod_N_algorithm" },
  ],
  seo: {
    title: "GSTIN Validator - check GST number format and checksum",
    description:
      "Validate an Indian GSTIN offline: 15-character format, Luhn mod 36 check character, state code, embedded PAN and holder type. Catches typos before you file.",
    intro:
      "Paste a GSTIN to check its structure and check character, and to see the state, PAN and type of business it belongs to. Everything runs in your browser; nothing is looked up online.",
    body: `## What this tool does

A GSTIN (Goods and Services Tax Identification Number) is a 15-character code assigned to every GST-registered business in India. Its structure is fixed, so a lot can be checked without contacting the GST network:

| Characters | Meaning | Example |
| --- | --- | --- |
| 1–2 | State code | 27 = Maharashtra |
| 3–12 | PAN of the business | AAPFU0939F |
| 13 | Registration number for that PAN in that state (1–9, then A–Z) | 1 |
| 14 | Z by default | Z |
| 15 | Check character | V |

The tool validates each part, names the state, extracts the PAN and reads the holder type from the PAN's fourth character (C = company, F = firm or LLP, P = individual, H = HUF, T = trust, and so on).

## The check character

The last character is computed from the first fourteen with the Luhn mod 36 algorithm: each character's value (0–9, A=10 … Z=35) is multiplied by alternating weights of 1 and 2, the digits of each product in base 36 are added up, and the check character makes the total a multiple of 36. It catches every single-character typo and most swaps of adjacent characters, which is why validating it before saving an invoice or vendor record prevents most data-entry errors. When it fails, the tool shows which character was expected.

## What it can't tell you

A correct format and check character mean the GSTIN is **well-formed**, not that it's **registered, active or belongs to who you think**. For input tax credit, verify the GSTIN on the GST portal's taxpayer search, which shows the legal name, status and filing history. This tool deliberately makes no network requests.

## Retired state codes

Code 25 (Daman and Diu) merged into 26 in 2020, and 28 was used for undivided Andhra Pradesh before Telangana (36) was formed; Andhra Pradesh now uses 37. GSTINs with old codes are flagged.

## For developers

\`toolshed gstin 27AAPFU0939F1ZV --json\` returns the parsed parts and exits with code 1 for an invalid GSTIN, handy in data-cleaning scripts. Through MCP, agents can validate GSTINs from invoices instead of guessing.`,
    faq: [
      {
        q: "How do I check if a GSTIN is valid?",
        a: "Check that it has 15 characters, a valid state code, a PAN in characters 3–12, and a correct check character; this tool does all of that. To confirm it's registered and active, search it on the GST portal.",
      },
      {
        q: "How do I find the PAN from a GSTIN?",
        a: "Characters 3 to 12 of the GSTIN are the business's PAN. For 27AAPFU0939F1ZV the PAN is AAPFU0939F.",
      },
      {
        q: "What does the 13th character of a GSTIN mean?",
        a: "It counts registrations under the same PAN in the same state: 1 for the first, 2 for the second, and so on, continuing with letters after 9.",
      },
    ],
  },
  since: "2026-12-05",
});
