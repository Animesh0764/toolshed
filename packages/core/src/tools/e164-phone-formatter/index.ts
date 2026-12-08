import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** ITU-T E.164 country calling codes this tool recognises (longest prefix wins). Not exhaustive. */
const CALLING_CODES: Record<string, string> = {
  "1": "United States / Canada (NANP)",
  "7": "Russia / Kazakhstan",
  "20": "Egypt",
  "27": "South Africa",
  "30": "Greece",
  "31": "Netherlands",
  "32": "Belgium",
  "33": "France",
  "34": "Spain",
  "36": "Hungary",
  "39": "Italy",
  "40": "Romania",
  "41": "Switzerland",
  "43": "Austria",
  "44": "United Kingdom",
  "45": "Denmark",
  "46": "Sweden",
  "47": "Norway",
  "48": "Poland",
  "49": "Germany",
  "51": "Peru",
  "52": "Mexico",
  "54": "Argentina",
  "55": "Brazil",
  "56": "Chile",
  "57": "Colombia",
  "60": "Malaysia",
  "61": "Australia",
  "62": "Indonesia",
  "63": "Philippines",
  "64": "New Zealand",
  "65": "Singapore",
  "66": "Thailand",
  "81": "Japan",
  "82": "South Korea",
  "84": "Vietnam",
  "86": "China",
  "90": "Turkey",
  "91": "India",
  "92": "Pakistan",
  "93": "Afghanistan",
  "94": "Sri Lanka",
  "95": "Myanmar",
  "98": "Iran",
  "212": "Morocco",
  "234": "Nigeria",
  "254": "Kenya",
  "351": "Portugal",
  "353": "Ireland",
  "358": "Finland",
  "380": "Ukraine",
  "852": "Hong Kong",
  "880": "Bangladesh",
  "886": "Taiwan",
  "960": "Maldives",
  "961": "Lebanon",
  "962": "Jordan",
  "965": "Kuwait",
  "966": "Saudi Arabia",
  "968": "Oman",
  "971": "United Arab Emirates",
  "972": "Israel",
  "973": "Bahrain",
  "974": "Qatar",
  "975": "Bhutan",
  "977": "Nepal",
};

/** Default countries for numbers written without a country code: calling code and national trunk prefix. */
const COUNTRIES = {
  IN: { cc: "91", trunk: "0" },
  US: { cc: "1", trunk: "1" },
  CA: { cc: "1", trunk: "1" },
  GB: { cc: "44", trunk: "0" },
  AE: { cc: "971", trunk: "0" },
  SG: { cc: "65", trunk: "" },
  AU: { cc: "61", trunk: "0" },
  DE: { cc: "49", trunk: "0" },
  SA: { cc: "966", trunk: "0" },
} as const;
type Country = keyof typeof COUNTRIES;

/** Two-digit STD codes (Delhi, Pune, Mumbai, Kolkata, Hyderabad, Chennai) that start 1 to 5; other codes are 3 or 4 digits. */
const IN_METRO = new Set(["11", "20", "22", "33", "40", "44"]);

interface Row {
  input: string;
  valid: boolean;
  e164: string;
  international: string;
  national: string;
  country: string;
  type: string;
  whatsapp: string;
  reason: string;
}

function callingCode(digits: string): string | undefined {
  for (const n of [3, 2, 1]) if (CALLING_CODES[digits.slice(0, n)]) return digits.slice(0, n);
  return undefined;
}

