# Contributing to Aeterna Vault

Thank you for contributing to Aeterna Vault. Because this application protects sensitive estate and cryptographic assets, please adhere strictly to the security invariants and engineering standards below.

---

## Non-Negotiable Security Rules

1. **Never send plaintext secrets to the server:** Titles, secret fields, notes, documents, confessions, and master passphrases must always be encrypted in the browser with WebCrypto (`AES-256-GCM`) before calling `/api/*`.
2. **Preserve real cryptography:** Never stub WebCrypto operations, PBKDF2 key derivation, RSA-OAEP share wrapping, or Shamir's Secret Sharing (`GF(2^8)`).
3. **Maintain dual-dialect parity:** Any schema or data-access change must be reflected in **both**:
   - PostgreSQL (`src/db/schema.ts` + `src/db/vaultStore.ts`)
   - MySQL 8.0+ / Oracle HeatWave (`database/mysql/schema.sql` + `src/db/mysqlStore.ts`)
4. **Parameterize all SQL:** Use Drizzle ORM typed builders (PostgreSQL) or `?` placeholders (MySQL). Never interpolate user input into SQL strings.
5. **Never commit secrets:** Keep `.env`, private keys, and service account files out of version control.

---

## Development Workflow

```bash
# 1. Install dependencies
npm install

# 2. Configure local environment (PostgreSQL or MySQL / HeatWave)
npm run setup

# 3. Start local dev server
npm run dev

# 4. Run full unit test suite
npm test

# 5. Verify TypeScript types and production build
npm run lint
npm run build
```

---

## Mandatory Documentation Maintenance

Every code change, feature, improvement, or bug fix **must** update all affected documentation in the same change:

- **Every change:** Add an entry to `CHANGELOG.md` and update `README.md` when capabilities, scripts, or structure change.
- **UI or workflow changes:** Update `docs/USER_GUIDE.md`.
- **Database or env changes:** Update `docs/DATABASE.md`, `docs/INSTALLATION.md`, `.env.example`, and both PostgreSQL (`src/db/schema.ts`) and MySQL (`database/mysql/schema.sql`) schemas.
- **API or validation changes:** Update `docs/API.md`.
- **Security, crypto, or escalation changes:** Update `docs/SECURITY.md`, `SPEC.md`, and `AGENTS.md`.

---

## Pull Request Checklist

- [ ] All unit tests pass (`npm test`) and new logic includes `node:test` coverage.
- [ ] TypeScript compiles cleanly with zero errors (`npm run lint`).
- [ ] Production bundle builds cleanly (`npm run build`).
- [ ] Both PostgreSQL and MySQL schemas/stores remain synchronized if database changes were introduced.
- [ ] All affected documentation (`README.md`, `CHANGELOG.md`, `SPEC.md`, `AGENTS.md`, `docs/*`) is updated in the same change.
