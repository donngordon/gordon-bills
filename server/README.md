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

## Version 25 update: accounts console (one paste, about 2 minutes)

The app now has an **Accounts console** for the household manager: account button › **Manage accounts**. From there you can:

- **Add a person**: type their first name, a username and their email. They get an invitation email, then set their own password in the app with **Forgot password?**. Nobody else ever sees it.
- **Unlock** an account after 5 wrong passwords.
- **Send a reset code** to someone's email.
- **Log out** all of someone's phones (for example, if a phone is lost).
- **Make or remove a manager**, and **remove** an account. You can't remove yourself or the last manager.

To switch it on:

1. Open the bill tracker Google Sheet, then **Extensions › Apps Script**, then open the `Extras` file.
2. Replace everything in it with the new [`Extras.gs`](Extras.gs).
3. **Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy.** The web-app address stays the same.

**Who is the manager?** Until you choose, the account that was created first is the manager. To choose, pick `gbMakeAdmin` at the top of the editor, change it to `gbMakeAdmin('your-username')`, and click **Run**. After that, managers can add or remove other managers from the console.

Every console action is checked on the server against the phone's own login token. The family code is never used or sent back. Someone who isn't a manager never sees **Manage accounts**, and the server refuses them even if they try.

## How it stays safe

- An account can only be created with the family code. The family code is still checked by your existing `doGet`, with the same lockout and alerts.
- Passwords are never stored. Only a salted PBKDF2-HMAC-SHA256 hash is kept, in the script's private properties.
- 5 wrong passwords lock that account for 15 minutes and email its owner.
- **Forgot username** and **Forgot password** never reveal whether an account exists. Reset codes are 6 digits, stored hashed, and work for 15 minutes, 5 tries and one use.
- Receipts are private in your Drive (*Gordon Bills Receipts*). Uploads are only accepted with the family code, and only as images or PDFs up to 15 MB.
- If someone forgets everything, run `gbRemoveAccount('their-username')` in the editor so they can create the account again.
