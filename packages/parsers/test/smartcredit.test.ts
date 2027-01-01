/**
 * SmartCredit parser — unit tests against a synthetic fixture that mirrors the
 * live /reports/3b layout: side-nav with "Account History" and "Inquiries"
 * appearing before the real content sections, stacked bureau names then 3
 * scores, and alternate field labels (Balance Owed, High Balance, Closed Date).
 *
 * Run: npx tsx packages/parsers/test/smartcredit.test.ts
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSmartCredit, looksLikeSmartCredit3B } from "../src/smartcredit.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(
  resolve(__dirname, "fixtures/smartcredit-synthetic.txt"),
  "utf-8",
);

let passed = 0;
let failed = 0;

function assert(cond: unknown, msg: string): void {
  if (cond) {
    passed++;
    console.log(`  ✅ ${msg}`);
  } else {
    failed++;
    console.error(`  ❌ FAIL: ${msg}`);
  }
}

console.log("SmartCredit parser tests (synthetic fixture)\n");

// ── Detection ──
assert(looksLikeSmartCredit3B(fixture), "looksLikeSmartCredit3B detects the fixture");

const report = parseSmartCredit(fixture);

assert(report.platform === "smartcredit", "platform is smartcredit");
assert(report.errors.length === 0, `no parse errors (got: ${report.errors.join(", ")})`);

// ── Scores ──
console.log("\nScores:");
console.log(`  TU=${report.scores.transunion}  EX=${report.scores.experian}  EQ=${report.scores.equifax}`);
assert(report.scores.transunion === 712, `TU score = 712 (got ${report.scores.transunion})`);
assert(report.scores.experian === 706, `EX score = 706 (got ${report.scores.experian})`);
assert(report.scores.equifax === 698, `EQ score = 698 (got ${report.scores.equifax})`);

// ── Report date ──
assert(report.reportDate === "12/07/2026", `reportDate = 12/07/2026 (got ${report.reportDate})`);

// ── Accounts ──
console.log(`\nAccounts: ${report.accounts.length}`);
assert(report.accounts.length === 19, `19 accounts parsed (got ${report.accounts.length})`);

// Check the first account has balance from "Balance Owed" label
const sampleBank = report.accounts.find((a) => a.creditor === "SAMPLE BANK NA");
assert(sampleBank !== undefined, "SAMPLE BANK NA found");
if (sampleBank) {
  const tu = sampleBank.bureaus.transunion;
  assert(tu?.balance === 1250, `SAMPLE BANK balance = 1250 (got ${tu?.balance})`);
  assert(tu?.highCredit === 3500, `SAMPLE BANK highCredit = 3500 from "High Balance" (got ${tu?.highCredit})`);
  assert(tu?.creditLimit === 5000, `SAMPLE BANK creditLimit = 5000 (got ${tu?.creditLimit})`);
  assert(tu?.accountNumber === "****1234", `SAMPLE BANK accountNumber (got ${tu?.accountNumber})`);
}

// Check "Closed Date" label works
const firstNational = report.accounts.find((a) => a.creditor === "FIRST NATIONAL LENDING");
assert(firstNational !== undefined, "FIRST NATIONAL LENDING found");
if (firstNational) {
  const tu = firstNational.bureaus.transunion;
  assert(tu?.dateClosed === "07/01/2024", `FIRST NATIONAL dateClosed from "Closed Date" (got ${tu?.dateClosed})`);
}

// Collection account detected
const apex = report.accounts.find((a) => a.creditor === "APEX MEDICAL GROUP");
assert(apex !== undefined, "APEX MEDICAL GROUP found");
if (apex) {
  assert(apex.isNegative === true, "APEX flagged as negative");
  assert(apex.category === "collection", `APEX category = collection (got ${apex.category})`);
}

// Late account detected
const freedom = report.accounts.find((a) => a.creditor === "FREEDOM CREDIT INC");
assert(freedom !== undefined, "FREEDOM CREDIT INC found");
if (freedom) {
  assert(freedom.isNegative === true, "FREEDOM flagged as negative");
  const tu = freedom.bureaus.transunion;
  assert(tu?.pastDue === 175, `FREEDOM pastDue = 175 (got ${tu?.pastDue})`);
}

// ── Inquiries ──
console.log(`\nInquiries: ${report.inquiries.length}`);
assert(report.inquiries.length === 7, `7 inquiries parsed (got ${report.inquiries.length})`);

// Check bureau assignment
const tuInquiries = report.inquiries.filter((i) => i.bureau === "transunion");
const exInquiries = report.inquiries.filter((i) => i.bureau === "experian");
const eqInquiries = report.inquiries.filter((i) => i.bureau === "equifax");
assert(tuInquiries.length === 3, `3 TU inquiries (got ${tuInquiries.length})`);
assert(exInquiries.length === 2, `2 EX inquiries (got ${exInquiries.length})`);
assert(eqInquiries.length === 2, `2 EQ inquiries (got ${eqInquiries.length})`);

// ── Summary stats ──
console.log("\nSummary stats:");
for (const b of ["transunion", "experian", "equifax"] as const) {
  const s = report.summary[b];
  console.log(`  ${b}: totalAccounts=${s.totalAccounts} open=${s.openAccounts} closed=${s.closedAccounts} inq=${s.inquiries}`);
}
assert(report.summary.transunion.totalAccounts === 19, `TU totalAccounts = 19 (got ${report.summary.transunion.totalAccounts})`);
assert(report.summary.transunion.inquiries === 7, `TU summary inquiries = 7 (got ${report.summary.transunion.inquiries})`);

// ── Final ──
console.log(`\n══════════════════════════════════`);
console.log(`  Passed: ${passed}`);
console.log(`  Failed: ${failed}`);
console.log(`══════════════════════════════════\n`);
process.exit(failed > 0 ? 1 : 0);
