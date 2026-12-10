# Security Badges & Trust Certifications — Actionable To-Do Guide

This checklist walks you step-by-step through earning **100% free, publicly verifiable security badges, live scan grades, and trust attestations** for **Aeterna Vault** once the repository is public on GitHub and deployed to your production domain.

> **Why these matter:** For a digital legacy vault, users trust **verifiable transparency** far more than marketing claims. Every item below links directly to an independent third-party verifier that users can click and confirm themselves at **$0 cost**.

---

## Checklist Overview

- [ ] **Badge 1:** OpenSSF Best Practices Badge (Linux Foundation — Free; repo prerequisites `SECURITY.md`, CI tests, `LICENSE`, and `NOTICE` are now pre-configured!)
- [x] **Badge 2:** OWASP ASVS Level 2 Self-Attestation (`docs/OWASP_ASVS_L2_ATTESTATION.md` published and verified)
- [ ] **Badge 3:** Let's Encrypt TLS + Qualys SSL Labs `A+` Grade (Free — run after deploying to your production domain)
- [ ] **Badge 4:** Mozilla HTTP Observatory `A+` & SecurityHeaders.com `A+` (Free — run after deploying with `NODE_ENV=production`)
- [x] **Badge 5:** GitHub Security Suite pre-configured (`.github/workflows/ci-security.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`, root `SECURITY.md`, live `/.well-known/security.txt`)
- [x] **Badge 6:** Signed Releases & Sigstore Build Provenance pre-configured (`.github/workflows/release-provenance.yml` triggers automatically on `git tag v1.8.0 && git push --tags`)
- [ ] **Trust Layer 7:** Cloud Infrastructure Compliance Inheritance (Oracle Cloud OCI & Google Cloud / Firebase — Included)
- [ ] **Future Commercial Milestone (Paid):** Independent CREST Penetration Test / SOC 2 Type II / ISO 27001

---

## 1. OpenSSF Best Practices Badge (Linux Foundation — Free)

The Open Source Security Foundation (OpenSSF) Best Practices Badge is one of the highest-trust free badges available for public security software.

### Step-by-Step Instructions
1. Ensure your GitHub repository is **public** and includes:
   - `README.md`, `LICENSE`, `CHANGELOG.md`, `CONTRIBUTING.md`, `docs/SECURITY.md` (already included).
   - A root `SECURITY.md` or `.github/SECURITY.md` pointing to your private vulnerability reporting email (`koushik.ch7@gmail.com`) and GitHub Security Advisories.
   - Automated unit test suite (`npm test` — 46 passing tests already included) wired into GitHub Actions CI.
