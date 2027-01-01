/**
 * Credit Builder Advisor — analyzes a parsed credit report and identifies
 * which credit-builder account types are present or missing, then suggests
 * what to add next in a recommended order.
 *
 * Categories: secured card, credit-builder loan (installment), rent/utility
 * reporting, authorized-user tradeline, installment builder.
 *
 * No lender names, no funding thresholds, no brand recommendations.
 */

import type {
  Account,
  Bureau,
  CreditReport,
} from "@bank/parsers";

const BUREAUS: readonly Bureau[] = ["equifax", "experian", "transunion"] as const;

// ── Account type classification ──────────────────────────────────

export type TradelineType =
  | "revolving"
  | "installment"
  | "auto"
  | "mortgage"
  | "student"
  | "authorized-user"
  | "other";

export interface ClassifiedAccount {
  creditor: string;
  type: TradelineType;
  isOpen: boolean;
  isNegative: boolean;
  ownership: string;
  ageMonths: number | null;
  highestLimit: number | null;
  highestBalance: number | null;
  utilization: number | null;
  hasLatePayments: boolean;
  bureausReporting: Bureau[];
}

export interface AccountInventory {
  revolving: ClassifiedAccount[];
  installment: ClassifiedAccount[];
  auto: ClassifiedAccount[];
  mortgage: ClassifiedAccount[];
  student: ClassifiedAccount[];
  authorizedUser: ClassifiedAccount[];
  other: ClassifiedAccount[];
  totalOpen: number;
  totalClosed: number;
  oldestAccountMonths: number | null;
  averageAgeMonths: number | null;
  highestSingleLimit: number | null;
}

// ── Credit builder types ─────────────────────────────────────────

export type BuilderType =
  | "secured-card"
  | "credit-builder-loan"
  | "rent-utility-reporting"
  | "authorized-user"
  | "installment-builder";

export type BuilderStatus = "present" | "missing";

export interface BuilderCheck {
  type: BuilderType;
  label: string;
  status: BuilderStatus;
  detail: string;
}

// ── Recommendation types ──────────────────────────────────────────

export type ActionType = "open" | "add-au" | "fix" | "pay-down" | "request-cli";

export interface Recommendation {
  action: ActionType;
  priority: number;
  accountType: string;
  target: string;
  reason: string;
  existingAccount?: string;
}

export interface AccountAdvisorResult {
  inventory: AccountInventory;
  builders: BuilderCheck[];
  recommendations: Recommendation[];
  summary: string;
  presentCount: number;
  totalCount: number;
}

// ── Main entry point ──────────────────────────────────────────────

export function analyzeAccounts(report: CreditReport): AccountAdvisorResult {
  const inventory = buildInventory(report);
  const builders = detectBuilders(inventory);
  const recommendations = generateRecommendations(inventory, builders);
  const presentCount = builders.filter((b) => b.status === "present").length;

  const summary = buildSummary(inventory, presentCount, builders.length, recommendations);

  return {
    inventory,
    builders,
    recommendations,
    summary,
    presentCount,
    totalCount: builders.length,
  };
}

// ── Inventory builder ─────────────────────────────────────────────

function classifyType(a: Account): TradelineType {
  for (const b of BUREAUS) {
    const d = a.bureaus[b];
    if (!d) continue;

    const ownership = (d.ownership ?? "").toUpperCase();
    if (ownership.includes("AUTHORIZED")) return "authorized-user";

    const t = (d.accountType ?? "").toUpperCase();
    const detail = (d.accountTypeDetail ?? "").toUpperCase();
    const loan = (d.loanType ?? "").toUpperCase();
    const combined = `${t} ${detail} ${loan}`;

    if (combined.includes("REVOLVING") || combined.includes("CREDIT CARD") || combined.includes("CHARGE ACCOUNT"))
      return "revolving";
    if (combined.includes("MORTGAGE") || combined.includes("HOME LOAN") || combined.includes("FHA") || combined.includes("VA LOAN"))
      return "mortgage";
    if (combined.includes("AUTO") || combined.includes("VEHICLE") || combined.includes("CAR LOAN"))
      return "auto";
    if (combined.includes("STUDENT") || combined.includes("EDUCATION"))
      return "student";
    if (combined.includes("INSTALLMENT"))
      return "installment";
  }

  const creditor = a.creditor.toUpperCase();
  const cat = String(a.category ?? "").toUpperCase();
  if (creditor.includes("CARD") || creditor.includes("VISA") || creditor.includes("MASTERCARD") ||
      creditor.includes("AMEX") || creditor.includes("DISCOVER") || cat === "REVOLVING")
    return "revolving";
  if (creditor.includes("AUTO") || creditor.includes("VEHICLE") || creditor.includes("MOTOR") ||
      creditor.includes("CAR "))
    return "auto";
  if (creditor.includes("MORTGAGE") || creditor.includes("HOME LOAN"))
    return "mortgage";
  if (creditor.includes("STUDENT") || creditor.includes("EDUCATION") || creditor.includes("NAVIENT") ||
      creditor.includes("SALLIE") || creditor.includes("NELNET"))
    return "student";

  for (const b of BUREAUS) {
    const d = a.bureaus[b];
    if (d?.creditLimit && d.creditLimit > 0) return "revolving";
  }

  return "other";
}

