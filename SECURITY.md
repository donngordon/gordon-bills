# Gordon Bills — Security & Testing

Last review: **November 19, 2026** · App version 11 · Mapped to **NIST Cybersecurity Framework 2.0** with controls from **NIST SP 800-53 Rev. 5** and **SP 800-63B**.

## Results at a glance

| Check | Result |
|---|---|
| Automated end-to-end tests (iPhone, Android, desktop) | **56 / 56 pass** |
| Accessibility (axe-core, WCAG 2.1 AA) | **0 violations** on home, payment and install screens |
| Lighthouse – app (mobile) | Performance **99** · Accessibility **100** · Best practices **96** |
| Lighthouse – install page (mobile) | Performance **100** · Accessibility **100** · Best practices **96** |
| Speed | First paint **1.7 s** on a throttled mid-range phone, **0 ms** blocking time, no layout shift, **93 KB** total |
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

## Review cadence

Automated tests and this review run every Sunday night; results are emailed to both of us and the run is on the shared calendar.
