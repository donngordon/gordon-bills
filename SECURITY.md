# Gordon Bills — Security & Testing

Last review: **December 30, 2026** · App version 25 · Mapped to **NIST Cybersecurity Framework 2.0** with controls from **NIST SP 800-53 Rev. 5** and **SP 800-63B**, and to the **OWASP Mobile Application Security Verification Standard (MASVS v2)** with **MASTG** tests.

## Results at a glance

| Check | Result |
|---|---|
| Automated end-to-end tests (iPhone, Android, desktop) | **92 / 92 pass** |
| Receipt reader (`node tests/receipt-reader.js`, incl. a real Pepco screenshot) | **6 / 6 pass** |
| OWASP MASVS automated checks (`node tests/owasp-check.js`) | **46 pass · 0 warnings · 0 fail** (46 checks) |
| Accessibility (axe-core, WCAG 2.1 AA) | **0 violations** on sign-in, create account, home, payment, accounts console and install screens |
| Lighthouse – app (mobile) | Performance **96** · Accessibility **100** · Best practices **96** |
| Lighthouse – install page (mobile) | Performance **99** · Accessibility **100** · Best practices **100** |
| Speed | First paint **1.4 s** on a throttled mid-range phone, no layout shift, **236 KB** total incl. the app's own fonts (cached for offline use after the first visit) |
| Secrets in this public repository | **None** (no family code, API token or passwords) |

Run the tests yourself: `node tests/run-tests.js` (needs Node and Playwright).

## NIST CSF 2.0 mapping

| Function | What the app does | NIST controls |
|---|---|---|
| **Govern** | Two named household users; this document records the review, open items and review cadence | GV.PO, PL-2 |
| **Identify** | Assets: this app (GitHub Pages), the bill tracker Google Sheet, the Apps Script email/automation service, the family code | ID.AM, CM-8 |
| **Protect – access** | Bill data is only returned with the family code; the code is checked on the server for every read and save. "Sign out of this phone" clears the code and cached bills | PR.AA, AC-3, IA-5, SP 800-63B §5.1.1 |
| **Protect – data in transit** | HTTPS only (GitHub Pages + Google); `upgrade-insecure-requests` | PR.DS-02, SC-8 |
| **Protect – code integrity** | Strict Content-Security-Policy: scripts allowed only by SHA-256 hash, no plugins, no forms to other sites, `base-uri 'none'`. Verified: injected scripts are blocked | PR.PS, SI-10, SC-18 |
| **Protect – input handling** | All bill names, notes and questions are escaped before display. Verified with a script-injection (XSS) test | SI-10, SI-15 |
| **Protect – privacy** | `Referrer-Policy: no-referrer` so the family code in the address is never sent to other sites | PR.DS, SC-28 |
| **Detect** | Every payment, status change and question sends a confirmation email to both of us and is time-stamped in the Sheet | DE.CM, AU-2, AU-3 |
| **Respond** | Email-limit (Google quota) errors are detected and handled; the app confirms whether the save went through instead of showing a raw error | RS.MI, SI-11 |
| **Recover** | Weekly dated backup copies in Google Drive (12 kept) plus Google Sheets version history; app works offline from cache | RC.RP, CP-9, CP-10 |
| **Updates** | "New update ready" banner — tap to load the newest version; tested end-to-end | PR.PS-02, SI-2 |

## Completed November 19, 2026 (email & automation service, deployment version 9)

1. **Wrong family codes are locked out**: 20 wrong codes within 15 minutes locks the app for 15 minutes and emails a security alert (AC-7).
2. **Saves never fail because of email**: emails are queued and go out automatically once Google's daily limit resets (SC-5 availability).
3. **Weekly backup**: every Sunday at 10 PM a dated copy of the bill tracker is saved to Google Drive › *Gordon Bills Backups*, keeping 12 weeks (CP-9). First backup: Nov 19, 2026.
4. **Family code rotation**: run `rotateFamilyCode` if a phone is lost; a fresh download email goes out with the new code (IA-5).
5. **Fewer emails**: quick back-to-back changes to the same bill are combined into one email.
6. Every email links to the app install page; questions arrive as **"💬 Question · … · from …"**.

## Added November 29, 2026 (app version 10): proof of payment

- Receipts (photo, screenshot or PDF) are uploaded only after the family-code check, limited to image/PDF types and 15 MB, and stored privately in Google Drive › *Gordon Bills Receipts* (SC-28, AC-3, SI-10).
- The amount is read with Google Drive OCR; the app fills it in but a person still taps **Save**, so a misread receipt is never saved or emailed on its own (SI-10).
- Receipt links shown in the app must be `https://drive.google.com` / `docs.google.com` links; anything else is ignored (tested), and links open with `noopener noreferrer` (SI-15).
- The receipt button only appears once the server confirms support, so the app never posts uploads to an older server (tested).
- Server code and setup: [`server/`](server/README.md).

