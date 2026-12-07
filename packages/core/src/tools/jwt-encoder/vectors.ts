/**
 * External test vectors. Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS = [
  {
    name: "jwt.io default HS256 example",
    source: "https://jwt.io/",
    header: { alg: "HS256", typ: "JWT" },
    payload: { sub: "1234567890", name: "John Doe", iat: 1516239022 },
    secret: "your-256-bit-secret",
    token:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  },
];