2. Visit **[https://www.bestpractices.coreinfrastructure.org/](https://www.bestpractices.coreinfrastructure.org/)** and sign in with your GitHub account.
3. Click **Get Your Badge Now** and enter your GitHub repository URL.
4. Complete the **Passing** criteria questionnaire (~66 items across Basics, Change Control, Reporting, Quality, Security, Analysis):
   - *Cryptography:* Reference WebCrypto `PBKDF2-SHA256` (600,000 iterations), `AES-256-GCM`, `RSA-OAEP-2048`, and TLS 1.2/1.3 DB transport (`docs/SECURITY.md`).
   - *Automated Testing & Static Analysis:* Reference `npm test`, `tsc --noEmit`, and GitHub CodeQL.
   - *Vulnerability Disclosure:* Reference GitHub Private Vulnerability Reporting and `SECURITY.md`.
5. Once 100% of **Passing** criteria are checked, your public badge is issued immediately. You can later progress to **Silver** and **Gold**.

### Badge Snippet (add to `README.md` once issued)
```markdown
[![OpenSSF Best Practices](https://www.bestpractices.coreinfrastructure.org/projects/YOUR_PROJECT_ID/badge)](https://www.bestpractices.coreinfrastructure.org/projects/YOUR_PROJECT_ID)
```

---

## 2. OWASP ASVS Level 2 Self-Attestation (Free)

The **OWASP Application Security Verification Standard (ASVS)** Level 2 is the gold-standard benchmark for applications handling sensitive personal, financial, or estate records.

### Step-by-Step Instructions
1. Download the official OWASP ASVS checklist spreadsheet from **[https://owasp.org/www-project-application-security-verification-standard/](https://owasp.org/www-project-application-security-verification-standard/)**.
2. Map each Level 2 control category to Aeterna Vault's verified implementation:
   - **V2 Authentication:** Firebase ID Token verification (`src/middleware/auth.ts`), memory-only token storage (`AuthContext.tsx`), constant-time verifier check (`constantTimeEqual`).
   - **V4 Access Control:** Strict tenant isolation (`owner_uid = req.user.uid`) across all 11 tables; permanent one-time setup sealing (`.aeterna-setup.lock`).
   - **V5 Validation & Encoding:** `validateVaultStatePayload`, `validateEntityId`, `validateBase64Payload`, parameterized SQL (`?` placeholders / Drizzle ORM), `multipleStatements: false`, safe preview MIME allowlist.
   - **V6 Stored Cryptography:** Zero-knowledge client-side `AES-256-GCM` with unique 12-byte IV per record, `PBKDF2-SHA256` (600k), `RSA-OAEP-2048`, Shamir `GF(2^8)`.
   - **V7 Error Handling & Logging:** Redacted JSON error middleware (`server.ts`), tamper-evident SHA-256 hash-chained audit logs.
   - **V14 Configuration:** Strict CSP, HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`.
3. Save the completed attestation table as `docs/OWASP_ASVS_L2_ATTESTATION.md` with the version tag and review date, and re-verify on each major release.

---

## 3. Let's Encrypt TLS + Qualys SSL Labs `A+` Grade (Free)

### Step-by-Step Instructions
1. Deploy Aeterna Vault behind a TLS-terminating reverse proxy (**Nginx**, **Caddy**, or **Cloudflare / Google Cloud Load Balancer**).
2. Provision a free automated TLS certificate using **Let's Encrypt** (`certbot` or automatic HTTPS in Caddy).
3. Enforce strong TLS settings on your reverse proxy:
   - Enable **TLS 1.2 and TLS 1.3 only** (disable SSLv3, TLS 1.0, TLS 1.1).
   - Ensure `X-Forwarded-Proto: https` is forwarded so `server.ts` automatically emits:
     `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - Optional: Submit your domain to **[https://hstspreload.org/](https://hstspreload.org/)** once HTTPS is permanent.
4. Run a free public test at **[https://www.ssllabs.com/ssltest/](https://www.ssllabs.com/ssltest/)** against your production domain.
5. Verify you receive an **`A+`** grade and link the live report on your website/README.

---

## 4. Mozilla HTTP Observatory & SecurityHeaders.com `A+` (Free)

Aeterna Vault's `server.ts` already sets production `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy`.

### Step-by-Step Instructions
1. Start the app with `NODE_ENV=production` behind HTTPS so the full production CSP and HSTS headers are active.
2. Scan your production domain on:
   - **Mozilla HTTP Observatory:** [https://developer.mozilla.org/en-US/observatory](https://developer.mozilla.org/en-US/observatory)
   - **SecurityHeaders.com:** [https://securityheaders.com/](https://securityheaders.com/)
3. Aim for **`A` or `A+`** on both scanners.
   - *Tip:* If you do not embed the production app inside an iframe, you may also add `frame-ancestors 'none'` to the production CSP in `server.ts` (note: keep iframe compatibility enabled if previewing inside embedded portals).
4. Add clickable verification links to your trust page and README.

---

## 5. GitHub Native Security & Responsible Disclosure Suite (Free for Public Repos)

### Step-by-Step Instructions
1. Go to your GitHub Repository -> **Settings** -> **Code security and analysis**, and enable:
   - **Private vulnerability reporting** (allows researchers to report issues confidentially)
   - **Dependabot alerts** & **Dependabot security updates**
   - **CodeQL code scanning** (Default setup for JavaScript/TypeScript)
   - **Secret scanning** & **Push protection** (blocks accidental credential commits)
2. Enable **Branch Protection** on `main`:
   - Require status checks (`npm test`, `npm run lint`, `npm run build`) before merge.
   - Enable **Signed commits** (GPG or SSH commit signing) for your author commits so users can verify official authorship.
3. Add a `public/.well-known/security.txt` file (RFC 9116 standard) when deploying to your custom domain:
   ```text
   Contact: mailto:koushik.ch7@gmail.com
   Preferred-Languages: en
   Canonical: https://your-domain.example/.well-known/security.txt
   Policy: https://github.com/YOUR_USERNAME/YOUR_REPO/blob/main/docs/SECURITY.md
   Expires: 2027-12-31T23:59:59.000Z
   ```

---

## 6. Cryptographically Signed Releases & Containers (Free via Sigstore / Cosign)

To prove to users that a release archive or Docker image came authentically from you and was not tampered with by a clone:

1. Use GitHub Actions to build and tag official releases (`v1.7.0`, etc.).
2. Generate SHA-256 checksums (`SHA256SUMS.txt`) for release tarballs.
3. Sign Docker images and release artifacts keyless via **[Sigstore Cosign](https://docs.sigstore.dev/)** (free for public GitHub repositories using GitHub OIDC identity).
4. Publish verification instructions in your release notes so security-conscious users can verify authenticity in one command.

---

## 7. Inherited Cloud Infrastructure Certifications (Included at $0 Extra)

Be transparent with users about **shared responsibility**:
- **Database Layer (Oracle Cloud Infrastructure — HeatWave MySQL):** Covered by Oracle's audited **SOC 2 Type II**, **ISO/IEC 27001**, **ISO/IEC 27017**, **ISO/IEC 27018**, and **PCI-DSS** infrastructure certifications.
- **Authentication & Hosting Layer (Google Cloud / Firebase):** Covered by Google Cloud's audited **SOC 2 Type II**, **SOC 3**, **ISO/IEC 27001**, and **GDPR** compliance frameworks.
- **Application Layer (Aeterna Vault):** Protected by client-side zero-knowledge encryption so neither Oracle nor Google nor the app server can read user vault plaintext.

---

## 8. Future Commercial Certifications (When Monetizing — Paid)

Once you launch paid commercial plans or enterprise licensing, budget for:
1. **Independent Gray-Box Penetration Test (CREST / OSCP firm):** ~$5,000–$15,000 — publish a redacted executive attestation letter for customers.
2. **SOC 2 Type I -> Type II Audit:** ~$15,000–$35,000/yr (via Vanta / Drata + licensed CPA firm) — required for institutional/enterprise estate-planning partners.
3. **ISO/IEC 27001 Certification:** Internationally recognized information security management certification for global deployments.
