/**
 * External vectors. Never change an expected value to make a test pass: find the bug.
 * - RFC 7638 §3.1: thumbprint of the RFC 7517 Appendix A.1 RSA key.
 * - Throwaway keys made with OpenSSL (LibreSSL 3.3.6); the public PEMs are what
 *   `openssl ec -pubout` / `openssl rsa -pubout` printed for the private keys.
 */
export const DEMO_KEYS = {
  rfc7517Rsa: JSON.stringify(
    {
      kty: "RSA",
      n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
      e: "AQAB",
      alg: "RS256",
      kid: "2011-04-29",
    },
    null,
    2,
  ),
  ecSec1: `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEINBYQdyFDsDjRGiKap0AQfwmrDfFvg9E7oqwNtVvS4wUoAoGCCqGSM49
AwEHoUQDQgAEkvDXiQo/2vF8NWorEaz0GZTkxSRSDdth2NhGxMW/0beOzic4HuvL
nAMcQKkyiJP5AbAD762qCMGzqrLZK+eB7g==
-----END EC PRIVATE KEY-----`,
  ecPkcs8: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg0FhB3IUOwONEaIpq
nQBB/CasN8W+D0TuirA21W9LjBShRANCAASS8NeJCj/a8Xw1aisRrPQZlOTFJFIN
22HY2EbExb/Rt47OJzge68ucAxxAqTKIk/kBsAPvraoIwbOqstkr54Hu
-----END PRIVATE KEY-----`,
  ecPublic: `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEkvDXiQo/2vF8NWorEaz0GZTkxSRS
Ddth2NhGxMW/0beOzic4HuvLnAMcQKkyiJP5AbAD762qCMGzqrLZK+eB7g==
-----END PUBLIC KEY-----`,
  rsaPkcs1Private: `-----BEGIN RSA PRIVATE KEY-----
MIICXQIBAAKBgQC7L4ezMrgJSA1WkdVzv5bhsMIyGcAfPmCAFFb9BJGL4X3Px5aM
ZdBJ+1yrH+9WuXf6gpbIri6dn9g17YENfw+duOQDrrCRfb+iOCsc+fwWWEnOMvSO
2kTmEFfJFRKP28TB77IcQihk8dohD0R8bvPdyvdEbIiMShsvEyX+C8YK6QIDAQAB
AoGBALgAQt5uDuZgw2vDsxUy0fhMrrhdA7Qytt1wIQpagVAFeozS3zRnqNXwlulI
XRbc/glscRgX0I71X62zJ9bCfe+YL4h0tqE89YfJCPq5+HFb+TJKqiIekSWSqUPU
E92ixSGLXHK59W3F8p8dj4uZbIkic68/OveB0qnc/XfoRQ0BAkEA3qoXvcBoUPRw
zZ4dqmaoWw0wlenvjg33EaJSFs2uOdpPBWJXKRgt4/YuR04BaopuRCsWPUvFE8RE
BlRjPFhTUQJBANc1qskp/uU4+mid0Lvz1XcaXlHAkkbaVei9BWKNlESft2XTQSyU
/yEnYSYNQPTJTiaSohCVKxxDReBm/fs9aBkCQAi31DIjxHHXAEusszCm0FSwUYSt
IioHtfLEzj4CU54ERC/Lx+nd/n38d5dnIHsRbHvSzA4eV1sMxjURPMlyE+ECQBCx
BeUCT9XBfJJ+owDg4Y6SSfx3PiEmsAEUIAXLy1MjPBs2rlhh2gPdRQipgH872cbe
GpnEqApSIWpNMqe41IkCQQCc331J6cVwOnhA+edrd1bCReCBxfBY6568II455o1+
ypBUKjbBjCR883oKkclwt0bGcxHBRDOTb5z07HscsPvI
-----END RSA PRIVATE KEY-----`,
  rsaPkcs1Public: `-----BEGIN RSA PUBLIC KEY-----
MIGJAoGBALsvh7MyuAlIDVaR1XO/luGwwjIZwB8+YIAUVv0EkYvhfc/Hloxl0En7
XKsf71a5d/qClsiuLp2f2DXtgQ1/D5245AOusJF9v6I4Kxz5/BZYSc4y9I7aROYQ
V8kVEo/bxMHvshxCKGTx2iEPRHxu893K90RsiIxKGy8TJf4LxgrpAgMBAAE=
-----END RSA PUBLIC KEY-----`,
  rsaPublic: `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7L4ezMrgJSA1WkdVzv5bhsMIy
GcAfPmCAFFb9BJGL4X3Px5aMZdBJ+1yrH+9WuXf6gpbIri6dn9g17YENfw+duOQD
rrCRfb+iOCsc+fwWWEnOMvSO2kTmEFfJFRKP28TB77IcQihk8dohD0R8bvPdyvdE
bIiMShsvEyX+C8YK6QIDAQAB
-----END PUBLIC KEY-----`,
};

export const VECTORS: { name: string; source: string; input: string; expectedPublicPem?: string; expectedKid?: string }[] = [
  {
    name: "RFC 7638 §3.1 thumbprint",
    source: "https://www.rfc-editor.org/rfc/rfc7638#section-3.1",
    input: DEMO_KEYS.rfc7517Rsa,
    expectedKid: "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs",
  },
  {
    name: "SEC1 EC private → openssl ec -pubout",
    source: "openssl ec -pubout",
    input: DEMO_KEYS.ecSec1,
    expectedPublicPem: DEMO_KEYS.ecPublic,
  },
  {
    name: "PKCS#8 EC private → openssl ec -pubout",
    source: "openssl pkcs8 -topk8",
    input: DEMO_KEYS.ecPkcs8,
    expectedPublicPem: DEMO_KEYS.ecPublic,
  },
  {
    name: "PKCS#1 RSA private → openssl rsa -pubout",
    source: "openssl rsa -pubout",
    input: DEMO_KEYS.rsaPkcs1Private,
    expectedPublicPem: DEMO_KEYS.rsaPublic,
  },
  {
    name: "PKCS#1 RSA public → SPKI",
    source: "openssl rsa -RSAPublicKey_out",
    input: DEMO_KEYS.rsaPkcs1Public,
    expectedPublicPem: DEMO_KEYS.rsaPublic,
  },
];
