import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Common bank codes (first 4 characters of an IFSC). */
const BANKS: Record<string, string> = {
  SBIN: "State Bank of India",
  HDFC: "HDFC Bank",
  ICIC: "ICICI Bank",
  UTIB: "Axis Bank",
  KKBK: "Kotak Mahindra Bank",
  PUNB: "Punjab National Bank",
  BARB: "Bank of Baroda",
  CNRB: "Canara Bank",
  UBIN: "Union Bank of India",
  IDIB: "Indian Bank",
  BKID: "Bank of India",
  IOBA: "Indian Overseas Bank",
  UCBA: "UCO Bank",
  MAHB: "Bank of Maharashtra",
  PSIB: "Punjab & Sind Bank",
  CBIN: "Central Bank of India",
  YESB: "Yes Bank",
  INDB: "IndusInd Bank",
  IDFB: "IDFC First Bank",
  FDRL: "Federal Bank",
  KARB: "Karnataka Bank",
  SIBL: "South Indian Bank",
  CIUB: "City Union Bank",
  KVBL: "Karur Vysya Bank",
  RATN: "RBL Bank",
  TMBL: "Tamilnad Mercantile Bank",
  JAKA: "Jammu & Kashmir Bank",
  CSBK: "CSB Bank",
  DLXB: "Dhanlaxmi Bank",
  BDBL: "Bandhan Bank",
  AUBL: "AU Small Finance Bank",
  ESFB: "Equitas Small Finance Bank",
  UJVN: "Ujjivan Small Finance Bank",
  AIRP: "Airtel Payments Bank",
  PYTM: "Paytm Payments Bank",
  FINO: "Fino Payments Bank",
  IPOS: "India Post Payments Bank",
  DBSS: "DBS Bank India",
  CITI: "Citibank",
  HSBC: "HSBC",
  SCBL: "Standard Chartered Bank",
  DEUT: "Deutsche Bank",
  RBIS: "Reserve Bank of India",
};

interface Branch {
  BANK?: string;
  BRANCH?: string;
  ADDRESS?: string;
  CITY?: string;
  DISTRICT?: string;
  STATE?: string;
  MICR?: string | null;
  CONTACT?: string | null;
  UPI?: boolean;
  NEFT?: boolean;
  RTGS?: boolean;
  IMPS?: boolean;
  SWIFT?: string | null;
}

