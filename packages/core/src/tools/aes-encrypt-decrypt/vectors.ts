/**
 * External vectors. Never change an expected value to make a test pass: find the bug.
 */
export const GCM_VECTORS = [
  {
    // McGrew & Viega, "The Galois/Counter Mode of Operation", Test Case 3 (AES-128, no AAD).
    name: "GCM spec test case 3",
    source: "https://csrc.nist.rip/groups/ST/toolkit/BCM/documents/proposedmodes/gcm/gcm-spec.pdf",
    key: "feffe9928665731c6d6a8f9467308308",
    iv: "cafebabefacedbaddecaf888",
    plaintext:
      "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b391aafd255",
    ciphertext:
      "42831ec2217774244b7221b784d0d49ce3aa212f2c02a4e035c17e2329aca12e21d514b25466931c7d8f6a5aac84aa051ba30b396a0aac973d58e091473f5985",
    tag: "4d5c2af327cd64a62cf35abd2ba6fab4",
  },
];

export const CBC_VECTORS = [
  {
    // NIST SP 800-38A F.2.5, CBC-AES256.Encrypt, first block.
    name: "SP 800-38A F.2.5 block 1",
    source: "https://csrc.nist.gov/pubs/sp/800/38/a/final",
    key: "603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4",
    iv: "000102030405060708090a0b0c0d0e0f",
    plaintext: "6bc1bee22e409f96e93d7e117393172a",
    ciphertextFirstBlock: "f58c4c04d6e5f1ba779eabfb5f7bfbd6",
  },
];

export const OPENSSL_VECTORS = [
  {
    // printf 'Hello from Toolshed' | openssl enc -aes-256-cbc -pbkdf2 -iter 10000 -md sha256 -S 0102030405060708 -pass pass:correct-horse -a
    name: "openssl enc -aes-256-cbc -pbkdf2 (LibreSSL 3.3.6)",
    source: "openssl-enc(1)",
    passphrase: "correct-horse",
    iterations: 10000,
    ciphertext: "U2FsdGVkX18BAgMEBQYHCCKzBCUCYM+z0oPk9EkmK8WWn4ArzvKyGtVm4MbFUWlY",
    plaintext: "Hello from Toolshed",
  },
];