function formatIndia(nsn: string): { international: string; national: string; type: string; reason: string } {
  // 6 and 9 are mobile-only; 7 and 8 start both mobile series and landline area codes (79 Ahmedabad, 80 Bengaluru),
  // which only operator range data can tell apart.
  if (/^[6-9]\d{9}$/.test(nsn))
    return {
      international: `+91 ${nsn.slice(0, 5)} ${nsn.slice(5)}`,
      national: `0${nsn.slice(0, 5)} ${nsn.slice(5)}`,
      type: /^[69]/.test(nsn) ? "mobile" : "mobile or landline",
      reason: "",
    };
  if (/^1800\d{6,7}$/.test(nsn))
    return {
      international: `+91 ${nsn.slice(0, 4)} ${nsn.slice(4)}`,
      national: `${nsn.slice(0, 4)} ${nsn.slice(4)}`,
      type: "toll-free",
      reason: "",
    };
  if (/^[1-5]\d{9}$/.test(nsn)) {
    const std = IN_METRO.has(nsn.slice(0, 2)) ? nsn.slice(0, 2) : "";
    const rest = std ? nsn.slice(2) : nsn;
    const grouped = std ? `${std} ${rest.slice(0, 4)} ${rest.slice(4)}` : nsn;
    return { international: `+91 ${grouped}`, national: `0${grouped}`, type: "landline", reason: "" };
  }
  return {
    international: "",
    national: "",
    type: "",
    reason:
      nsn.length !== 10
        ? `Indian numbers have 10 digits after +91; this has ${nsn.length}.`
        : "Indian mobile numbers start with 6, 7, 8 or 9, and landlines with an area code starting 1 to 5.",
  };
}