export default defineTool({
  id: "ifsc-lookup",
  name: "IFSC Code Lookup",
  short: "Validate an IFSC code, find its bank offline, and look up the branch, address and MICR.",
  category: "india",
  keywords: [
    "ifsc code lookup",
    "ifsc code finder",
    "ifsc to bank branch",
    "validate ifsc",
    "ifsc format",
    "micr code",
    "bank branch details india",
  ],
  aliases: ["ifsc"],
  runtime: "network",
  input: z.object({
    ifsc: z.string().describe("IFSC code (11 characters)").meta({ widget: "text", placeholder: "HDFC0000001" }),
    lookup: z.boolean().default(true).describe("Look up the branch online (ifsc.razorpay.com)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Format is valid (and, if looked up, the branch exists)"),
    ifsc: z.string(),
    bankCode: z.string(),
    bank: z.string().nullable(),
    branch: z
      .object({
        branch: z.string(),
        address: z.string(),
        city: z.string(),
        state: z.string(),
        micr: z.string().nullable(),
        payments: z.string(),
      })
      .nullable(),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "ifsc",
  async run({ ifsc: raw, lookup }, ctx) {
    const ifsc = raw.replace(/\s+/g, "").toUpperCase();
    if (!ifsc)
      throw new ToolError("empty_input", "Enter an IFSC code.", {
        hint: "It's printed on cheques and in your bank app: 4 letters, a 0, then 6 letters or digits.",
      });
    const reasons: string[] = [];
    const warnings: string[] = [];
    if (ifsc.length !== 11) reasons.push(`An IFSC has 11 characters; this one has ${ifsc.length}.`);
    else {
      if (!/^[A-Z]{4}$/.test(ifsc.slice(0, 4))) reasons.push("The first 4 characters (bank code) must be letters.");
      if (ifsc[4] !== "0") reasons.push(`The 5th character must be 0${ifsc[4] === "O" ? " (zero, not the letter O)" : ""}.`);
      if (!/^[A-Z0-9]{6}$/.test(ifsc.slice(5))) reasons.push("The last 6 characters (branch code) must be letters or digits.");
    }
    const bankCode = ifsc.slice(0, 4);
    let bank = BANKS[bankCode] ?? null;
    let branch: { branch: string; address: string; city: string; state: string; micr: string | null; payments: string } | null =
      null;
    if (!reasons.length && lookup) {
      if (!ctx.fetch)
        warnings.push("Online lookup isn't available here (network access is off), so only the format and bank were checked.");
      else {
        try {
          const res = await ctx.fetch(`https://ifsc.razorpay.com/${ifsc}`, { signal: ctx.signal });
          if (res.status === 404)
            reasons.push(`No branch has IFSC ${ifsc}. Check for a typo; branch codes also change when banks merge.`);
          else if (!res.ok) warnings.push(`The lookup service returned HTTP ${res.status}; only the format was checked.`);
          else {
            const b = (await res.json()) as Branch;
            bank = b.BANK ?? bank;
            branch = {
              branch: b.BRANCH ?? "",
              address: b.ADDRESS ?? "",
              city: [b.CITY, b.DISTRICT]
                .filter(Boolean)
                .filter((x, i, a) => a.indexOf(x) === i)
                .join(", "),
              state: b.STATE ?? "",
              micr: b.MICR || null,
              payments: (["NEFT", "RTGS", "IMPS", "UPI"] as const).filter((k) => b[k]).join(", ") || "none listed",
            };
          }
        } catch {
          warnings.push("The online lookup failed (offline, blocked or slow); only the format and bank were checked.");
        }
      }
    }
    if (!bank && !reasons.length)
      warnings.push(`Bank code ${bankCode} isn't in the offline list; look it up online to confirm the bank.`);
    const valid = reasons.length === 0;
    return {
      summary: valid
        ? `${ifsc} · ${bank ?? "unknown bank"}${branch ? ` · ${branch.branch}, ${branch.city}` : ""}`
        : `Invalid IFSC: ${reasons[0]}`,
      valid,
      ifsc,
      bankCode,
      bank,
      branch,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Format and bank (offline)",
      input: { ifsc: "hdfc0000001", lookup: false },
      expect: {
        summary: "HDFC0000001 · HDFC Bank",
        valid: true,
        ifsc: "HDFC0000001",
        bankCode: "HDFC",
        bank: "HDFC Bank",
        branch: null,
        reasons: [],
        warnings: [],
      },
    },
    {
      name: "Letter O instead of zero",
      input: { ifsc: "SBINO001234", lookup: false },
      expect: (o: unknown) => /zero, not the letter O/.test((o as { reasons: string[] }).reasons[0] ?? ""),
    },
  ],
  related: ["gstin-validator", "pan-validator", "upi-link-generator", "indian-number-format"],
  references: [
    { label: "RBI: IFSC and MICR codes", url: "https://www.rbi.org.in/Scripts/IFSCMICRDetails.aspx" },
    { label: "Razorpay IFSC dataset and API (open source)", url: "https://github.com/razorpay/ifsc" },
  ],
  seo: {
    title: "IFSC Code Lookup - bank, branch, address and MICR",
    description:
      "Check an IFSC code's format and find its bank instantly, then look up the branch name, address, city, MICR and supported payment modes (NEFT, RTGS, IMPS, UPI).",
    intro:
      "Enter an IFSC code to validate it and see which bank it belongs to. With lookup on, the branch, address, MICR code and supported payment methods are fetched from an open IFSC database.",
    body: `## What an IFSC is

The Indian Financial System Code identifies a bank branch for electronic transfers (NEFT, RTGS and IMPS). It has 11 characters:

| Characters | Meaning |
| --- | --- |
| 1–4 | Bank code, letters (\`HDFC\`, \`SBIN\`, \`ICIC\`) |
| 5 | Always \`0\`, reserved for future use |
| 6–11 | Branch code, letters or digits |

## What this tool checks

**Offline**, instantly: the length, that the first four characters are letters, that the fifth is the digit zero (typing the letter O is the most common mistake), that the branch part is alphanumeric, and which bank the code belongs to for about forty major public, private, small-finance and payments banks.

**Online**, if lookup is on: the branch name, address, city, state, MICR code and which payment systems the branch supports, from Razorpay's open-source IFSC dataset, which is compiled from RBI's published lists. A 404 means no branch has that code, which usually means a typo or a code retired after a bank merger (for example, after the 2020 public-sector bank mergers many branch codes changed).

## Network use

This is one of the few tools on this site that makes a request: a single GET to \`ifsc.razorpay.com\` with the IFSC code, and only when the format is valid and lookup is on. Nothing else is sent. Turn lookup off to keep everything local; the MCP server only looks up codes when started with \`--allow-network\`.

## Common mistakes

Besides the letter O in the fifth position, frequent errors are using an old IFSC after a bank merger (Vijaya and Dena Bank branches now use Bank of Baroda codes, Syndicate Bank branches Canara Bank codes, and so on), copying the MICR code into the IFSC field, and adding spaces. The tool strips spaces and uppercases input, so you can paste codes as they appear on statements.

## For developers

The format check as a regular expression is \`^[A-Z]{4}0[A-Z0-9]{6}$\`. Validate IFSCs on input to catch typos before a payout fails, and store them uppercase.`,
    faq: [
      {
        q: "How do I find my bank's IFSC code?",
        a: "It's printed on your cheque book and shown in your bank's app or net banking next to your account details. Each branch has its own code.",
      },
      {
        q: "Why is the 5th character of an IFSC 0?",
        a: "RBI reserved it for future use, so it's always the digit zero. Typing the letter O instead is a very common reason a transfer is rejected.",
      },
      {
        q: "Is the IFSC the same as the MICR code?",
        a: "No. IFSC (11 characters) is used for electronic transfers; MICR (9 digits) is printed on cheques for clearing. The lookup shows both.",
      },
    ],
  },
  since: "2026-12-05",
});
