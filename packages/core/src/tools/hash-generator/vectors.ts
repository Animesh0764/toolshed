/**
 * External test vectors, copied verbatim from the cited source.
 * Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; algorithm: string; input: string; expected: string }[] = [
  {
    name: 'RFC 1321 A.5: MD5("")',
    source: "https://www.rfc-editor.org/rfc/rfc1321#appendix-A.5",
    algorithm: "md5",
    input: "",
    expected: "d41d8cd98f00b204e9800998ecf8427e",
  },
  {
    name: 'RFC 1321 A.5: MD5("abc")',
    source: "https://www.rfc-editor.org/rfc/rfc1321#appendix-A.5",
    algorithm: "md5",
    input: "abc",
    expected: "900150983cd24fb0d6963f7d28e17f72",
  },
  {
    name: 'FIPS 180 SHA-1("abc")',
    source: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values",
    algorithm: "sha1",
    input: "abc",
    expected: "a9993e364706816aba3e25717850c26c9cd0d89d",
  },
  {
    name: 'FIPS 180 SHA-256("abc")',
    source: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values",
    algorithm: "sha256",
    input: "abc",
    expected: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  },
  {
    name: 'FIPS 180 SHA-384("abc")',
    source: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values",
    algorithm: "sha384",
    input: "abc",
    expected: "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
  },
  {
    name: 'FIPS 180 SHA-512("abc")',
    source: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values",
    algorithm: "sha512",
    input: "abc",
    expected:
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
  },
  {
    name: 'FIPS 202 SHA3-256("abc")',
    source: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values",
    algorithm: "sha3-256",
    input: "abc",
    expected: "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
  },
  {
    name: 'Ethereum Keccak-256("") (the empty code hash)',
    source: "https://ethereum.github.io/yellowpaper/paper.pdf",
    algorithm: "keccak-256",
    input: "",
    expected: "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
  },
];
