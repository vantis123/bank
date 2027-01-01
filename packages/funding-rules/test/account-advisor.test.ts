/**
 * Tests for the account advisor — synthetic data only.
 */

import { strict as assert } from "node:assert";
import { analyzeAccounts } from "../src/account-advisor.js";
import type { CreditReport, Account, Bureau } from "@bank/parsers";

function makeAccount(overrides: Partial<Account> & { creditor: string }): Account {
  return {
    category: "current",
    isNegative: false,
    bureaus: {},
    ...overrides,
  };
}

function syntheticReport(): CreditReport {
  const bureaus: Bureau[] = ["equifax", "experian", "transunion"];
  return {
    platform: "fsn",
    reportDate: "2027-01-01",
    scores: { equifax: 720, experian: 715, transunion: 710 },
    summary: {
      equifax: { openAccounts: 5, averageAgeMonths: 42, inquiries: 1 },
      experian: { openAccounts: 5, averageAgeMonths: 40, inquiries: 0 },
      transunion: { openAccounts: 5, averageAgeMonths: 38, inquiries: 1 },
    },
    accounts: [
      makeAccount({
        creditor: "DISCOVER BANK",
        bureaus: {
          equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 8000, balance: 1200, dateOpened: "2021-03-15", ownership: "Individual", paymentHistory: [{ month: "2026-12", code: "OK" }] },
          experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 8000, balance: 1200, dateOpened: "2021-03-15", ownership: "Individual" },
          transunion: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 8000, balance: 1200, dateOpened: "2021-03-15", ownership: "Individual" },
        },
      }),
      makeAccount({
        creditor: "CAPITAL ONE",
        bureaus: {
          equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 400, dateOpened: "2023-06-01", ownership: "Individual" },
          experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 400, dateOpened: "2023-06-01", ownership: "Individual" },
          transunion: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 3000, balance: 400, dateOpened: "2023-06-01", ownership: "Individual" },
        },
      }),
      makeAccount({
        creditor: "CHASE BANK",
        bureaus: {
          equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 12000, balance: 2000, dateOpened: "2019-01-10", ownership: "Individual" },
          experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 12000, balance: 2000, dateOpened: "2019-01-10", ownership: "Individual" },
        },
      }),
      makeAccount({
        creditor: "TOYOTA FINANCIAL",
        bureaus: {
          equifax: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 25000, balance: 18000, dateOpened: "2022-09-01", ownership: "Individual" },
          transunion: { accountType: "Installment", accountCondition: "OPEN", creditLimit: 25000, balance: 18000, dateOpened: "2022-09-01", ownership: "Individual" },
        },
      }),
      makeAccount({
        creditor: "AMEX",
        bureaus: {
          equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6000, balance: 0, dateOpened: "2018-05-20", ownership: "AUTHORIZED USER" },
          experian: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6000, balance: 0, dateOpened: "2018-05-20", ownership: "AUTHORIZED USER" },
          transunion: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 6000, balance: 0, dateOpened: "2018-05-20", ownership: "AUTHORIZED USER" },
        },
      }),
    ],
    inquiries: [],
    publicRecords: [],
    personalInfo: {},
    warnings: [],
    errors: [],
  };
}

// ── Test: strong profile ──────────────────────────────────────────

{
  const report = syntheticReport();
  const result = analyzeAccounts(report);

  assert(result.inventory.revolving.length >= 3, "Should detect 3+ revolving accounts");
  assert(result.inventory.authorizedUser.length >= 1, "Should detect AU line");
  assert(result.inventory.totalOpen >= 4, "Should have 4+ open accounts");
  assert(result.metCount >= 7, `Expected 7+ requirements met, got ${result.metCount}`);
  assert(result.summary.length > 0, "Summary should be non-empty");
  console.log("✓ Strong profile: detected accounts and requirements correctly");
}

// ── Test: weak profile ────────────────────────────────────────────

{
  const report: CreditReport = {
    platform: "fsn",
    reportDate: "2027-01-01",
    scores: { equifax: 640, experian: 635, transunion: 630 },
    summary: {
      equifax: { openAccounts: 1, averageAgeMonths: 8, inquiries: 4 },
      experian: { openAccounts: 1, averageAgeMonths: 8, inquiries: 3 },
      transunion: { openAccounts: 1, averageAgeMonths: 8, inquiries: 5 },
    },
    accounts: [
      makeAccount({
        creditor: "CREDIT ONE BANK",
        bureaus: {
          equifax: { accountType: "Revolving", accountCondition: "OPEN", creditLimit: 500, balance: 400, dateOpened: "2026-05-01", ownership: "Individual" },
        },
      }),
    ],
    inquiries: [],
    publicRecords: [],
    personalInfo: {},
    warnings: [],
    errors: [],
  };

  const result = analyzeAccounts(report);

  assert(result.inventory.revolving.length === 1, "Should detect 1 revolving");
  assert(result.inventory.totalOpen === 1, "Only 1 open account");
  assert(result.recommendations.length >= 3, `Expected 3+ recs, got ${result.recommendations.length}`);

  const hasOpenCard = result.recommendations.some((r) => r.action === "open" && r.accountType.includes("Credit card"));
  assert(hasOpenCard, "Should recommend opening more cards");

  const hasPaydown = result.recommendations.some((r) => r.action === "pay-down");
  assert(hasPaydown, "Should recommend paying down the over-utilized card");

  console.log("✓ Weak profile: generates correct recommendations");
}

// ── Test: empty profile ───────────────────────────────────────────

{
  const report: CreditReport = {
    platform: "fsn",
    reportDate: "2027-01-01",
    scores: { equifax: null, experian: null, transunion: null },
    summary: {
      equifax: {},
      experian: {},
      transunion: {},
    },
    accounts: [],
    inquiries: [],
    publicRecords: [],
    personalInfo: {},
    warnings: [],
    errors: [],
  };

  const result = analyzeAccounts(report);

  assert(result.inventory.totalOpen === 0, "No open accounts");
  assert(result.metCount <= 1, `Expected at most 1 requirement met on empty profile, got ${result.metCount}`);
  assert(result.recommendations.length >= 2, "Should still recommend opening accounts");
  console.log("✓ Empty profile: handles gracefully");
}

console.log("\nAll account-advisor tests passed.");
