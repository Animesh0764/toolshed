/**
 * CSRs generated with OpenSSL (LibreSSL 3.3.6) for throwaway keys; the expected fields are what
 * `openssl req -noout -text -verify` printed for them. Never change an expected value to make a test pass: find the bug.
 *
 * openssl req -new -newkey rsa:2048 -nodes -subj "/C=IN/ST=Karnataka/L=Bengaluru/O=Toolshed Demo/CN=api.example.com" \
 *   -addext "subjectAltName=DNS:api.example.com,DNS:www.example.com,IP:10.0.0.5"
 * openssl ecparam -name prime256v1 -genkey -noout | openssl req -new -key /dev/stdin -subj "/CN=shop.example.in/O=Demo" \
 *   -addext "subjectAltName=DNS:shop.example.in"
 */
export const DEMO_CSR = {
  rsa: `-----BEGIN CERTIFICATE REQUEST-----
MIIC8DCCAdgCAQAwZzELMAkGA1UEBhMCSU4xEjAQBgNVBAgMCUthcm5hdGFrYTES
MBAGA1UEBwwJQmVuZ2FsdXJ1MRYwFAYDVQQKDA1Ub29sc2hlZCBEZW1vMRgwFgYD
VQQDDA9hcGkuZXhhbXBsZS5jb20wggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEK
AoIBAQCskXF68pYm79XJuqQ/CnWr/vwImEkwaeC5Sk6Gg56b3nEUJeqBDoVPu3yz
Jqzdoq3unllcnvfHPmRV0XoktgdRnQg5RAJlVnD9Of6BcRKNACw+3Alc0svwfv9X
sTIq26Q3GnBDqh02Lc5eXWGtj562ZLlutc/hnnlsOQrwR6M5DeMCYOmIaasvwDJI
ZTKXyt/C6tgJFczm36Uj+DzVKmNxKlUvgPfSR0tGHsF9SD1UoePa7SKNHTKDb7+B
37gvV8jfV5WJJoeFamqR3SnYQdPb1jJMrA+eQO6dVcAGK2iWiOBDZOGfx5oMWLQU
LVvOVQwFDS8NzlGrMmAqNqwZ50AJAgMBAAGgRDBCBgkqhkiG9w0BCQ4xNTAzMDEG
A1UdEQQqMCiCD2FwaS5leGFtcGxlLmNvbYIPd3d3LmV4YW1wbGUuY29thwQKAAAF
MA0GCSqGSIb3DQEBCwUAA4IBAQALh0FNgJYKRPwm+k6/Fvdett/PQcGGS5KFhRsE
pVcmIag+lJktdmZQpIUUuCBnnx+IUU8AQx2siyWVMLEK1Nfs3ZOvVEA9uxtGX2iE
qtJTNCxSz92OLv7j9dw54aSYMP7h+go91Qk4rAtQxRhkolyulV/Hq4zzkkk04XgV
Z58xU88Qe+ie9ZrzchInX6LSC/W8caVI30x0LKT0Y/rDwjT9ByaX/oVQb60fQae8
8iEZmnau0gtT3qqi1NwwrC7b1y1zLfDbQTnYzzIn6K/3FlDxccA4kV8TTcRoWbMG
ZzGNpZ96HQaofYC8i/BqLu/v2zHWZGLsv15L5y13jBuKcb8O
-----END CERTIFICATE REQUEST-----`,
  ec: `-----BEGIN CERTIFICATE REQUEST-----
MIIBETCBuAIBADApMRgwFgYDVQQDDA9zaG9wLmV4YW1wbGUuaW4xDTALBgNVBAoM
BERlbW8wWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQ9zobSMGnaNxgduTxDjQjk
KJHGGiMaYxjpZ09BU0ibYTzbsOgMAevUEJnCpFAk98ukwvUeVu0fc4PCeZRcunV3
oC0wKwYJKoZIhvcNAQkOMR4wHDAaBgNVHREEEzARgg9zaG9wLmV4YW1wbGUuaW4w
CgYIKoZIzj0EAwIDSAAwRQIhAKxlxa5POapM63G9+4s9gKrIz6Ez/z0ilOSjMq8h
i4HoAiBMwO8fhOVwwvsWMDXT0JkP6Ji0MSa1sb+pcjgTyh6O2g==
-----END CERTIFICATE REQUEST-----`,
};

export const VECTORS: {
  name: string;
  source: string;
  csr: string;
  expected: { subject: string; sans: string[]; publicKey: string; signatureAlgorithm: string; signatureValid: boolean };
}[] = [
  {
    name: "OpenSSL RSA 2048 CSR",
    source: "openssl req -noout -text -verify",
    csr: DEMO_CSR.rsa,
    expected: {
      subject: "C=IN, ST=Karnataka, L=Bengaluru, O=Toolshed Demo, CN=api.example.com",
      sans: ["DNS:api.example.com", "DNS:www.example.com", "IP:10.0.0.5"],
      publicKey: "RSA 2048-bit",
      signatureAlgorithm: "sha256WithRSAEncryption",
      signatureValid: true,
    },
  },
  {
    name: "OpenSSL ECDSA P-256 CSR",
    source: "openssl req -noout -text -verify",
    csr: DEMO_CSR.ec,
    expected: {
      subject: "CN=shop.example.in, O=Demo",
      sans: ["DNS:shop.example.in"],
      publicKey: "ECDSA P-256",
      signatureAlgorithm: "ecdsa-with-SHA256",
      signatureValid: true,
    },
  },
];
