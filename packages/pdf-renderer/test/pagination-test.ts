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

  // Check all 43 negative creditors appear (in detail cards)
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

  // Check summary list truncation note appears (43 - 15 = 28 more)
  if (!pdfText.includes("28 more")) {
    console.log("FAIL: summary list truncation note '28 more' not found");
    pass = false;
  } else {
    console.log("✅ Summary list shows truncation note for overflow items");
  }

  // Validate no summary row overlaps the footer using pdftotext -bbox
  let bboxXml: string;
  try {
    bboxXml = execSync(`pdftotext -bbox "${OUT_PDF}" -`, { encoding: "utf8" });
  } catch {
    console.log("⚠ pdftotext -bbox not available — skipping footer overlap check");
    if (!pass) process.exit(1);
    console.log("\n✅ Pagination stress test PASSED");
    return;
  }

  // Letter page height = 792pt. Footer starts at ~0.3in from bottom = 792 - 21.6 = 770.4pt.
  // The footer border-top sits at about bottom 0.3in + 0.1in padding = 0.4in from bottom = 792 - 28.8 = 763.2pt.
  const FOOTER_TOP_PT = 756; // conservative: anything below this is in the footer zone
  const PAGE_HEIGHT = 792;

  // Parse bbox XML to find pages and their word positions
  const pageRegex = /<page width="[\d.]+" height="([\d.]+)">([\s\S]*?)<\/page>/g;
  let pageMatch: RegExpExecArray | null;
  let pageIdx = 0;
  const wordRegex = /<word xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">(.*?)<\/word>/g;

  while ((pageMatch = pageRegex.exec(bboxXml)) !== null) {
    pageIdx++;
    // Only check neg-summary pages (pages 4+, which are the negativePages)
    if (pageIdx < 4) continue;

    const pageContent = pageMatch[2];
    let wordMatch: RegExpExecArray | null;
    wordRegex.lastIndex = 0;

    // Collect words in the footer zone that are NOT part of the footer itself
    // Footer contains "Page N of M", "Prepared by", etc.
    const footerZoneWords: Array<{ text: string; yMax: number }> = [];
    while ((wordMatch = wordRegex.exec(pageContent)) !== null) {
      const yMax = parseFloat(wordMatch[2]);
      const text = wordMatch[3];
      if (yMax > FOOTER_TOP_PT) {
        footerZoneWords.push({ text, yMax });
      }
    }

    // Filter out actual footer text (Page, of, Prepared, by, etc.)
    const footerWords = new Set(["Page", "of", "·", "Bank", "Intelligence", "Report", "Prepared", "by", "Test"]);
    const nonFooterInZone = footerZoneWords.filter(
      (w) => !footerWords.has(w.text) && !/^\d+$/.test(w.text)
    );

    // Check if any neg-list creditor names appear in the footer zone
    for (const w of nonFooterInZone) {
      if (w.text.includes("Creditor") || w.text.includes("Collection") || w.text.includes("Charge")) {
        console.log(`FAIL: page ${pageIdx} has summary content "${w.text}" below footer line (yMax=${w.yMax.toFixed(1)}pt, limit=${FOOTER_TOP_PT}pt)`);
        pass = false;
      }
    }
  }

  if (pass) console.log("✅ No summary rows overlap the footer zone");

  if (!pass) {
    process.exit(1);
  }
  console.log("\n✅ Pagination stress test PASSED");
})().catch((err) => {
  console.error("\nPagination test failed:");
  console.error(err);
  process.exit(1);
});