function classifyAccount(a: Account): ClassifiedAccount {
  const type = classifyType(a);
  const bureausReporting: Bureau[] = [];
  let highestLimit: number | null = null;
  let highestBalance: number | null = null;
  let ageMonths: number | null = null;
  let isOpen = false;
  let ownership = "Individual";
  let hasLatePayments = false;

  for (const b of BUREAUS) {
    const d = a.bureaus[b];
    if (!d) continue;
    bureausReporting.push(b);

    if (d.creditLimit != null && (highestLimit === null || d.creditLimit > highestLimit))
      highestLimit = d.creditLimit;
    if (d.balance != null && (highestBalance === null || d.balance > highestBalance))
      highestBalance = d.balance;

    if (d.dateOpened) {
      const months = monthsSince(d.dateOpened);
      if (months !== null && (ageMonths === null || months > ageMonths))
        ageMonths = months;
    }

    const condition = (d.accountCondition ?? d.accountStatus ?? "").toUpperCase();
    if (condition.includes("OPEN") || condition.includes("CURRENT") || condition.includes("PAYS AS AGREED"))
      isOpen = true;

    if (d.ownership) ownership = d.ownership;

    if (d.paymentHistory) {
      for (const entry of d.paymentHistory) {
        if (entry.code !== "OK" && entry.code !== "ND" && entry.code !== "--")
          hasLatePayments = true;
      }
    }
    const ps = (d.paymentStatus ?? "").toUpperCase();
    if (/\b(LATE|30\s*DAYS|60\s*DAYS|90\s*DAYS|120\s*DAYS|150\s*DAYS|180\s*DAYS|PAST\s*DUE)\b/.test(ps))
      hasLatePayments = true;
  }

  if (a.category === "current") isOpen = true;
  if (a.category === "closed") isOpen = false;

  const catStr = String(a.category ?? "");
  if (/^late\d+$/.test(catStr)) hasLatePayments = true;

  let utilization: number | null = null;
  for (const b of BUREAUS) {
    const d = a.bureaus[b];
    if (!d) continue;
    const lim = d.creditLimit;
    const bal = d.balance;
    if (lim && lim > 0 && bal != null) {
      const pct = Math.round((bal / lim) * 100);
      if (utilization === null || pct > utilization) utilization = pct;
    }
  }

  return {
    creditor: a.creditor,
    type,
    isOpen,
    isNegative: a.isNegative,
    ownership,
    ageMonths,
    highestLimit,
    highestBalance,
    utilization,
    hasLatePayments,
    bureausReporting,
  };
}

function buildInventory(report: CreditReport): AccountInventory {
  const classified = report.accounts.map(classifyAccount);

  const byType = (t: TradelineType) => classified.filter((c) => c.type === t);
  const openAccounts = classified.filter((c) => c.isOpen && !c.isNegative);

  const ages = openAccounts.map((c) => c.ageMonths).filter((m): m is number => m !== null);
  const limits = classified.map((c) => c.highestLimit).filter((l): l is number => l !== null);

  return {
    revolving: byType("revolving"),
    installment: byType("installment"),
    auto: byType("auto"),
    mortgage: byType("mortgage"),
    student: byType("student"),
    authorizedUser: byType("authorized-user"),
    other: byType("other"),
    totalOpen: openAccounts.length,
    totalClosed: classified.filter((c) => !c.isOpen).length,
    oldestAccountMonths: ages.length > 0 ? Math.max(...ages) : null,
    averageAgeMonths: ages.length > 0 ? Math.round(ages.reduce((s, a) => s + a, 0) / ages.length) : null,
    highestSingleLimit: limits.length > 0 ? Math.max(...limits) : null,
  };
}

// ── Credit builder detection ─────────────────────────────────────