## Added November 29, 2026 (app version 11): new sign-in screen & fingerprint / face unlock

- Redesigned sign-in screen (family code, paste from email, private-use notice).
- Optional **fingerprint / face unlock** per phone, using a passkey held by the phone's own screen lock (WebAuthn, platform authenticator, user verification required). After the first sign-in with the family code the app offers to turn it on; it then opens with a touch or glance and locks again after 5 minutes in the background (AC-11, IA-2).
- This is a lock on the phone's copy of the app; the family code is still what the server checks for every read and save. Sign out removes it. Tested with a virtual authenticator.

## Added November 29, 2026 (app version 16): username & password accounts

- **Create your account** (needs the family code once), **Log in** with username + password, **Forgot username?** (emailed), **Forgot password?** (6-digit emailed code, 15 min, 5 tries, single use). Switched on by the server update in [`server/`](server/README.md); until then the family code sign-in is unchanged.
- Passwords follow NIST SP 800-63B: at least 8 characters, no forced symbols, common passwords blocked, strength meter, show/hide, works with password managers. Stored only as salted PBKDF2-HMAC-SHA256 hashes; 5 wrong tries lock that account for 15 minutes and email its owner; forgot flows never reveal whether an account exists (IA-5, AC-7, OWASP MASVS-AUTH-1).
- **Publish check updated (approved by Donn, Nov 29):** the secrets scan used to reject the word "password" anywhere, which a login screen can't avoid. It now rejects the family code, the old token, and any password / key / secret / token *written into the code* (e.g. `password = "…"`), so real leaks are still blocked.

## Added December 30, 2026 (app version 25): new look, accounts console, Face ID wording

1. **Fonts ship with the app** (Playfair Display and Lato, SIL Open Font License, in `fonts/`). Phones were falling back to plain system fonts. Google no longer sees each visit, the policy allows fonts only from the app itself (`font-src 'self'`), and the fonts work offline (PRIVACY-2 closed).
2. **Sign-in with accounts:** username & password, then fingerprint or Face ID every time the app opens, with the password as backup. The family code no longer appears on the sign-in screen; it's needed once, to create an account (AUTH-1).
3. **Accounts console** for the household manager: add a person (they set their own password), unlock, send a reset code, log out someone's phones, make or remove a manager, remove an account. Every action is checked on the server against the phone's own login token, before any family-code handling. A manager can't remove themselves or the last manager. Non-managers never see it and the server refuses them (AC-2, AC-6, tested).
4. **Install page** is one page for every phone (no iPhone/Android choice) and never shows the family code.
5. **Accessibility:** contrast and small-text issues fixed; Lighthouse accessibility 100 on both pages.

## OWASP check run — November 30, 2026 (app version 21)

`tests/owasp-check.js` tests the checklist below automatically: page policy and code (static), the server's account code (static), and the app itself in a real browser (login, storage, cache, log out, XSS, background blur, framing).

- **Fixed in this run:** another website could show the app inside a hidden frame (clickjacking, PLATFORM-3). GitHub Pages can't send the `frame-ancestors` header, so both pages now refuse to run inside a frame and break out of it (tested).
- **Fixed today (v20):** a login that got no answer stayed on "One moment…" forever; server calls now give up after 25 s with a clear message (tested). Log in also accepts the email address.
- **Fixed (v22 + server update), all four earlier warnings:**
  - *Password hashing:* the phone stretches the password with PBKDF2-SHA256 at **600,000 rounds** (WebCrypto, OWASP 2023) and sends only that; the server adds its own random salt and 4,000 more rounds. The password itself never leaves the phone.
  - *Family code on the phone / in the address:* after logging in (account or family code) the phone keeps its **own login token** — random, stored hashed on the server, ends after 30 days, on **Log out**, or when the family code is changed. The real family code never reaches the phone, and nothing is put in the address.
  - *Username guessing:* account creation is limited to 10 tries an hour (and needs the family code); forgot-username / forgot-password emails are limited to 20 an hour.
  - New editor tool: run **gbEndAllSessions** if a phone is lost — every phone is logged out.
- **Fingerprint (v18–19):** tapping the fingerprint on a phone that has signed in before turns it on straight away; holding it asks "Approve to use your fingerprint?". Turning it on still needs the phone's own fingerprint/face/PIN (user verification required).

