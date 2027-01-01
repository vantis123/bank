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
  // Bureau names appear stacked (TransUnion, Experian, Equifax) THEN three
  // score values in that same TU, EX, EQ order.  Collect all bureau-name
  // positions, then read the scores that follow the last name.
  const trimmed = lines.map((l) => l.trim());
  const bureauMap: Record<string, Bureau> = {
    transunion: "transunion",
    experian: "experian",
    equifax: "equifax",
  };

  const nameIndices: number[] = [];
  const nameOrder: Bureau[] = [];
  for (let i = 0; i < trimmed.length; i++) {
    const stripped = (trimmed[i] ?? "").replace(/[®™]/g, "").toLowerCase().trim();
    if (bureauMap[stripped] && nameOrder.length < 3) {
      nameIndices.push(i);
      nameOrder.push(bureauMap[stripped]!);
    }
  }

  if (nameIndices.length < 3) return;

  // Scores follow after the last stacked bureau name
  const searchStart = nameIndices[nameIndices.length - 1]! + 1;
  let assigned = 0;
  for (let i = searchStart; i < trimmed.length && assigned < 3; i++) {
    const m = (trimmed[i] ?? "").match(/^(\d{3})$/);
    if (m) {
      const score = parseInt(m[1]!, 10);
      if (score >= 300 && score <= 850) {
        report.scores[nameOrder[assigned]!] = score;
        assigned++;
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
  const summaryFields: Array<{ label: string; field: keyof BureauSummary; isDollar?: boolean }> = [
    { label: "Total Accounts", field: "totalAccounts" },
    { label: "Open Accounts", field: "openAccounts" },
    { label: "Closed Accounts", field: "closedAccounts" },
    { label: "Total Balances", field: "totalBalance", isDollar: true },
    { label: "Total Credit Limit", field: "totalCreditLimit", isDollar: true },
    { label: "Inquiries", field: "inquiries" },
  ];

  for (const { label, field, isDollar } of summaryFields) {
    // Try each occurrence of this label; use the first one that yields 3 numeric values.
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] !== label) continue;
      const values: { bureau: Bureau; n: number }[] = [];
      for (let j = i + 1; j < trimmed.length && values.length < 3; j++) {
        const val = trimmed[j] ?? "";
        if (!val) continue;
        if (summaryFields.some((f) => f.label === val) || /^Account History$/i.test(val)) break;
        const bureau = BUREAU_ORDER[values.length];
        if (!bureau) break;
        const n = isDollar ? parseDollar(val) : parseInt(val.replace(/[^\d]/g, ""), 10);
        if (n !== null && Number.isFinite(n)) {
          values.push({ bureau, n });
        } else {
          break;
        }
      }
      if (values.length === 3) {
        for (const { bureau, n } of values) {
          (report.summary[bureau] as any)[field] = n;
        }
        break;
      }
    }
  }
}