function detectBuilders(inv: AccountInventory): BuilderCheck[] {
  const openRevolving = inv.revolving.filter((a) => a.isOpen && !a.isNegative);
  const hasSecuredCard = openRevolving.some(
    (a) => a.highestLimit !== null && a.highestLimit > 0 && a.highestLimit <= 3000,
  );
  const hasAnyRevolving = openRevolving.length > 0;

  const openInstallment = [...inv.installment, ...inv.auto, ...inv.student].filter(
    (a) => a.isOpen && !a.isNegative,
  );
  const hasCreditBuilderLoan = openInstallment.some(
    (a) => a.highestLimit !== null && a.highestLimit <= 5000,
  );
  const hasAnyInstallment = openInstallment.length > 0;

  const allOpen = [
    ...inv.revolving, ...inv.installment, ...inv.auto,
    ...inv.mortgage, ...inv.student, ...inv.authorizedUser, ...inv.other,
  ].filter((a) => a.isOpen && !a.isNegative);
  const hasRentUtility = allOpen.some((a) => {
    const name = a.creditor.toUpperCase();
    return (
      name.includes("RENT") ||
      name.includes("UTILITY") ||
      name.includes("ELECTRIC") ||
      name.includes("GAS") ||
      name.includes("WATER") ||
      name.includes("TELECOM") ||
      name.includes("PHONE")
    );
  });

  const openAUs = inv.authorizedUser.filter((a) => a.isOpen && !a.isNegative);
  const hasAU = openAUs.length > 0;
  const hasAgedAU = openAUs.some((a) => a.ageMonths !== null && a.ageMonths >= 60);

  const hasInstallmentBuilder = openInstallment.length > 0;

  return [
    {
      type: "secured-card",
      label: "Secured credit card",
      status: hasAnyRevolving ? "present" : "missing",
      detail: hasAnyRevolving
        ? `${openRevolving.length} open revolving account${openRevolving.length > 1 ? "s" : ""}`
        : "No open revolving accounts found",
    },
    {
      type: "credit-builder-loan",
      label: "Credit-builder loan",
      status: hasCreditBuilderLoan || hasAnyInstallment ? "present" : "missing",
      detail: hasAnyInstallment
        ? `${openInstallment.length} open installment account${openInstallment.length > 1 ? "s" : ""}`
        : "No installment accounts found",
    },
    {
      type: "rent-utility-reporting",
      label: "Rent or utility reporting",
      status: hasRentUtility ? "present" : "missing",
      detail: hasRentUtility
        ? "Rent or utility tradeline detected"
        : "No rent or utility reporting found — adding one can boost account count and age",
    },
    {
      type: "authorized-user",
      label: "Authorized-user tradeline",
      status: hasAU ? "present" : "missing",
      detail: hasAU
        ? hasAgedAU
          ? `${openAUs.length} AU line${openAUs.length > 1 ? "s" : ""} (includes aged account 5+ years)`
          : `${openAUs.length} AU line${openAUs.length > 1 ? "s" : ""} (under 5 years — an older AU would help average age)`
        : "No authorized-user tradelines — being added to a family member's aged card boosts average account age",
    },
    {
      type: "installment-builder",
      label: "Installment builder account",
      status: hasInstallmentBuilder ? "present" : "missing",
      detail: hasInstallmentBuilder
        ? `${openInstallment.length} installment-type account${openInstallment.length > 1 ? "s" : ""} contributing to credit mix`
        : "No installment accounts — adding one improves credit mix, which factors into scoring",
    },
  ];
}

// ── Recommendation generator ─────────────────────────────────────

