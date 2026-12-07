/**
 * RFC 6238 Appendix B test vectors (8 digits, 30 s period). Seeds are ASCII.
 * Never change an expected value to make a test pass: find the bug.
 */
export const SEEDS = {
  sha1: "12345678901234567890",
  sha256: "12345678901234567890123456789012",
  sha512: "1234567890123456789012345678901234567890123456789012345678901234",
} as const;

export const VECTORS: { source: string; time: number; sha1: string; sha256: string; sha512: string }[] = [
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 59,
    sha1: "94287082",
    sha256: "46119246",
    sha512: "90693936",
  },
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 1111111109,
    sha1: "07081804",
    sha256: "68084774",
    sha512: "25091201",
  },
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 1111111111,
    sha1: "14050471",
    sha256: "67062674",
    sha512: "99943326",
  },
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 1234567890,
    sha1: "89005924",
    sha256: "91819424",
    sha512: "93441116",
  },
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 2000000000,
    sha1: "69279037",
    sha256: "90698825",
    sha512: "38618901",
  },
  {
    source: "https://www.rfc-editor.org/rfc/rfc6238#appendix-B",
    time: 20000000000,
    sha1: "65353130",
    sha256: "77737706",
    sha512: "47863826",
  },
];