function parseAccountHistory(lines: string[], report: CreditReport): void {
  // Use the LAST "Account History" heading — the first may be side-nav.
  let startIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^Account History/i.test((lines[i] ?? "").trim())) startIdx = i;
  }
  if (startIdx === -1) return;

  // Likewise use the LAST "Inquiries" heading after the accounts section.
  let inquiryIdx = -1;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^Inquiries$/i.test((lines[i] ?? "").trim())) inquiryIdx = i;
  }
  const endIdx = inquiryIdx !== -1 ? inquiryIdx : lines.length;
  const section = lines.slice(startIdx, endIdx);
  const trimmed = section.map((l) => l.trim());

  // Split accounts on "Account Number" or "Account #" labels — each marks one account.
  // The creditor name is the non-empty, non-label line(s) above the Account Number label.
  const accountNumIndices: number[] = [];
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "Account Number" || trimmed[i] === "Account #") {
      accountNumIndices.push(i);
    }
  }

  for (let a = 0; a < accountNumIndices.length; a++) {
    const acctNumIdx = accountNumIndices[a]!;
    const blockEnd = a + 1 < accountNumIndices.length
      ? accountNumIndices[a + 1]!
      : trimmed.length;

    // Find creditor name: scan backwards from acctNumIdx for the first non-empty,
    // non-label line (stop at previous block boundary or section header).
    const prevBoundary = a > 0 ? accountNumIndices[a - 1]! : 0;
    let creditor = "Unknown";
    for (let j = acctNumIdx - 1; j >= prevBoundary; j--) {
      const line = trimmed[j] ?? "";
      if (!line) continue;
      if (ACCOUNT_DETAIL_LABELS.has(line)) continue;
      if (/^(Account History|Inquiries|Summary|Credit Report Date)/i.test(line)) continue;
      creditor = line;
      break;
    }

    // Parse fields from acctNumIdx through blockEnd
    const fields: Map<string, string> = new Map();
    for (let j = acctNumIdx; j < blockEnd; j++) {
      const line = trimmed[j] ?? "";
      if (!line) continue;
      for (const label of ACCOUNT_DETAIL_LABELS) {
        if (line === label || line.startsWith(label + ":") || line.startsWith(label + "\t")) {
          const valueOnLine = line.slice(label.length).replace(/^[:\s]+/, "").trim();
          if (valueOnLine) {
            if (!fields.has(label)) fields.set(label, valueOnLine);
          } else {
            // Value on the next non-empty line
            for (let k = j + 1; k < blockEnd; k++) {
              const val = (trimmed[k] ?? "").trim();
              if (val && !ACCOUNT_DETAIL_LABELS.has(val)) {
                if (!fields.has(label)) fields.set(label, val);
                break;
              }
              if (ACCOUNT_DETAIL_LABELS.has(val)) break;
            }
          }
          break;
        }
      }
    }

    const getField = (label: string): string | undefined => fields.get(label);

    const detail: BureauAccountDetail = {
      accountNumber: getField("Account #") || getField("Account Number"),
      accountType: getField("Account Type"),
      accountStatus: getField("Account Status") || getField("Payment Status"),
      accountCondition: getField("Condition"),
      dateOpened: getField("Date Opened"),
      dateClosed: getField("Date Closed") || getField("Closed Date"),
      balance: parseDollar(getField("Balance") || getField("Balance Owed")),
      creditLimit: parseDollar(getField("Credit Limit")),
      highCredit: parseDollar(getField("High Credit") || getField("High Balance")),
      monthlyPayment: parseDollar(getField("Monthly Payment")),
      pastDue: parseDollar(getField("Past Due")),
      paymentStatus: getField("Payment Status"),
      lastReported: getField("Last Reported"),
    };

    const bureaus: Partial<Record<Bureau, BureauAccountDetail>> = {};
    for (const bureau of BUREAU_ORDER) {
      bureaus[bureau] = { ...detail };
    }

    const perBureauCat: Partial<Record<Bureau, AccountCategory>> = {};
    for (const bureau of BUREAU_ORDER) {
      perBureauCat[bureau] = categorizeBureau(bureaus[bureau]!);
    }

    const category = rollupCategory(perBureauCat);
    report.accounts.push({
      creditor,
      category,
      isNegative: isNegativeCategory(category),
      bureaus,
    });
  }
}

const ACCOUNT_DETAIL_LABELS = new Set([
  "Account #",
  "Account Number",
  "Account Type",
  "Account Status",
  "Date Opened",
  "Balance",
  "Balance Owed",
  "Credit Limit",
  "High Credit",
  "High Balance",
  "Monthly Payment",
  "Past Due",
  "Payment Status",
  "Last Reported",
  "Date Closed",
  "Closed Date",
  "Condition",
]);

function parseInquiries(lines: string[], report: CreditReport): void {
  // Use the LAST "Inquiries" heading — the first may be side-nav.
  let startIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^Inquiries$/i.test((lines[i] ?? "").trim())) startIdx = i;
  }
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