function generateRecommendations(
  inv: AccountInventory,
  builders: BuilderCheck[],
): Recommendation[] {
  const recs: Recommendation[] = [];
  const missing = new Set(builders.filter((b) => b.status === "missing").map((b) => b.type));

  if (missing.has("secured-card")) {
    recs.push({
      action: "open",
      priority: 1,
      accountType: "Secured credit card",
      target: "Open a secured credit card to start building revolving credit history",
      reason: "A secured card is the most accessible way to establish or rebuild revolving credit. Look for one that reports to all three bureaus.",
    });
  }

  const openRevolving = inv.revolving.filter((a) => a.isOpen && !a.isNegative);
  if (openRevolving.length > 0 && openRevolving.length < 3) {
    recs.push({
      action: "open",
      priority: 2,
      accountType: "Additional revolving account",
      target: `Open ${3 - openRevolving.length} more revolving account${3 - openRevolving.length > 1 ? "s" : ""}`,
      reason: "Having at least 3 open revolving accounts strengthens your credit profile and demonstrates responsible credit management.",
    });
  }

  if (missing.has("credit-builder-loan")) {
    recs.push({
      action: "open",
      priority: 2,
      accountType: "Credit-builder loan",
      target: "Open a credit-builder loan to add installment credit to your profile",
      reason: "A credit-builder loan adds the installment account type to your credit mix, which scoring models factor into your score.",
    });
  }

  const overUtilCards = inv.revolving.filter(
    (a) => a.isOpen && !a.isNegative && a.utilization !== null && a.utilization > 30,
  );
  for (const card of overUtilCards) {
    recs.push({
      action: "pay-down",
      priority: 1,
      accountType: "Pay down balance",
      target: `Reduce ${card.creditor} to under 30% utilization`,
      reason: `Currently at ${card.utilization}% ($${(card.highestBalance ?? 0).toLocaleString("en-US")} / $${(card.highestLimit ?? 0).toLocaleString("en-US")}). Keeping each card under 30% helps your score.`,
      existingAccount: card.creditor,
    });
  }

  if (missing.has("authorized-user")) {
    recs.push({
      action: "add-au",
      priority: 3,
      accountType: "Authorized-user tradeline",
      target: "Get added as an authorized user on an aged account",
      reason: "Being added to a family member's card that is 5+ years old with perfect payment history instantly boosts your average account age.",
    });
  }

  if (missing.has("rent-utility-reporting")) {
    recs.push({
      action: "open",
      priority: 4,
      accountType: "Rent or utility reporting",
      target: "Add rent or utility payments to your credit file",
      reason: "Services exist that report your existing rent or utility payments to the bureaus, adding another positive tradeline without opening new credit.",
    });
  }

  const allOpen = [
    ...inv.revolving, ...inv.installment, ...inv.auto,
    ...inv.mortgage, ...inv.student, ...inv.authorizedUser, ...inv.other,
  ].filter((a) => a.isOpen && !a.isNegative);
  const bureauHits = new Set<Bureau>();
  for (const a of allOpen) {
    for (const b of a.bureausReporting) bureauHits.add(b);
  }
  if (bureauHits.size < 3) {
    recs.push({
      action: "open",
      priority: 3,
      accountType: "Account reporting to all 3 bureaus",
      target: "Fill bureau reporting gaps",
      reason: `Your accounts are only reporting to ${bureauHits.size} of 3 bureaus. Open an account that reports to all three, or contact existing creditors to request broader reporting.`,
    });
  }

  const withLates = [...inv.revolving, ...inv.installment, ...inv.auto, ...inv.mortgage, ...inv.student, ...inv.other]
    .filter((a) => a.isOpen && a.hasLatePayments);
  for (const a of withLates) {
    recs.push({
      action: "fix",
      priority: 1,
      accountType: "Late-payment resolution",
      target: `Address late payment on ${a.creditor}`,
      reason: "Contact the creditor and request a goodwill removal of the late payment mark. Explain the circumstances and your otherwise strong payment history.",
      existingAccount: a.creditor,
    });
  }

  recs.sort((a, b) => a.priority - b.priority);
  return recs;
}

// ── Summary builder ──────────────────────────────────────────────

function buildSummary(
  inv: AccountInventory,
  presentCount: number,
  totalCount: number,
  recs: Recommendation[],
): string {
  const parts: string[] = [];
  parts.push(`${presentCount} of ${totalCount} credit-builder types detected in your report.`);

  const openRev = inv.revolving.filter((a) => a.isOpen && !a.isNegative).length;
  const openInst = [...inv.installment, ...inv.auto, ...inv.mortgage, ...inv.student].filter((a) => a.isOpen && !a.isNegative).length;
  const aus = inv.authorizedUser.filter((a) => a.isOpen && !a.isNegative).length;
  parts.push(`Profile: ${openRev} revolving, ${openInst} installment-type, ${aus} authorized-user lines open.`);

  if (inv.averageAgeMonths !== null) {
    parts.push(`Average account age: ${formatMonths(inv.averageAgeMonths)}.`);
  }
  if (inv.highestSingleLimit !== null) {
    parts.push(`Highest single card limit: $${inv.highestSingleLimit.toLocaleString("en-US")}.`);
  }

  if (recs.length > 0) {
    const p1 = recs.filter((r) => r.priority === 1);
    if (p1.length > 0) {
      parts.push(`Top priority: ${p1.map((r) => r.target).join("; ")}.`);
    }
  } else {
    parts.push("All credit-builder types are present. Profile is well-diversified.");
  }

  return parts.join(" ");
}

// ── Helpers ───────────────────────────────────────────────────────

function monthsSince(dateStr: string): number | null {
  let d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    const mmYyyy = dateStr.match(/^(\d{1,2})[/\-](\d{4})$/);
    if (mmYyyy) {
      d = new Date(Number(mmYyyy[2]), Number(mmYyyy[1]) - 1, 1);
    } else {
      const monYyyy = dateStr.match(/^([A-Za-z]+)\s+(\d{4})$/);
      if (monYyyy) {
        d = new Date(`${monYyyy[1]} 1, ${monYyyy[2]}`);
      }
    }
  }
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  return (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
}

function formatMonths(m: number): string {
  if (m < 12) return `${m} months`;
  const y = Math.floor(m / 12);
  const rem = m % 12;
  if (rem === 0) return `${y} year${y > 1 ? "s" : ""}`;
  return `${y}y ${rem}m`;
}
