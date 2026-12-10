# Aeterna Vault — User & Custodian Guide

This guide walks through every workflow in **Aeterna Vault** for Vault Owners, Nominees (Custodians), and External/Public Recipients.

---

## 1. Signing In & Multi-Device Access

### Syncing Across Devices (Recommended)
1. On the home screen, click **Continue with Google** to authenticate your account.
2. **First-time setup:** Enter your Full Legal Name, Primary Alert Email, SMS/WhatsApp phone, and a strong **Master Vault Passphrase** (minimum 10 characters; check the live entropy meter). Click **Initialize Zero-Knowledge Vault**.
   - Your passphrase derives a Key Encryption Key in browser RAM via `PBKDF2-SHA256` (600,000 iterations) and is **never** sent to or stored on the server.
3. **Returning on any device:** Sign in with the same Google account and enter your Master Passphrase to decrypt and unlock your vault.
   - **Automatic Check-In on Login:** Every successful unlock automatically records an owner liveness check-in (`OWNER_LOGIN_AUTO_CHECK_IN`) and refreshes your inactivity timers. If any policy was escalating or had an active claim, unlocking immediately triggers an automatic veto (`OWNER_LOGIN_AUTO_VETO`) resetting it to `ACTIVE`.

### Previewing with the Sample Vault
Click **Open Sample Vault** (or visit `/?autostart=1`) to inspect Elena Vance's pre-configured estate vault locally—complete with 6 encrypted items (including in-browser PDF deeds), 4 RSA-OAEP verified nominees, 2 active release policies, and Shamir shares.

---

## 2. Managing Encrypted Vault Records

Open **Vault** from the left navigation bar and click **+ New Encrypted Item**. Supported record types:

| Type | Best For | Special Capabilities |
| :--- | :--- | :--- |
| **Secret (`SECRET`)** | Hardware wallet seeds, safe deposit PINs, account credentials | Structured key-value fields with masked display & one-click copy |
| **Private Note (`NOTE`)** | Personal letters, memorial wishes, family care directives | Rich multi-line private text encrypted with its own 256-bit DEK |
| **Legal Document (`DOCUMENT`)** | Property deeds, last will & testament, trust PDFs (up to 25 MB) | Client-side binary `AES-256-GCM` encryption + SHA-256 digest + in-browser PDF preview |
| **Lifetime Confession (`CONFESSION`)** | Time-capsule statements or whistleblowing disclosures | Optional **One-Time Public Broadcast** and **Burn-After-Read** self-destruct flags |

- **Inspect & Ciphertext:** Click **Inspect & Ciphertext** on any record to view decrypted contents alongside its raw AES-256-GCM ciphertext, IV, wrapped DEK, and assigned Shamir key shares.
- **Edit / Delete:** Editing re-encrypts the record under a fresh 256-bit DEK and automatically re-splits Shamir shares for linked policies. Deleting removes the ciphertext, binary blob, policy rules, and key shares.

---

## 3. Onboarding Nominees (Custodians)

Open **Nominees** in the sidebar:
1. Click **Add Nominee** and enter their name, email, phone, relationship, and role tag (e.g., *Primary Executor*, *Estate Attorney*).
2. Complete **Keypair Onboarding**:
   - The nominee sets a personal recovery passphrase in-browser to generate a **2048-bit `RSA-OAEP` keypair**.
   - Only their public key and fingerprint are used to wrap Shamir shares.
   - Export their encrypted JSON **Recovery Keyfile** (`AETERNA_NOMINEE_KEYFILE_V1`) for offline safekeeping.
3. Monitor nominee liveness status (`VERIFIED`, `PENDING_KEY`, `UNREACHABLE`). Removing a nominee automatically recalculates Shamir shares across active policies.

---

## 4. Configuring Release Policies & Conditional Routing

Open **Release Policies** and click **New Release Policy** (or edit an existing policy):
1. **Timing & Safeguards:**
   - **Inactivity Threshold:** Days without an owner check-in before Alert 1 dispatches.
   - **Alert Interval:** Days between Alerts 1 -> 2 -> 3 -> 4 (Nominee Trigger).
   - **Owner Veto Cooling-Off Window:** Grace period (default 7 days) after nominees reach quorum during which the owner can cancel release with one click.
2. **Quorum Rule (`K-of-N`):**
   - **Unanimous (`100%`):** All `N` verified nominees must approve.
   - **Percentage (e.g., `75%`):** `Math.ceil(0.75 * N)` nominees must approve (e.g., 3 of 4).
   - **Custom Count:** Exact number `K` of nominees required.
3. **Item-Level Routing Rules:** Map each vault item to one of four destinations:
   - `SPECIFIC_NOMINEES` — Visible only to chosen nominees after release.
   - `ALL_NOMINEES` — Visible to every verified nominee on the policy.
   - `EXTERNAL_RECIPIENTS` — Delivered to external email addresses upon release.
   - `PUBLIC_ONE_TIME_LINK` — Published to a one-time URL with optional **Burn-After-Read** destruction.

Saving a policy automatically splits each linked item's 256-bit DEK via Shamir's Secret Sharing (`GF(2^8)`) and wraps each share with its assigned nominee's RSA-OAEP public key.

---

## 5. Heartbeat Check-Ins & Emergency Veto

- **Automatic Check-In:** Happens every time you unlock your vault.
- **Manual Check-In:** Click **Check In Now** in the top header at any time to refresh all policy timers.
- **Emergency Veto:** If any policy enters `ALERT_1_SENT` through `VETO_COOLING_WINDOW`, the header button turns red (**I Am Alive — Veto & Reset**). Clicking it immediately resets all non-released policies to `ACTIVE`, revokes active claims, notifies nominees, and logs the veto.

---

## 6. Nominee Claim Portal, Quorum Voting & Public Confessions

When a policy reaches `NOMINEE_TRIGGERED` (Alert 4):
1. **Initiate Claim:** A verified nominee uploads verification proof (death certificate, incapacitation certificate, or legal absence order—hashed client-side via SHA-256) and signs the legal attestation. The policy moves to `CLAIM_UNDER_REVIEW`.
2. **Quorum Voting & Share Release:** Each assigned nominee enters their recovery passphrase to decrypt their RSA-OAEP wrapped Shamir shares and submits an `APPROVE` (or `REJECT`) vote.
3. **Veto Cooling-Off Window:** Once `K` approvals are collected, the policy enters `VETO_COOLING_WINDOW`.
4. **Cryptographic Release:** After the cooling-off window expires uncontested, the policy moves to `RELEASED`. Nominees reconstruct each authorized item's DEK in-browser from `K` Shamir shares and decrypt only the items routed to them.
5. **Public One-Time Confession:** Switching to **Public Viewer** opens any `PUBLIC_ONE_TIME_LINK` item. If `Burn After Read` is enabled, viewing permanently overwrites the record's ciphertext and wrapped DEK.

---

## 7. Escalation Time-Machine & Audit Trail

- **Escalation Time-Machine (Bottom Drawer):** Advance the simulated vault clock (`+7d`, `+30d`, etc.) to walk through Alerts 1–4, switch personas between **Vault Owner**, individual **Nominees**, and **Public Viewer**, and verify the full lifecycle end to end.
- **Audit & Outbox:** Inspect the SHA-256 hash-chained audit ledger and multi-channel alert dispatch history (`EMAIL`, `SMS`, `WHATSAPP`, `IN_APP`).
