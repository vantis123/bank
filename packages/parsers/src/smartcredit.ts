/**
 * SmartCredit /reports/3b text parser.
 *
 * The /reports/3b page renders bureau names (TransUnion®, Experian®, Equifax®)
 * stacked above three score values, a "Credit Report Date" field, an
 * "Account History" section with per-account rows, and an "Inquiries" section.
 *
 * This is a DIFFERENT layout from the FSN ConsumerDirect engine — parseFSNAny
 * returns null/0 on this text.
 */

import type {
  Account,
  AccountCategory,
  Bureau,
  BureauAccountDetail,
  BureauScores,
  BureauSummary,
  CreditReport,
  Inquiry,
} from "./types.ts";
import {
  categorizeBureau,
  isNegativeCategory,
  parseDollar,
  rollupCategory,
} from "./shared.ts";

const BUREAU_ORDER: readonly Bureau[] = ["transunion", "experian", "equifax"] as const;

const BUREAU_HEADER_RE =
  /TransUnion|Experian|Equifax/gi;

function emptyReport(): CreditReport {
  return {
    platform: "smartcredit",
    reportDate: null,
    referenceNumber: null,
    scores: { equifax: null, experian: null, transunion: null },
    summary: { equifax: {}, experian: {}, transunion: {} },
    accounts: [],
    inquiries: [],
    publicRecords: [],
    personalInfo: {},
    warnings: [],
    errors: [],
  };
}

export function looksLikeSmartCredit3B(text: string): boolean {
  const hasAllBureaus =
    /TransUnion/i.test(text) &&
    /Experian/i.test(text) &&
    /Equifax/i.test(text);
  const hasReportDate = /Credit Report Date/i.test(text);
  const hasAccountHistory = /Account History/i.test(text);
  return hasAllBureaus && (hasReportDate || hasAccountHistory);
}

export function parseSmartCredit(text: string): CreditReport {
  const report = emptyReport();

  if (!looksLikeSmartCredit3B(text)) {
    report.errors.push("Not a SmartCredit /reports/3b credit report");
    return report;
  }

  const lines = text.split("\n");

  parseScores(lines, report);
  parseReportDate(lines, report);
  parseSummaryStats(lines, report);
  parseAccountHistory(lines, report);
  parseInquiries(lines, report);

  return report;
}

function parseScores(lines: string[], report: CreditReport): void {
  // Bureau names appear with ® symbol, scores are 3-digit numbers nearby
  // Pattern: "TransUnion®\n...\n604\n...\nExperian®\n...\n600\n...\nEquifax®\n...\n595"
  const trimmed = lines.map((l) => l.trim());
  const bureauMap: Record<string, Bureau> = {
    transunion: "transunion",
    experian: "experian",
    equifax: "equifax",
  };

  let currentBureau: Bureau | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const line = trimmed[i] ?? "";
    const stripped = line.replace(/[®™]/g, "").toLowerCase().trim();

    if (bureauMap[stripped]) {
      currentBureau = bureauMap[stripped]!;
      continue;
    }

    if (currentBureau && !report.scores[currentBureau]) {
      const m = line.match(/^(\d{3})$/);
      if (m) {
        const score = parseInt(m[1]!, 10);
        if (score >= 300 && score <= 850) {
          report.scores[currentBureau] = score;
          currentBureau = null;
        }
      }
    }
  }
}

function parseReportDate(lines: string[], report: CreditReport): void {
  for (let i = 0; i < lines.length; i++) {
    if (/Credit Report Date/i.test(lines[i] ?? "")) {
      // Date is on the same line or next non-empty line
      const sameLine = (lines[i] ?? "").replace(/Credit Report Date[:\s]*/i, "").trim();
      if (sameLine) {
        report.reportDate = sameLine;
        return;
      }
      for (let j = i + 1; j < lines.length; j++) {
        const val = (lines[j] ?? "").trim();
        if (val) {
          report.reportDate = val;
          return;
        }
      }
    }
  }
}

