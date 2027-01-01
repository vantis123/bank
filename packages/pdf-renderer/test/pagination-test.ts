/**
 * Pagination stress test: 43 negatives + 19 inquiries.
 * Renders a PDF then validates every item appears via pdftotext.
 */

import { mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

import type { CreditReport, Account, Bureau } from "@bank/parsers";
import type { Scorecard } from "@bank/funding-rules";
import { renderBankPdf } from "../src/index.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST = resolve(ROOT, "dist");
const OUT_PDF = resolve(DIST, "pagination-stress.pdf");

const BUREAU_KEYS: Bureau[] = ["equifax", "experian", "transunion"];

function fakeNegative(i: number): Account {
  const creditor = i === 0 ? "498400**" : `Fake Creditor ${i + 1}`;
  const bureaus: Account["bureaus"] = {};
  for (const b of BUREAU_KEYS) {
    bureaus[b] = {
      reported: true,
      accountStatus: "Collection",
      paymentStatus: "Collection",
      balance: 1000 + i * 100,
      pastDue: 500 + i * 50,
      creditLimit: null,
      dateOpened: "01/2022",
      accountType: "Revolving",
    };
  }
  return {
    creditor,
    category: "collection",
    isNegative: true,
    bureaus,
  } as Account;
}

function fakeReport(): CreditReport {
  const negatives = Array.from({ length: 43 }, (_, i) => fakeNegative(i));
  const inquiries = Array.from({ length: 19 }, (_, i) => ({
    date: `${String(i % 12 + 1).padStart(2, "0")}/15/2025`,
    creditor: `Inquiry Bank ${i + 1}`,
    bureau: BUREAU_KEYS[i % 3] as string,
  }));

  return {
    platform: "smartcredit",
    reportDate: "12/31/2026",
    scores: { equifax: 580, experian: 575, transunion: 590 },
    accounts: negatives,
    inquiries,
    summary: {
      transunion: { totalAccounts: 43, openAccounts: 0, closedAccounts: 0, negativeAccounts: 43, inquiryCount: 7, averageAgeMonths: 12 },
      experian: { totalAccounts: 43, openAccounts: 0, closedAccounts: 0, negativeAccounts: 43, inquiryCount: 6, averageAgeMonths: 12 },
      equifax: { totalAccounts: 43, openAccounts: 0, closedAccounts: 0, negativeAccounts: 43, inquiryCount: 6, averageAgeMonths: 12 },
    },
    warnings: [],
  } as unknown as CreditReport;
}

function fakeScorecard(): Scorecard {
  return {
    verdict: "refer-credit-repair",
    verdictSubtext: "43 negative items block funding.",
    fundingRange: "$0",
    passCount: 0,
    failCount: 9,
    mixedCount: 0,
    criteria: [],
  } as unknown as Scorecard;
}

(async () => {
  await mkdir(DIST, { recursive: true });

  console.log("Rendering pagination stress test: 43 negatives + 19 inquiries…");
  await renderBankPdf({
    report: fakeReport(),
    scorecard: fakeScorecard(),
    client: {
      name: "Pagination Test Client",
      reportDate: "12/31/2026",
      preparer: "Test",
    },
    outputPath: OUT_PDF,
    emitHtml: true,
  });
  console.log(`Written: ${OUT_PDF}`);

  // Validate with pdftotext
  let pdfText: string;
  try {
    pdfText = execSync(`pdftotext "${OUT_PDF}" -`, { encoding: "utf8" });
  } catch {
    console.log("⚠ pdftotext not available — skipping content validation");
    return;
  }

  let pass = true;

  // Check masked creditor fallback (item 0 is "498400**" → should render as "Unnamed account")
  if (!pdfText.includes("Unnamed account")) {
    console.log("FAIL: masked creditor '498400**' not rendered as 'Unnamed account'");
    pass = false;
  } else {
    console.log("✅ Masked creditor rendered as 'Unnamed account'");
  }

  // Check all 43 negative creditors appear
  for (let i = 1; i < 43; i++) {
    const name = `Fake Creditor ${i + 1}`;
    if (!pdfText.includes(name)) {
      console.log(`FAIL: negative item '${name}' not found in PDF`);
      pass = false;
    }
  }
  if (pass) console.log("✅ All 43 negative items appear in PDF");

  // Check all 19 inquiry creditors appear
  for (let i = 0; i < 19; i++) {
    const name = `Inquiry Bank ${i + 1}`;
    if (!pdfText.includes(name)) {
      console.log(`FAIL: inquiry '${name}' not found in PDF`);
      pass = false;
    }
  }
  if (pass) console.log("✅ All 19 inquiries appear in PDF");

  if (!pass) {
    process.exit(1);
  }
  console.log("\n✅ Pagination stress test PASSED");
})().catch((err) => {
  console.error("\nPagination test failed:");
  console.error(err);
  process.exit(1);
});
