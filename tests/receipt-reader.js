// Gordon Bills — receipt reader tests: real OCR text in tests/receipts/ plus typical receipts.
// Run: node tests/receipt-reader.js
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const grab = n => { const i = html.indexOf('function ' + n + '('); let d = 0; for (let k = html.indexOf('{', i); k < html.length; k++) { if (html[k] === '{') d++; if (html[k] === '}' && !--d) return html.slice(i, k + 1); } };
const vars = html.match(/  var MON = \{[^}]+\};/)[0] + html.slice(html.indexOf('  var BILLERS = '), html.indexOf(';', html.indexOf('  var BILLERS = ')) + 1);
const D = { methods: ['Online / app', 'AutoPay', 'Bank bill pay', 'Debit card', 'Credit card', 'Phone', 'In person', 'Check', 'Cash', 'Zelle', 'Other'],
  billTypes: [{ name: 'Electric – Pepco', short: 'Electric' }, { name: 'Gas', short: 'Gas' }, { name: 'Water', short: 'Water' }, { name: 'Mortgage', short: 'Mortgage' }, { name: 'Kumon', short: 'Kumon' }] };
const info = n => D.billTypes.find(b => b.name === n) || { name: n, short: n }, owe = b => b ? Math.max(0, (b.amount || 0) - (b.paidAmt || 0)) : 0;
eval(vars + ['rcLines', 'findAmount', 'findConf', 'findDate', 'findMethod', 'findBiller', 'findPlan', 'readReceipt'].map(grab).join('\n'));

const cases = [
  ['Pepco payment arrangement (real screenshot)', fs.readFileSync(path.join(__dirname, 'receipts/pepco-payment-arrangement.txt'), 'utf8'), null,
    { amount: 399.61, date: '2026-11-29', conf: '5319468006', method: 'Online / app', biller: 'Electric – Pepco', plan: /Payment arrangement.*\$99\.90 installment added to the next bill/ }],
  ['Zelle to Kumon', 'Zelle\nYou sent $440.00 to KUMON LEARNING\nNov 19, 2026\nConfirmation: ZL8H2K9Q1\nMemo: Kumon November', null,
    { amount: 440, date: '2026-11-19', conf: 'ZL8H2K9Q1', method: 'Zelle', biller: 'Kumon', plan: '' }],
  ['Washington Gas card payment with balance shown', 'Washington Gas\nPayment Confirmation\nAmount Due $312.40\nPayment Amount $286.79\nPayment Date 11/12/2026\nPaid with Visa ending 4421\nReference # WG-7781234\nRemaining balance $25.61', null,
    { amount: 286.79, date: '2026-11-12', conf: 'WG-7781234', method: 'Credit card', biller: 'Gas', plan: '' }],
  ['WSSC bank bill pay, due date listed first', 'Bill Pay\nPayee: WSSC Water\nDue date 12/05/2026\nAmount $142.18\nSend on 11/28/2026\nFrom checking ...2210\nTransaction ID 88412099', null,
    { amount: 142.18, date: '2026-11-28', conf: '88412099', method: 'Bank bill pay', biller: 'Water', plan: '' }],
  ['Mortgage autopay email', 'Your automatic payment was successful\nMr. Cooper\nPayment amount: $4,942.54\nProcessed on December 1, 2026\nConfirmation number\nMC20261201-5531', null,
    { amount: 4942.54, date: '2026-12-01', conf: 'MC20261201-5531', method: 'AutoPay', biller: 'Mortgage', plan: '' }],
  ['Pepco, label repeated', 'PEPCO\nPayment Confirmation\nConfirmation #: PX48213\nAccount 1234-5678\nPrevious balance $500.00\nPayment amount\n$388.30\nPaid with Zelle on 11/19/2026', null,
    { amount: 388.3, date: '2026-11-19', conf: 'PX48213', method: 'Zelle', biller: 'Electric – Pepco' }],
];
let pass = 0;
cases.forEach(([name, text, bill, want]) => {
  const got = readReceipt(text, bill), bad = [];
  for (const k in want) { const w = want[k], g = got[k]; if (w instanceof RegExp ? !w.test(g) : g !== w) bad.push(k + ': got ' + JSON.stringify(g) + ', want ' + w); }
  console.log((bad.length ? 'FAIL  ' : 'PASS  ') + name + (bad.length ? '  → ' + bad.join('; ') : '  → ' + JSON.stringify(got)));
  if (!bad.length) pass++;
});
console.log(`\n${pass}/${cases.length} passed`); process.exit(pass === cases.length ? 0 : 1);