function parseSummaryStats(lines: string[], report: CreditReport): void {
  const trimmed = lines.map((l) => (l ?? "").trim());
  const summaryFields: Array<{ label: string; field: keyof BureauSummary; isDollar?: boolean; isPercent?: boolean }> = [
    { label: "Total Accounts", field: "totalAccounts" },
    { label: "Open Accounts", field: "openAccounts" },
    { label: "Closed Accounts", field: "closedAccounts" },
    { label: "Total Balances", field: "totalBalance", isDollar: true },
    { label: "Total Credit Limit", field: "totalCreditLimit", isDollar: true },
    { label: "Inquiries", field: "inquiries" },
  ];

  for (const { label, field, isDollar } of summaryFields) {
    const counters: Record<string, number> = {};
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === label) {
        for (let j = i + 1; j < trimmed.length; j++) {
          const val = trimmed[j] ?? "";
          if (!val) continue;
          const bIdx = counters[label] ?? 0;
          if (bIdx >= 3) break;
          const bureau = BUREAU_ORDER[bIdx];
          if (!bureau) break;
          const n = isDollar ? parseDollar(val) : parseInt(val.replace(/[^\d]/g, ""), 10);
          if (n !== null && Number.isFinite(n)) {
            (report.summary[bureau] as any)[field] = n;
          }
          counters[label] = bIdx + 1;
          break;
        }
      }
    }
  }
}

function parseAccountHistory(lines: string[], report: CreditReport): void {
  const startIdx = lines.findIndex((l) => /^Account History/i.test(l.trim()));
  if (startIdx === -1) return;

  const inquiryIdx = lines.findIndex((l, i) => i > startIdx && /^Inquiries/i.test(l.trim()));
  const endIdx = inquiryIdx !== -1 ? inquiryIdx : lines.length;
  const section = lines.slice(startIdx, endIdx);

  // Account blocks are separated by creditor name lines followed by detail fields
  // Parse line by line looking for account patterns
  const trimmed = section.map((l) => l.trim());

  let i = 0;
  while (i < trimmed.length) {
    // Look for an account-like block — a creditor name followed by account details
    // Creditor names are typically ALL CAPS or mixed case, followed by detail fields
    const accountBlock = tryParseAccountBlock(trimmed, i);
    if (accountBlock) {
      report.accounts.push(accountBlock.account);
      i = accountBlock.nextIdx;
    } else {
      i++;
    }
  }
}

interface AccountBlockResult {
  account: Account;
  nextIdx: number;
}

const ACCOUNT_DETAIL_LABELS = new Set([
  "Account #",
  "Account Number",
  "Account Type",
  "Account Status",
  "Date Opened",
  "Balance",
  "Credit Limit",
  "High Credit",
  "Monthly Payment",
  "Past Due",
  "Payment Status",
  "Last Reported",
  "Date Closed",
  "Condition",
]);

