/** UPI ID (VPA): handle@provider. Letters, digits, dot, hyphen and underscore before the @. */
export const VPA_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;

export interface UpiHandle {
  app: string;
  bank: string;
}

/**
 * Well-known UPI handles (the part after @) and who issues them. Not exhaustive: NPCI lists hundreds of
 * bank and third-party handles. Third-party apps issue IDs through partner banks, which is why one app has several.
 */
export const UPI_HANDLES: Record<string, UpiHandle> = {
  okaxis: { app: "Google Pay", bank: "Axis Bank" },
  okhdfcbank: { app: "Google Pay", bank: "HDFC Bank" },
  okicici: { app: "Google Pay", bank: "ICICI Bank" },
  oksbi: { app: "Google Pay", bank: "State Bank of India" },
  ybl: { app: "PhonePe", bank: "Yes Bank" },
  ibl: { app: "PhonePe", bank: "ICICI Bank" },
  axl: { app: "PhonePe", bank: "Axis Bank" },
  paytm: { app: "Paytm", bank: "Paytm Payments Bank (older IDs)" },
  ptyes: { app: "Paytm", bank: "Yes Bank" },
  ptaxis: { app: "Paytm", bank: "Axis Bank" },
  pthdfc: { app: "Paytm", bank: "HDFC Bank" },
  ptsbi: { app: "Paytm", bank: "State Bank of India" },
  apl: { app: "Amazon Pay", bank: "Axis Bank" },
  yapl: { app: "Amazon Pay", bank: "Yes Bank" },
  rapl: { app: "Amazon Pay", bank: "RBL Bank" },
  waicici: { app: "WhatsApp", bank: "ICICI Bank" },
  waaxis: { app: "WhatsApp", bank: "Axis Bank" },
  wahdfcbank: { app: "WhatsApp", bank: "HDFC Bank" },
  wasbi: { app: "WhatsApp", bank: "State Bank of India" },
  upi: { app: "BHIM", bank: "NPCI (BHIM app)" },
  freecharge: { app: "Freecharge", bank: "Axis Bank" },
  ikwik: { app: "MobiKwik", bank: "MobiKwik partner bank" },
  sbi: { app: "SBI (YONO / BHIM SBI Pay)", bank: "State Bank of India" },
  icici: { app: "ICICI Bank (iMobile)", bank: "ICICI Bank" },
  hdfcbank: { app: "HDFC Bank", bank: "HDFC Bank" },
  axisbank: { app: "Axis Bank", bank: "Axis Bank" },
  kotak: { app: "Kotak Mahindra Bank", bank: "Kotak Mahindra Bank" },
  pnb: { app: "Punjab National Bank", bank: "Punjab National Bank" },
  barodampay: { app: "Bank of Baroda", bank: "Bank of Baroda" },
  idfcbank: { app: "IDFC FIRST Bank", bank: "IDFC FIRST Bank" },
};
