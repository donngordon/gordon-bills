# Switching on receipts (proof of payment)

App version 10 adds **Proof of payment**: on any bill, tap **Add receipt or screenshot**, pick a photo, screenshot or PDF, and the app
saves it to Google Drive › *Gordon Bills Receipts*, reads the amount on it, fills in **How much was paid**, sets the status
(**Paid** if it covers the bill, **Partial** if not — showing what is still owed), and fills the confirmation # and payment method when it finds them.
Tap **Save & send confirmation** to update the bill; the receipt link is saved on the bill, in the Sheet and in the confirmation email.

The button stays hidden until the Apps Script service is updated (one time, about 5 minutes):

1. Open the Apps Script project behind Gordon Bills (the bill tracker Sheet › Extensions › Apps Script).
2. **+ › Script**, name it `Evidence`, and paste in everything from [`Evidence.gs`](Evidence.gs).
3. **Services (+) › Drive API › Add.**
4. In `doGet`, add as the very first line:
   ```js
   if (e && e.parameter && e.parameter.api === 'evidence-ping') return ContentService.createTextOutput(JSON.stringify({ ok: true, evidence: true })).setMimeType(ContentService.MimeType.JSON);
   ```
5. In `doPost`, right **after** the family code is checked (next to the `api === 'save'` handling), add:
   ```js
   if (body.api === 'evidence') return ContentService.createTextOutput(JSON.stringify(handleEvidence_(body))).setMimeType(ContentService.MimeType.JSON);
   ```
   (use your own name for the parsed request if it isn't `body`).
6. Optional: add Ashley's Google account to `RECEIPT_VIEWERS` so the **View** links open for her.
7. Select `testReceiptSetup` › **Run** › approve the Drive permission.
8. **Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy** (same web-app address, so the app keeps working).

Open the app, tap **Check for updates**, open a bill: the **Proof of payment** box appears.

Receipts stay private in your Drive (only the accounts you list can open them). Only photos/screenshots (JPEG, PNG, WebP, HEIC, GIF) and PDFs up to 15 MB are accepted, and uploads are only taken after the family code check.
