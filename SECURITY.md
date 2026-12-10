# Security Policy — Aeterna Vault

## Supported Versions

Security fixes are actively maintained on the latest `1.x` release line:

| Version | Supported |
| :--- | :--- |
| `1.8.x` | Yes |
| `1.6.x – 1.7.x` | Security patches via upgrade to latest `1.8.x` |
| `< 1.6.0` | No |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues or pull requests.**

Instead, please report them privately via one of the following channels:
1. **GitHub Private Vulnerability Reporting:** Use the **Security -> Advisories -> Report a vulnerability** button in this repository.
2. **Direct Maintainer Contact:** Email **Koushik Chalasani** at `koushik.ch7@gmail.com` with the subject `[SECURITY] Aeterna Vault — <short summary>`.

Please include:
- Affected version / commit hash
- Clear reproduction steps or proof-of-concept
- Potential impact assessment

### Response Targets
- **Initial acknowledgement:** Within 48 hours
- **Triage & severity assessment:** Within 5 business days
- **Coordinated fix & advisory publication:** Prioritized based on severity

---

## Security Architecture & Verification Resources

- [Security & Cryptographic Architecture](docs/SECURITY.md)
- [OWASP ASVS Level 2 Self-Attestation](docs/OWASP_ASVS_L2_ATTESTATION.md)
- [Security Badges & Trust Certifications To-Do](docs/SECURITY_BADGES_TODO.md)
- [RFC 9116 Security Contact (`/.well-known/security.txt`)](public/.well-known/security.txt)
