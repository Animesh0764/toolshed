/**
 * External test vectors from the Openwall crypt_blowfish test suite (wrapper.c, "tests" array).
 * Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { source: string; password: string; hash: string }[] = [
  {
    source: "https://www.openwall.com/crypt/",
    password: "U*U",
    hash: "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW",
  },
  {
    source: "https://www.openwall.com/crypt/",
    password: "U*U*",
    hash: "$2a$05$CCCCCCCCCCCCCCCCCCCCC.VGOzA784oUp/Z0DY336zx7pLYAy0lwK",
  },
  {
    source: "https://www.openwall.com/crypt/",
    password: "U*U*U",
    hash: "$2a$05$XXXXXXXXXXXXXXXXXXXXXOAcXxm9kjPGEMsLznoKqmqw7tc8WCx4a",
  },
  {
    source: "https://www.openwall.com/crypt/",
    password: "",
    hash: "$2a$05$CCCCCCCCCCCCCCCCCCCCC.7uG0VCzI2bS7j6ymqJi9CdcdxiRTWNy",
  },
];