function parseOne(raw: string, country: Country): Row {
  const row: Row = {
    input: raw,
    valid: false,
    e164: "",
    international: "",
    national: "",
    country: "",
    type: "",
    whatsapp: "",
    reason: "",
  };
  const noExt = raw.replace(/\s*(?:ext\.?|x|#)\s*\d+\s*$/i, "");
  if (/[A-Za-z]/.test(noExt)) {
    row.reason = "Contains letters. Vanity numbers (1-800-FLOWERS) need converting to digits first.";
    return row;
  }
  const plus = /^\s*\+/.test(noExt);
  let digits = noExt.replace(/\D/g, "");
  let cc: string | undefined;
  let nsn: string;
  if (plus || digits.startsWith("00")) {
    if (!plus) digits = digits.slice(2);
    cc = callingCode(digits);
    if (!cc) {
      row.reason = `Country code not recognised from "+${digits.slice(0, 3)}". This tool knows about 60 common codes.`;
      return row;
    }
    nsn = digits.slice(cc.length);
  } else {
    const c = COUNTRIES[country];
    cc = c.cc;
    nsn = digits;
    if (country === "IN" && nsn.length === 12 && nsn.startsWith("91") && /^[6-9]/.test(nsn.slice(2))) nsn = nsn.slice(2);
    else if (c.trunk && nsn.startsWith(c.trunk) && !(country === "IN" && nsn.startsWith("1800"))) {
      const without = nsn.slice(c.trunk.length);
      if (cc === "1" ? without.length === 10 : without.length >= 6) nsn = without;
    }
  }
  row.country = CALLING_CODES[cc] ?? "";
  if (nsn.length < 4) {
    row.reason = "Too short to be a phone number.";
    return row;
  }
  if (cc.length + nsn.length > 15) {
    row.reason = `E.164 numbers have at most 15 digits including the country code; this has ${cc.length + nsn.length}.`;
    return row;
  }
  if (cc === "91") {
    const f = formatIndia(nsn);
    if (f.reason) {
      row.reason = f.reason;
      return row;
    }
    Object.assign(row, { international: f.international, national: f.national, type: f.type });
  } else if (cc === "1") {
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(nsn)) {
      row.reason =
        "North American numbers have 10 digits: a 3-digit area code and a 7-digit number, neither starting with 0 or 1.";
      return row;
    }
    row.international = `+1 ${nsn.slice(0, 3)} ${nsn.slice(3, 6)} ${nsn.slice(6)}`;
    row.national = `(${nsn.slice(0, 3)}) ${nsn.slice(3, 6)}-${nsn.slice(6)}`;
  } else {
    row.international = `+${cc} ${nsn}`;
    row.national = "";
  }
  row.valid = true;
  row.e164 = `+${cc}${nsn}`;
  row.whatsapp = `https://wa.me/${cc}${nsn}`;
  return row;
}

export default defineTool({
  id: "e164-phone-formatter",
  name: "Phone Number to E.164 Formatter",
  short: "Clean up phone numbers into E.164 (+919876543210) one per line, India first.",
  category: "india",
  keywords: [
    "e164 format",
    "phone number formatter",
    "e.164 converter",
    "indian phone number format",
    "+91 format",
    "normalize phone numbers",
    "whatsapp link generator",
    "phone number validation",
  ],
  aliases: ["e164", "phone"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    numbers: z
      .string()
      .describe("Phone numbers, one per line")
      .meta({ widget: "textarea", placeholder: "098765 43210\n+91-80-2345-6789\n(415) 555-2671" }),
    country: z
      .enum(Object.keys(COUNTRIES) as [Country, ...Country[]])
      .default("IN")
      .describe("Country for numbers written without a country code"),
  }),
  output: z.object({
    summary: z.string(),
    e164: z.string().describe("Valid numbers in E.164, one per line"),
    rows: z.array(
      z.object({
        input: z.string(),
        valid: z.boolean(),
        e164: z.string(),
        international: z.string(),
        national: z.string(),
        country: z.string(),
        type: z.string(),
        whatsapp: z.string(),
        reason: z.string(),
      }),
    ),
    warnings: z.array(z.string()),
  }),
  primary: "numbers",
  run({ numbers, country }) {
    const lines = numbers
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length)
      throw new ToolError("empty_input", "Enter at least one phone number.", {
        hint: "One number per line, with or without +91, spaces, dashes or brackets.",
      });
    if (lines.length > 5000)
      throw new ToolError("too_many", `That's ${lines.length} numbers; the limit is 5,000 at a time.`, {
        hint: "Split the list into smaller batches.",
      });
    const rows = lines.map((l) => parseOne(l, country));
    const ok = rows.filter((r) => r.valid);
    const warnings: string[] = [];
    if (rows.some((r) => /\s*(?:ext\.?|x|#)\s*\d+\s*$/i.test(r.input)))
      warnings.push("Extensions were dropped: E.164 has no place for them.");
    const dupes = ok.length - new Set(ok.map((r) => r.e164)).size;
    if (dupes) warnings.push(`${dupes} duplicate number${dupes === 1 ? "" : "s"} after normalising.`);
    warnings.push(
      "This checks structure, not whether a number is in service. Outside India and North America it checks the country code and length only.",
    );
    return {
      summary:
        rows.length === 1
          ? ok.length
            ? `${ok[0]?.e164} · ${ok[0]?.country}${ok[0]?.type ? ` ${ok[0]?.type}` : ""}`
            : `Invalid: ${rows[0]?.reason}`
          : `${ok.length} of ${rows.length} numbers valid`,
      e164: ok.map((r) => r.e164).join("\n"),
      rows,
      warnings,
    };
  },
  examples: [
    {
      name: "Indian mobile, written locally",
      input: { numbers: "098765 43210", country: "IN" },
      expect: {
        summary: "+919876543210 · India mobile",
        e164: "+919876543210",
        rows: [
          {
            input: "098765 43210",
            valid: true,
            e164: "+919876543210",
            international: "+91 98765 43210",
            national: "098765 43210",
            country: "India",
            type: "mobile",
            whatsapp: "https://wa.me/919876543210",
            reason: "",
          },
        ],
        warnings: [
          "This checks structure, not whether a number is in service. Outside India and North America it checks the country code and length only.",
        ],
      },
    },
    {
      name: "A messy list",
      input: { numbers: "+91-11-2345-6789\n91 98765 43210\n+1 (415) 555-2671\n+44 20 7946 0958\n12345", country: "IN" },
      expect: (o: unknown) => {
        const out = o as { e164: string; rows: { valid: boolean }[] };
        return (
          out.e164 === "+911123456789\n+919876543210\n+14155552671\n+442079460958" &&
          out.rows.filter((r) => !r.valid).length === 1
        );
      },
    },
    {
      name: "US numbers",
      input: { numbers: "(415) 555-2671\n1-212-555-0100 ext 12", country: "US" },
      expect: (o: unknown) => (o as { e164: string }).e164 === "+14155552671\n+12125550100",
    },
  ],
  related: ["upi-vpa-validator", "gstin-validator", "indian-number-format", "csv-to-json"],
  seo: {
    title: "E.164 Phone Number Formatter - +91 and international",
    description:
      "Convert phone numbers to E.164 format (+919876543210) in bulk: Indian mobiles and landlines, US and international numbers, with WhatsApp links. Runs locally.",
    intro:
      "Paste phone numbers, one per line, in any format: with or without +91, spaces, dashes, brackets or a leading 0. Get each one in E.164, international and national format, with clear reasons for the ones that don't work. Nothing leaves your browser.",
    body: `## What E.164 is

E.164 is the ITU standard for international phone numbers: a plus sign, the country calling code and the national number, with no spaces or punctuation, at most 15 digits in total. \`+919876543210\` is an Indian mobile number in E.164; \`+14155552671\` is a US number.

Almost every API that sends SMS, WhatsApp messages or OTPs expects E.164: Twilio, MSG91, Gupshup, the WhatsApp Business Platform, Firebase Auth and AWS SNS. Storing numbers in E.164 also makes deduplication work, because \`98765 43210\`, \`+91-98765-43210\` and \`098765 43210\` all become the same string.

## How this tool reads Indian numbers

- **Mobile numbers** are 10 digits starting with 6, 7, 8 or 9. A leading 0 (the trunk prefix), +91, 91 or 0091 is removed, so all of these give \`+919876543210\`.
- **Landlines** are a 2 to 4 digit STD code plus the subscriber number, 10 digits in all. Codes such as 11 (Delhi) and 22 (Mumbai) are grouped as \`+91 22 2345 6789\`.
- **Numbers starting with 7 or 8** are marked "mobile or landline": mobile series and area codes such as 79 (Ahmedabad) and 80 (Bengaluru) share those first digits, and only operator range data can tell them apart. The E.164 form is the same either way.
- **Toll-free** 1800 numbers are kept as written; they generally can't be dialled from outside India.

Numbers from other countries are recognised by their calling code when written with + or 00. North American numbers are checked fully (3-digit area code, 7-digit number); for other countries the tool checks the calling code and overall length.

## Bulk clean-up

The tool handles thousands of numbers at once, which makes it handy for cleaning a CSV column before an import: paste the column, copy the E.164 list, and check the rows marked invalid. Duplicates after normalising are counted, and extensions like "ext 12" are dropped with a warning, since E.164 can't hold them. Each valid number also gets a wa.me link that opens a WhatsApp chat.

## What it doesn't check

It checks structure, not whether a number is assigned, active or on WhatsApp. Full per-country validation needs Google's libphonenumber metadata, which is far larger than this page; for that, use libphonenumber-js in your code, and use this tool for quick checks and clean-up.

## Privacy

Phone numbers are personal data. Everything runs in your browser: nothing is uploaded or stored, and share links are disabled for this tool.`,
    faq: [
      {
        q: "What is the E.164 format for an Indian mobile number?",
        a: "+91 followed by the 10-digit mobile number with no spaces or leading zero: +919876543210.",
      },
      {
        q: "Should I store phone numbers in E.164?",
        a: "Yes. It is unambiguous across countries, it is what SMS and WhatsApp APIs expect, and it makes duplicate detection a simple string comparison. Format numbers for display only when showing them.",
      },
      {
        q: "Does this tool check whether a number exists?",
        a: "No. It checks the number's structure offline. Only a carrier lookup or sending a message or OTP can confirm a number is in service.",
      },
    ],
  },
  since: "2026-12-08",
});