function tryParseAccountBlock(lines: string[], startIdx: number): AccountBlockResult | null {
  // An account block starts with a line that looks like a creditor name:
  // - Not a known section header
  // - Not a detail label
  // - Followed within a few lines by detail labels
  const candidateName = lines[startIdx] ?? "";
  if (!candidateName || candidateName.length < 2) return null;
  if (/^(Account History|Inquiries|Summary|Credit Report Date|TransUnion|Experian|Equifax)/i.test(candidateName)) return null;
  if (ACCOUNT_DETAIL_LABELS.has(candidateName)) return null;

  // Check if detail labels follow within the next ~30 lines
  let hasDetails = false;
  let endIdx = startIdx + 1;
  const fields: Map<string, string[]> = new Map();

  for (let j = startIdx + 1; j < Math.min(startIdx + 50, lines.length); j++) {
    const line = lines[j] ?? "";
    if (!line) continue;

    // Check if this is the start of another account block (next creditor)
    // Heuristic: a line that doesn't match a detail label and is followed by detail labels
    if (j > startIdx + 3 && !ACCOUNT_DETAIL_LABELS.has(line) && line.length > 2) {
      // Check if next few lines have detail labels
      let nextHasDetails = false;
      for (let k = j + 1; k < Math.min(j + 5, lines.length); k++) {
        if (ACCOUNT_DETAIL_LABELS.has(lines[k] ?? "")) {
          nextHasDetails = true;
          break;
        }
      }
      if (nextHasDetails) {
        endIdx = j;
        break;
      }
    }

    // Parse field: value pairs
    for (const label of ACCOUNT_DETAIL_LABELS) {
      if (line === label || line.startsWith(label + ":") || line.startsWith(label + "\t")) {
        hasDetails = true;
        const valueOnLine = line.replace(new RegExp(`^${label.replace(/[#]/g, "\\$&")}[:\\s]*`), "").trim();
        if (valueOnLine) {
          const existing = fields.get(label) ?? [];
          existing.push(valueOnLine);
          fields.set(label, existing);
        } else {
          // Value on next line
          for (let k = j + 1; k < lines.length; k++) {
            const val = (lines[k] ?? "").trim();
            if (val && !ACCOUNT_DETAIL_LABELS.has(val)) {
              const existing = fields.get(label) ?? [];
              existing.push(val);
              fields.set(label, existing);
              break;
            }
            break;
          }
        }
        break;
      }
    }
    endIdx = j + 1;
  }

  if (!hasDetails) return null;

  // Build the account from parsed fields
  const getField = (label: string, idx = 0): string | undefined => {
    const vals = fields.get(label);
    return vals?.[idx] ?? undefined;
  };

  const bureaus: Partial<Record<Bureau, BureauAccountDetail>> = {};
  // SmartCredit /reports/3b shows one combined view, not per-bureau detail
  // Apply same detail to all three bureaus
  const detail: BureauAccountDetail = {
    accountNumber: getField("Account #") || getField("Account Number"),
    accountType: getField("Account Type"),
    accountStatus: getField("Account Status") || getField("Payment Status"),
    accountCondition: getField("Condition"),
    dateOpened: getField("Date Opened"),
    dateClosed: getField("Date Closed"),
    balance: parseDollar(getField("Balance")),
    creditLimit: parseDollar(getField("Credit Limit")),
    highCredit: parseDollar(getField("High Credit")),
    monthlyPayment: parseDollar(getField("Monthly Payment")),
    pastDue: parseDollar(getField("Past Due")),
    paymentStatus: getField("Payment Status"),
    lastReported: getField("Last Reported"),
  };

  for (const bureau of BUREAU_ORDER) {
    bureaus[bureau] = { ...detail };
  }

  const perBureauCat: Partial<Record<Bureau, AccountCategory>> = {};
  for (const bureau of BUREAU_ORDER) {
    perBureauCat[bureau] = categorizeBureau(bureaus[bureau]!);
  }

  const category = rollupCategory(perBureauCat);
  return {
    account: {
      creditor: candidateName.trim(),
      category,
      isNegative: isNegativeCategory(category),
      bureaus,
    },
    nextIdx: endIdx,
  };
}

function parseInquiries(lines: string[], report: CreditReport): void {
  const startIdx = lines.findIndex((l) => /^Inquiries$/i.test(l.trim()));
  if (startIdx === -1) return;

  const section = lines.slice(startIdx + 1);
  const trimmed = section.map((l) => l.trim());

  // Inquiries section has creditor + date pairs, sometimes with bureau context
  let currentBureau: Bureau = "transunion";
  const bureauMap: Record<string, Bureau> = {
    transunion: "transunion",
    experian: "experian",
    equifax: "equifax",
  };

  for (let i = 0; i < trimmed.length; i++) {
    const line = trimmed[i] ?? "";
    const stripped = line.replace(/[®™]/g, "").toLowerCase().trim();

    if (bureauMap[stripped]) {
      currentBureau = bureauMap[stripped]!;
      continue;
    }

    // Look for date patterns like "MM/DD/YYYY" or "MM-DD-YYYY"
    const dateMatch = line.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/);
    if (dateMatch && i > 0) {
      const creditor = trimmed[i - 1] ?? "Unknown";
      // Only add if previous line wasn't a date or bureau header
      if (creditor && !creditor.match(/^\d{1,2}[\/\-]/) && !bureauMap[creditor.toLowerCase()]) {
        report.inquiries.push({
          bureau: currentBureau,
          creditor,
          date: dateMatch[1]!,
          type: "hard",
        });
      }
    }
  }
}
