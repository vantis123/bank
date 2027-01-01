/**
 * FSN/MFSN PDF parser — unit tests against a synthetic fixture covering:
 *   - HEADER_RE with and without status parens (the MFSN fix)
 *   - TOC line filtering (trailing page numbers rejected)
 *   - extractInquiries (section 9 hard inquiries)
 *   - scores, summary, accounts, collections
 *
 * Run: npx tsx packages/parsers/test/fsn-pdf.test.ts
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFSNPDF, isFSNPdfFormat } from "../src/fsn-pdf.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(
  resolve(__dirname, "fixtures/fsn-pdf-synthetic.txt"),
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
    console.error(`  ❌ ${msg}`);
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ── Format detection ─────────────────────────────────────────────

console.log("\nFormat detection:");
assert(isFSNPdfFormat(fixture), "recognises Three Bureau Credit Report");
assert(!isFSNPdfFormat("random text"), "rejects non-FSN text");

// ── Parse ────────────────────────────────────────────────────────

const report = parseFSNPDF(fixture);

console.log("\nReport date:");
assert(report.reportDate === "Dec 15, 2026", `reportDate = ${report.reportDate}`);

console.log("\nScores:");
assert(report.scores.equifax === 682, `equifax = ${report.scores.equifax}`);
assert(report.scores.experian === 710, `experian = ${report.scores.experian}`);
assert(report.scores.transunion === 695, `transunion = ${report.scores.transunion}`);

console.log("\nOther Credit Items summary:");
assert(report.summary.equifax.inquiries === 3, `EQ inquiries = ${report.summary.equifax.inquiries}`);
assert(report.summary.experian.inquiries === 2, `EX inquiries = ${report.summary.experian.inquiries}`);
assert(report.summary.transunion.collection === 0, `TU collections = ${report.summary.transunion.collection}`);
assert(report.summary.equifax.collection === 1, `EQ collections = ${report.summary.equifax.collection}`);

// ── Accounts (HEADER_RE with and without status) ────────────────

console.log("\nAccounts:");
const nonCollectionAccounts = report.accounts.filter(a => a.category !== "collection");
assert(nonCollectionAccounts.length >= 3, `at least 3 non-collection accounts found (got ${nonCollectionAccounts.length})`);

const capOne = nonCollectionAccounts.find(a => a.creditor.includes("Capital One"));
assert(capOne !== undefined, "Capital One account found");
assert(capOne?.isNegative === false, "Capital One is not negative");
assert(capOne?.category === "current", `Capital One category = ${capOne?.category}`);

// Chase has NO status parens — the MFSN fix makes this work
const chase = nonCollectionAccounts.find(a => a.creditor.includes("Chase"));
assert(chase !== undefined, "Chase (no status parens) found — MFSN fix working");
assert(chase?.isNegative === false, "Chase is not negative");
assert(chase?.category === "current", `Chase category = ${chase?.category} (defaults to OPEN)`);

const chargeoff = nonCollectionAccounts.find(a => a.creditor.includes("Auto Loan"));
assert(chargeoff !== undefined, "Auto Loan Corp charge-off found");
assert(chargeoff?.isNegative === true, "charge-off is negative");
assert(chargeoff?.category === "chargeoff", `category = ${chargeoff?.category}`);

// ── TOC filtering ───────────────────────────────────────────────

console.log("\nTOC filtering:");
// The fixture has TOC lines like "2.1 Capital One   5" — these should NOT
// create duplicate accounts. Only the detail-block entries should match.
const capOneCount = report.accounts.filter(a => a.creditor.includes("Capital One") && a.category !== "collection").length;
assert(capOneCount === 1, `Capital One appears once, not duplicated from TOC (count=${capOneCount})`);

// ── Inquiries (section 9 extraction) ────────────────────────────

console.log("\nInquiries:");
assert(report.inquiries.length === 6, `6 hard inquiries total (got ${report.inquiries.length})`);

const eqInq = report.inquiries.filter(i => i.bureau === "equifax");
assert(eqInq.length === 3, `3 equifax inquiries (got ${eqInq.length})`);

const exInq = report.inquiries.filter(i => i.bureau === "experian");
assert(exInq.length === 2, `2 experian inquiries (got ${exInq.length})`);

const tuInq = report.inquiries.filter(i => i.bureau === "transunion");
assert(tuInq.length === 1, `1 transunion inquiry (got ${tuInq.length})`);

const capOneInq = report.inquiries.find(i => i.creditor === "Capital One" && i.bureau === "equifax");
assert(capOneInq !== undefined, "Capital One EQ inquiry found");
assert(capOneInq?.date === "Jun 15, 2026", `date = ${capOneInq?.date}`);
assert(capOneInq?.type === "hard", "type is hard");

// Soft inquiries should NOT appear
const softInq = report.inquiries.filter(i => i.creditor.includes("LexisNexis"));
assert(softInq.length === 0, "soft inquiries excluded");

// ── Collections ─────────────────────────────────────────────────

console.log("\nCollections:");
const collections = report.accounts.filter(a => a.category === "collection");
assert(collections.length >= 2, `at least 2 collection entries (got ${collections.length})`);
assert(collections.every(a => a.isNegative), "all collections marked negative");

// ── No errors ───────────────────────────────────────────────────

console.log("\nHealth:");
assert(report.errors.length === 0, `no errors (got ${report.errors.length})`);

// ── Summary ─────────────────────────────────────────────────────

console.log(`\n${"=".repeat(50)}`);
console.log(`  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
