/**
 * Throwaway public keys made with ssh-keygen (OpenSSH, macOS); expected values are what
 * `ssh-keygen -lf key.pub` and `ssh-keygen -E md5 -lf key.pub` printed.
 * Never change an expected value to make a test pass: find the bug.
 */
export const DEMO_KEYS = {
  ed25519: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHS2x08JuRhFvy2poGblSKLjCtkSwKZhpiMGO8IAZCdG asha@laptop",
  rsa: "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCfEeLDCVcGnxEGc/UkoeFyzHmCwtSG65bHocpwNgVwzBypQg9VCA+tfyIYJIdwFrbF2qFhVTucnFJ6zoqkYAvFUkbbgqFQ7leKCpi0IuKjUJ7l+bWDIFni8kajrAyXr3apYQCQEldSaTw7rI9c6Wg+4++73MkZtHsIIPMAykO3TNq3fxBHdc+DR/IlHwePuRz6OBsf048dYccmgaVZFI9BUGfZunz1OiKrZccrGjmUb0AVDIq3sjh/imueLCgWvgnN5RzNPJilMGQJssrPu0cRCgXdZoqkF/CFd6OKw2bvPOcvQfQ1iM25Xiux7yoSPlLVggeDP//pr1C0fK4WlZ46B2k/mbEGEV8xu+WgI97VeR0nQN91XcvBjihyoqtANqSs2ZFQhV2z4S0FKLWPbdu8efx5ypdAlCPYiJMQ9t2CPtcr0AxSDTDUzd3/5vrndaSERg4vSlhO1No2iHiZanRza32NIwuPxw6cHLoYqTY+2q8Xolbu1S3UE4afJeyHHDs= deploy@ci",
  ecdsa:
    "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBA89JVUx/mhckQQhgvpvB1NxIFl8ERf9BgfcMyjThxir9iFyrwSfc53uojy5zAJ/zswurxI68h6G5b59rqK2O4M=",
};

export const VECTORS: { name: string; source: string; key: string; bits: number; sha256: string; md5: string }[] = [
  {
    name: "Ed25519",
    source: "ssh-keygen -lf / -E md5 -lf",
    key: DEMO_KEYS.ed25519,
    bits: 256,
    sha256: "SHA256:o3T0ogUCNOOFiyiUJ0rnWag25M8pO/JpVZLYMZZ8V+I",
    md5: "MD5:1d:b2:21:59:97:f9:b0:c3:46:f2:27:ce:84:fb:4a:d1",
  },
  {
    name: "RSA 3072",
    source: "ssh-keygen -lf / -E md5 -lf",
    key: DEMO_KEYS.rsa,
    bits: 3072,
    sha256: "SHA256:FoafOCWkAp0nFfPpj/Kq1zlmg3Ro2/UAowcGBkKDizk",
    md5: "MD5:c5:23:db:4d:55:55:27:2c:63:f3:17:ac:68:be:41:9e",
  },
  {
    name: "ECDSA P-256",
    source: "ssh-keygen -lf / -E md5 -lf",
    key: DEMO_KEYS.ecdsa,
    bits: 256,
    sha256: "SHA256:CbDysZB14rzAmhxk+N1U1vGAMpG8Fz/C4IcGV+jX2sY",
    md5: "MD5:7a:14:fe:bd:62:f4:b4:52:8f:4f:ed:73:74:24:74:02",
  },
];
