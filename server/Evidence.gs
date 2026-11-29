/**
 * Gordon Bills · Proof of payment (receipts, screenshots, PDFs)  — app version 10
 *
 * Saves the receipt to Google Drive › "Gordon Bills Receipts", reads the text on it
 * with Google's OCR, and sends the text back so the app can fill in the amount paid,
 * the status (Paid / Partial), the confirmation # and the payment method.
 *
 * SET UP: see server/README.md (one paste for receipts + accounts, together with Accounts.gs).
 * Uploads reach handleEvidence_ only through gbRoute_ in Accounts.gs, after the family code is checked.
 */

var RECEIPT_FOLDER = 'Gordon Bills Receipts';
var RECEIPT_VIEWERS = [];             // e.g. ['ashley.example@gmail.com'] — Google accounts that may open the receipts
var RECEIPT_MAX_BYTES = 15 * 1024 * 1024;
var RECEIPT_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/;

function handleEvidence_(body) {
  try {
    var mime = String(body.mime || '').toLowerCase();
    if (!RECEIPT_TYPES.test(mime)) return { ok: false, error: 'Only photos, screenshots or PDF files can be attached.' };
    if (!body.data) return { ok: false, error: 'The file was empty — please try again.' };
    var bytes = Utilities.base64Decode(String(body.data));
    if (!bytes.length || bytes.length > RECEIPT_MAX_BYTES) return { ok: false, error: 'That file is too big — please use one under 15 MB.' };

    var clean = function (s, n) { return String(s || '').replace(/[^\w .,&()'\-–]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); };
    var when = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
    var ext = mime === 'application/pdf' ? '.pdf' : mime === 'image/jpeg' ? '.jpg' : '.' + mime.split('/')[1];
    var title = when + ' · ' + (clean(body.bill, 60) || 'Bill') + ' · ' + clean(body.month, 7) + ' · ' + (clean(String(body.name || '').replace(/\.[^.]+$/, ''), 60) || 'receipt') + ext;

    var file = receiptFolder_().createFile(Utilities.newBlob(bytes, mime, title));
    file.setDescription('Gordon Bills receipt for ' + clean(body.bill, 60) + ' (' + clean(body.month, 7) + ')');

    var text = '';
    try { text = receiptText_(file); } catch (e) { console.warn('Receipt OCR failed: ' + e); }

    try {   // keep a simple log next to the bills (only if this script is attached to the bill tracker sheet)
      var ss = SpreadsheetApp.getActive();
      if (ss) {
        var sh = ss.getSheetByName('Receipts') || ss.insertSheet('Receipts');
        if (sh.getLastRow() === 0) sh.appendRow(['Added', 'Bill', 'Month', 'File', 'Link']);
        sh.appendRow([new Date(), clean(body.bill, 60), clean(body.month, 7), file.getName(), file.getUrl()]);
      }
    } catch (e) {}

    return { ok: true, url: file.getUrl(), id: file.getId(), name: clean(body.name, 80) || file.getName(), text: String(text).slice(0, 20000) };
  } catch (e) {
    return { ok: false, error: 'Could not save the receipt (' + String(e.message || e).slice(0, 120) + '). You can still record the payment.' };
  }
}

/** Turns the photo / PDF into text with Google Drive's built-in OCR, then deletes the temporary copy. */
function receiptText_(file) {
  var blob = file.getBlob(), id;
  if (Drive.Files.create) {          // Drive API v3 (default for new projects)
    id = Drive.Files.create({ name: 'gb-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocrLanguage: 'en', fields: 'id' }).id;
  } else {                           // Drive API v2
    id = Drive.Files.insert({ title: 'gb-ocr-temp', mimeType: MimeType.GOOGLE_DOCS }, blob, { ocr: true, ocrLanguage: 'en' }).id;
  }
  try { return DocumentApp.openById(id).getBody().getText(); }
  finally { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} }
}

function receiptFolder_() {
  var it = DriveApp.getFoldersByName(RECEIPT_FOLDER);
  if (it.hasNext()) return it.next();
  var f = DriveApp.createFolder(RECEIPT_FOLDER);
  RECEIPT_VIEWERS.forEach(function (email) { try { f.addViewer(email); } catch (e) {} });
  return f;
}

/** Run once from the editor to approve the new Drive permission and check OCR works. */
function testReceiptSetup() {
  var f = receiptFolder_();
  RECEIPT_VIEWERS.forEach(function (email) { try { f.addViewer(email); } catch (e) {} });
  var probe = f.createFile(Utilities.newBlob('Payment amount $12.34', 'text/plain', 'gb-setup-check.txt'));
  console.log('Receipts folder: ' + f.getUrl());
  console.log('Drive API service: ' + (typeof Drive !== 'undefined' ? 'on ✓' : 'MISSING — add it under Services'));
  probe.setTrashed(true);
}
