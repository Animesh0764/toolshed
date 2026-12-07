/**
 * External test vectors, copied verbatim from the cited RFCs. Keys and data are hex unless noted.
 * Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; algorithm: string; keyHex: string; dataHex: string; expected: string }[] = [
  {
    name: "RFC 4231 Test Case 1, HMAC-SHA-256",
    source: "https://www.rfc-editor.org/rfc/rfc4231#section-4.2",
    algorithm: "sha256",
    keyHex: "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    dataHex: "4869205468657265", // "Hi There"
    expected: "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
  },
  {
    name: "RFC 4231 Test Case 2, HMAC-SHA-256",
    source: "https://www.rfc-editor.org/rfc/rfc4231#section-4.3",
    algorithm: "sha256",
    keyHex: "4a656665", // "Jefe"
    dataHex: "7768617420646f2079612077616e7420666f72206e6f7468696e673f", // "what do ya want for nothing?"
    expected: "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
  },
  {
    name: "RFC 4231 Test Case 2, HMAC-SHA-512",
    source: "https://www.rfc-editor.org/rfc/rfc4231#section-4.3",
    algorithm: "sha512",
    keyHex: "4a656665",
    dataHex: "7768617420646f2079612077616e7420666f72206e6f7468696e673f",
    expected:
      "164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737",
  },
  {
    name: "RFC 2202 Test Case 1, HMAC-SHA-1",
    source: "https://www.rfc-editor.org/rfc/rfc2202#section-3",
    algorithm: "sha1",
    keyHex: "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    dataHex: "4869205468657265",
    expected: "b617318655057264e28bc0b6fb378c8ef146be00",
  },
  {
    name: "RFC 2202 Test Case 2, HMAC-MD5",
    source: "https://www.rfc-editor.org/rfc/rfc2202#section-2",
    algorithm: "md5",
    keyHex: "4a656665",
    dataHex: "7768617420646f2079612077616e7420666f72206e6f7468696e673f",
    expected: "750c783e6ab0b503eaa86e310a5db738",
  },
];
