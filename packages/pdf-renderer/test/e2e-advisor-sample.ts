/**
 * Renders a sample PDF that includes the account advisor section.
 * Uses synthetic data — no real client information.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { renderBankPdf } from "../src/index.js";
import { computeScorecard } from "@bank/funding-rules";
import { analyzeAccounts } from "@bank/funding-rules";
import type { CreditReport, Account } from "@bank/parsers";

const __dirname = dirname(fileURLToPath(import.meta.url));

function makeAccount(overrides: Partial<Account> & { creditor: string }): Account {
  return { category: "current", isNegative: false, bureaus: {}, ...overrides };
}

const report: CreditReport = {
  platform: "fsn",
  reportDate: "2027-01-01",
  referenceNumber: null,
  scores: { equifax: 695, experian: 702, transunion: 688 },
  summary: {
    equifax: { openAccounts: 4, averageAgeMonths: 28, inquiries: 2, totalBalance: 22400, totalCreditLimit: 36000 },
    experian: { openAccounts: 4, averageAgeMonths: 26, inquiries: 1, totalBalance: 22400, totalCreditLimit: 36000 },
    transunion: { openAccounts: 3, averageAgeMonths: 24, inquiries: 3, totalBalance: 20400, totalCreditLimit: 33000 },
  },
  accounts: [
    makeAccount({
      creditor: "DISCOVER BANK",
      bureaus: {
        equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6500, balance: 1800, dateOpened: "2023-08-15", ownership: "Individual", paymentHistory: [{ month: "2026-12", code: "OK" }] },
        experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6500, balance: 1800, dateOpened: "2023-08-15", ownership: "Individual" },
        transunion: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6500, balance: 1800, dateOpened: "2023-08-15", ownership: "Individual" },
      },
    }),
    makeAccount({
      creditor: "CAPITAL ONE",
      bureaus: {
        equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 2400, dateOpened: "2024-03-01", ownership: "Individual" },
        experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 2400, dateOpened: "2024-03-01", ownership: "Individual" },
        transunion: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 2400, dateOpened: "2024-03-01", ownership: "Individual" },
      },
    }),
    makeAccount({
      creditor: "TOYOTA MOTOR CREDIT",
      bureaus: {
        equifax: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 22000, balance: 16200, dateOpened: "2023-01-10", ownership: "Individual", paymentHistory: [{ month: "2026-12", code: "OK" }] },
        experian: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 22000, balance: 16200, dateOpened: "2023-01-10", ownership: "Individual" },
        transunion: { accountType: "Auto Loan", accountCondition: "OPEN", creditLimit: 22000, balance: 16200, dateOpened: "2023-01-10", ownership: "Individual" },
      },
    }),
    makeAccount({
      creditor: "BUILDER BANK",
      bureaus: {
        equifax: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 1100, balance: 600, dateOpened: "2025-06-01", ownership: "Individual" },
        experian: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 1100, balance: 600, dateOpened: "2025-06-01", ownership: "Individual" },
      },
    }),
    makeAccount({
      creditor: "COLLECTION AGENCY LLC",
      category: "collection",
      isNegative: true,
      bureaus: {
        equifax: { accountType: "Collection", accountStatus: "Collection", balance: 1200, dateOpened: "2024-11-01" },
        transunion: { accountType: "Collection", accountStatus: "Collection", balance: 1200, dateOpened: "2024-11-01" },
      },
    }),
  ],
  inquiries: [
    { bureau: "equifax", creditor: "CHASE BANK", date: "2026-10-15", type: "hard" },
    { bureau: "transunion", creditor: "CITI BANK", date: "2026-09-01", type: "hard" },
  ],
  publicRecords: [],
  personalInfo: {
    name: { equifax: "JANE A MARTINEZ", experian: "JANE A MARTINEZ", transunion: "JANE A MARTINEZ" },
  },
  warnings: [],
  errors: [],
};

async function main() {
  const scorecard = computeScorecard(report);
  const advisor = analyzeAccounts(report);

  const outDir = resolve(__dirname, "..", "sample");
  await mkdir(outDir, { recursive: true });
  const outPath = resolve(outDir, "sample-advisor-report.pdf");

  await renderBankPdf({
    report,
    scorecard,
    advisor,
    client: {
      name: "Jane Martinez",
      preparer: "Demo User",
      phone: "(555) 123-4567",
      email: "demo@example.com",
    },
    outputPath: outPath,
    emitHtml: true,
  });

  console.log(`Sample PDF rendered: ${outPath}`);
  console.log(`Verdict: ${scorecard.verdict} (${scorecard.fundingRange})`);
  console.log(`Credit Builder Advisor: ${advisor.presentCount}/${advisor.totalCount} builder types detected`);
  console.log(`Recommendations: ${advisor.recommendations.length}`);
  for (const rec of advisor.recommendations) {
    console.log(`  [P${rec.priority}] ${rec.action}: ${rec.target}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
