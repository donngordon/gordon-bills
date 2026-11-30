# Switching on accounts and receipts (one-time server update)

The app already has these features. They stay hidden until the Apps Script service behind Gordon Bills is updated:

- **Accounts**: each of you gets a **username and password**. The app knows who you are when you log in. You can **Create your account**, use **Forgot username?** (emailed to you) and **Forgot password?** (a 6-digit code is emailed to you).
- **Receipts / proof of payment**: attach a photo, screenshot or PDF to a bill. The amount is read automatically, the bill is marked Paid or Partial, and the receipt is saved in Google Drive.

## Steps (about 5 minutes, on a computer)

1. Open the bill tracker Google Sheet, then **Extensions › Apps Script**.
2. Click **+ › Script**, name it `Extras`, and paste in everything from [`Extras.gs`](Extras.gs) (accounts + receipts in one file).
3. (Nothing to do here — `Accounts.gs` and `Evidence.gs` are the same code split in two, kept for reference.)
4. On the left, **Services (+) › Drive API › Add**.
5. In the file that has `function doGet(e)`, make this the **first line inside** `doGet`:
   ```js
   var gbg = gbGet_(e); if (gbg) return gbg;
   ```
   Then make this the **first line inside** `doPost`:
   ```js
   var gbp = gbRoute_(e); if (gbp) return gbp;
   ```
   If your functions use a name other than `e` (for example `function doPost(request)`), use that name instead.
6. At the top, choose `gbSetupCheck`, click **Run** and allow the permissions (Drive for receipts, Gmail sending for reset emails).
7. **Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy.** The web-app address stays the same.

Then open Gordon Bills on your phone. On the sign-in screen, tap **Create your account**. You'll need the family code once.

## How it stays safe

- An account can only be created with the family code. The family code is still checked by your existing `doGet`, with the same lockout and alerts.
- Passwords are never stored. Only a salted PBKDF2-HMAC-SHA256 hash is kept, in the script's private properties.
- 5 wrong passwords lock that account for 15 minutes and email its owner.
- **Forgot username** and **Forgot password** never reveal whether an account exists. Reset codes are 6 digits, stored hashed, and work for 15 minutes, 5 tries and one use.
- Receipts are private in your Drive (*Gordon Bills Receipts*). Uploads are only accepted with the family code, and only as images or PDFs up to 15 MB.
- If someone forgets everything, run `gbRemoveAccount('their-username')` in the editor so they can create the account again.
