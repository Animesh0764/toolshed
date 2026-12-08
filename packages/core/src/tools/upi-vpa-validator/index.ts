import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { UPI_HANDLES, VPA_RE } from "../../lib/upi";

const LIMIT_NOTE =
  "A valid format doesn't prove the UPI ID exists. Only a UPI app or a payment provider's verify-VPA API can confirm it and show the registered name.";

export default defineTool({
  id: "upi-vpa-validator",
  name: "UPI ID Validator",
  short: "Check a UPI ID's format and see which app and bank issued its handle, offline.",
  category: "india",
  keywords: [
    "upi id validator",
    "vpa validation",
    "check upi id",
    "upi id format",
    "upi handle list",
    "ybl upi",
    "okicici upi",
    "upi regex",
  ],
  aliases: ["vpa", "upi-id"],
  runtime: "pure",
  input: z.object({
    vpa: z.string().describe("UPI ID (VPA), such as name@okicici").meta({ widget: "text", placeholder: "asha.rao@okhdfcbank" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Format is valid (not proof the ID exists)"),
    vpa: z.string(),
    localPart: z.string(),
    handle: z.string(),
    app: z.string().nullable(),
    bank: z.string().nullable(),
    mobileNumberId: z.boolean().describe("The part before @ is a 10-digit Indian mobile number"),
    regex: z.string(),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "vpa",
  run({ vpa: raw }) {
    const vpa = raw.trim().replace(/^upi:\/\/pay\?.*?\bpa=([^&]+).*$/i, (_, pa: string) => decodeURIComponent(pa));
    if (!vpa)
      throw new ToolError("empty_input", "Enter a UPI ID.", {
        hint: "A UPI ID looks like name@handle, for example asha.rao@okhdfcbank or 9876543210@ybl.",
      });
    const reasons: string[] = [];
    const warnings: string[] = [];
    const at = vpa.split("@");
    if (at.length !== 2)
      reasons.push(at.length === 1 ? "A UPI ID needs exactly one @, as in name@handle." : "A UPI ID has exactly one @.");
    const localPart = (at[0] ?? "").trim();
    const handleRaw = at.length === 2 ? (at[1] ?? "").trim() : "";
    const handle = handleRaw.toLowerCase();
    if (at.length === 2) {
      if (localPart.length < 2) reasons.push("The part before @ needs at least 2 characters.");
      if (/[^A-Za-z0-9._-]/.test(localPart))
        reasons.push(
          `The part before @ can only use letters, digits, dot, hyphen and underscore; found "${localPart.match(/[^A-Za-z0-9._-]/)?.[0]}".`,
        );
      if (!handle) reasons.push("The handle after @ is missing.");
      else if (!/^[a-z][a-z0-9.-]{1,63}$/.test(handle))
        reasons.push("The handle after @ must start with a letter and use only letters, digits, dot and hyphen.");
    }
    if (reasons.length === 0 && !VPA_RE.test(vpa)) reasons.push("This doesn't match the UPI ID format name@handle.");
    if (vpa !== vpa.toLowerCase()) warnings.push("UPI IDs are case-insensitive; apps show them in lowercase.");

    const known = UPI_HANDLES[handle];
    if (handle && !known && reasons.length === 0)
      warnings.push(
        `@${handle} isn't in this tool's list of common handles. It may still be valid: NPCI has registered hundreds of bank and app handles.`,
      );
    const digits = localPart.replace(/^\+?91/, "");
    const mobileNumberId = /^[6-9]\d{9}$/.test(digits);
    if (mobileNumberId)
      warnings.push(
        "This UPI ID is a mobile number, so anyone you share it with learns the number. Most apps let you create a name-based ID instead.",
      );
    warnings.push(LIMIT_NOTE);
    const valid = reasons.length === 0;
    const owner = known ? `${known.app} via ${known.bank}` : "unknown handle";
    return {
      summary: valid ? `Valid UPI ID format · ${owner}` : `Invalid UPI ID: ${reasons[0]}`,
      valid,
      vpa: vpa.toLowerCase(),
      localPart,
      handle,
      app: known?.app ?? null,
      bank: known?.bank ?? null,
      mobileNumberId,
      regex: VPA_RE.source,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Google Pay ID",
      input: { vpa: "asha.rao@okhdfcbank" },
      expect: {
        summary: "Valid UPI ID format · Google Pay via HDFC Bank",
        valid: true,
        vpa: "asha.rao@okhdfcbank",
        localPart: "asha.rao",
        handle: "okhdfcbank",
        app: "Google Pay",
        bank: "HDFC Bank",
        mobileNumberId: false,
        regex: VPA_RE.source,
        reasons: [],
        warnings: [LIMIT_NOTE],
      },
    },
    {
      name: "Mobile number on PhonePe",
      input: { vpa: "9876543210@ybl" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; app: string; mobileNumberId: boolean };
        return out.valid && out.app === "PhonePe" && out.mobileNumberId;
      },
    },
    {
      name: "Missing handle",
      input: { vpa: "asha.rao@" },
      expect: (o: unknown) => (o as { valid: boolean }).valid === false,
    },
  ],
  related: ["upi-link-generator", "ifsc-lookup", "pan-validator", "gstin-validator"],
  seo: {
    title: "UPI ID Validator - check a VPA and find its bank",
    description:
      "Check a UPI ID (VPA) format and see which app and bank issued its handle: @okicici, @ybl, @paytm, @axl and more. Runs in your browser; nothing is sent.",
    intro:
      "Paste a UPI ID to check its format and see which app and partner bank issued the handle after the @. Everything runs in your browser, and nothing is looked up online.",
    body: `## What a UPI ID is

A UPI ID, also called a VPA (Virtual Payment Address), is the address you pay or get paid at on UPI. It has two parts separated by an @:

- **The name part**, chosen by the user or generated by the app: \`asha.rao\`, \`ashastores\` or a mobile number such as \`9876543210\`. It can use letters, digits, dots, hyphens and underscores.
- **The handle**, which identifies the app or bank that issued the ID: \`okhdfcbank\`, \`ybl\`, \`paytm\`, \`sbi\`.

Payments are routed by the handle: the payer's app sends the request through NPCI to the bank behind the handle, which maps the ID to an account.

## Which app and bank a handle belongs to

Third-party apps don't hold your money; they issue UPI IDs through partner banks, so one app can have several handles:

| Handle | App | Partner bank |
| --- | --- | --- |
| @okaxis, @okhdfcbank, @okicici, @oksbi | Google Pay | Axis, HDFC, ICICI, SBI |
| @ybl, @ibl, @axl | PhonePe | Yes Bank, ICICI, Axis |
| @ptyes, @ptaxis, @pthdfc, @ptsbi | Paytm | Yes Bank, Axis, HDFC, SBI |
| @apl, @yapl, @rapl | Amazon Pay | Axis, Yes Bank, RBL |
| @upi | BHIM | NPCI |

Bank apps use their own handles, such as @sbi, @icici, @hdfcbank, @axisbank and @kotak. The tool recognises about thirty common handles; an unrecognised handle is reported as unknown, not invalid, because NPCI has registered hundreds.

## What this tool can't tell you

The format check can't confirm that the ID exists or whose it is. To verify an ID before paying out, use your payment provider's "validate VPA" API (Razorpay, Cashfree and others offer one), which returns the registered name, or ask the payee to send a small test request from their app.

## Privacy

UPI IDs built from mobile numbers reveal the number to everyone who sees them; the tool flags these. Validation runs entirely in your browser. Nothing is logged or sent, and the page makes no network requests.

## For developers

A practical format check is \`^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$\`. Normalise IDs to lowercase before storing or comparing them, since UPI treats them case-insensitively. To build a payment link or QR code from a validated ID, use the UPI link generator.`,
    faq: [
      {
        q: "How do I know which bank a UPI ID belongs to?",
        a: "Look at the handle after the @. Bank apps use their own (such as @sbi or @hdfcbank); apps like Google Pay, PhonePe and Paytm use handles tied to partner banks, for example @okicici is Google Pay through ICICI Bank and @ybl is PhonePe through Yes Bank.",
      },
      {
        q: "Can this tool check that a UPI ID exists?",
        a: "No. It checks the format offline. Only a UPI app or a payment provider's VPA verification API can confirm the ID is active and show the account holder's name.",
      },
      {
        q: "Are UPI IDs case-sensitive?",
        a: "No. ASHA@OKICICI and asha@okicici are the same ID. Store and compare them in lowercase.",
      },
    ],
  },
  since: "2026-12-08",
});
