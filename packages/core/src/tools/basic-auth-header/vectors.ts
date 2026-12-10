/**
 * Test vectors from RFC 7617. Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; username: string; password: string; header: string }[] = [
  {
    name: "RFC 7617 §2 example",
    source: "https://www.rfc-editor.org/rfc/rfc7617#section-2",
    username: "Aladdin",
    password: "open sesame",
    header: "Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
  },
  {
    name: "RFC 7617 §2.1 UTF-8 example",
    source: "https://www.rfc-editor.org/rfc/rfc7617#section-2.1",
    username: "test",
    password: "123£",
    header: "Basic dGVzdDoxMjPCow==",
  },
];