## OWASP MASVS v2 checklist (app version 12, updated v21)

Gordon Bills is an installable web app (PWA), so the OWASP mobile checklist is applied the way OWASP's MASTG applies it to web-based mobile apps; items that only exist for native Android/iOS apps are marked N/A. ✅ meets · 🟡 partly meets (reason given) · ⏳ planned.

| MASVS control | What Gordon Bills does | Status |
|---|---|---|
| **STORAGE-1** Sensitive data stored securely | Only the family code, the bill list cache and the person's name are kept on the phone (browser storage for this site only). No card numbers, bank logins or passwords are ever stored. The family code also sits in the app address so iPhone home-screen icons work | ✅ since v22 the phone keeps a revocable login token instead of the family code (tested) |
| **STORAGE-2** No sensitive data leaks | `Referrer-Policy: no-referrer`; no analytics, ads or trackers; service-worker cache holds the app shell only, never bill data; **Log out** wipes code, cached bills, name and fingerprint key (tested) | ✅ |
| **CRYPTO-1/2** Strong, standard crypto & key management | No home-made crypto. Fingerprint/face unlock uses a passkey (WebAuthn, ES256/RS256) held in the phone's secure hardware; random values from `crypto.getRandomValues`; all traffic TLS (HTTPS only) | ✅ |
| **AUTH-1** Secure authentication | Every read and save is checked on the server with the family code; 20 wrong codes in 15 min → 15-min lockout + email alert; code can be rotated | ✅ per-person username & password accounts — live since Nov 30, 2026 (server Version 11); family code remains as a fallback |
| **AUTH-2** Secure local (biometric) authentication | Fingerprint/face unlock with user verification **required**, device-bound (platform authenticator only), offered after a real code sign-in, removed on log out; app re-locks after 5 min in the background and on **Lock now** | 🟡 the unlock is checked on the phone (event-based), not by the server; server-verified passkeys come with per-person accounts ⏳ |
| **AUTH-3** Extra checks for sensitive operations | Every payment, change and question emails both of us instantly, with the receipt link when attached | ✅ |
| **NETWORK-1/2** Secure network traffic | HTTPS only (GitHub Pages + Google), `upgrade-insecure-requests`, CSP `connect-src` limited to Google Apps Script | ✅ (certificate pinning: N/A for web apps, handled by the browser) |
| **PLATFORM-1** Secure use of platform features (IPC) | No intents/deep links that act without the code; the `?k=` link only fills in the sign-in | ✅ |
| **PLATFORM-2** Secure WebViews / web content | Strict CSP: scripts only by SHA-256 hash, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`; injected scripts blocked (tested) | ✅ |
| **PLATFORM-3** Secure user interface | Refuses to run inside another site's frame (clickjacking, tested v21); sensitive screens hidden behind the lock; content is blurred when the app goes to the background with fingerprint lock on (app-switcher preview); clear **Log out** and **Lock now** in the account menu (tested) | ✅ |
| **CODE-1/2** Up-to-date platform & enforced updates | Runs on the phone's up-to-date browser; "New update ready" banner and automatic update check; nothing ships unless all tests pass | ✅ |
| **CODE-3** No known-vulnerable dependencies | No third-party code or styles at all: fonts are served from the app itself | ✅ |
| **CODE-4** Input validation | Every bill name, note, question and receipt link is escaped or checked before use; receipt links must be `drive.google.com`/`docs.google.com`; uploads limited to image/PDF ≤ 15 MB (tested, incl. XSS) | ✅ |
| **RESILIENCE-1…4** Anti-tampering, anti-debugging | Code integrity enforced by CSP hashes and HTTPS; root/jailbreak and debugger detection are native-app controls | N/A (web app) |
| **PRIVACY-1** Data minimisation | Only bill names, amounts, dates, who paid and notes; no location, contacts, camera roll access (a receipt is only what you choose to attach) | ✅ |
| **PRIVACY-2** No tracking / identifiers | No analytics or advertising IDs; fonts are self-hosted (v25), so no third party sees each visit | ✅ |
| **PRIVACY-3** Transparency | This document; private-use notice on the sign-in screen | ✅ |
| **PRIVACY-4** User control over their data | Log out wipes the phone; receipts live in your own Drive; weekly backups you own | ✅ |

**Open items from this checklist:** server-verified passkeys (AUTH-2), and the family-code fallback links in emails still carry the code.

## Review cadence

Automated tests and this review run every Sunday night; results are emailed to both of us and the run is on the shared calendar.
