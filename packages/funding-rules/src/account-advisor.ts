/**
 * Account Advisor — analyzes a parsed credit report and recommends
 * which accounts to open, add, or fix to meet funding requirements.
 */

import type {
  Account,
  Bureau,
  BureauAccountDetail,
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

// ── Funding requirements (lender underwriting thresholds) ─────────

interface LenderRequirement {
  id: string;
  label: string;
  description: string;
  check: (inv: AccountInventory, report: CreditReport) => RequirementResult;
}

export type RequirementStatus = "met" | "not-met" | "partial";

export interface RequirementResult {
  status: RequirementStatus;
  current: string;
  target: string;
  gap?: string;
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
  requirements: Array<{
    id: string;
    label: string;
    description: string;
    result: RequirementResult;
  }>;
  recommendations: Recommendation[];
  summary: string;
  metCount: number;
  totalCount: number;
}

// ── Main entry point ──────────────────────────────────────────────

export function analyzeAccounts(report: CreditReport): AccountAdvisorResult {
  const inventory = buildInventory(report);
  const reqResults = REQUIREMENTS.map((r) => ({
    id: r.id,
    label: r.label,
    description: r.description,
    result: r.check(inventory, report),
  }));

  const recommendations = generateRecommendations(inventory, reqResults, report);
  const metCount = reqResults.filter((r) => r.result.status === "met").length;

  const summary = buildSummary(inventory, metCount, reqResults.length, recommendations);

  return {
    inventory,
    requirements: reqResults,
    recommendations,
    summary,
    metCount,
    totalCount: reqResults.length,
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
  }

  if (a.category === "current") isOpen = true;
  if (a.category === "closed") isOpen = false;

  let utilization: number | null = null;
  if (highestLimit && highestLimit > 0 && highestBalance !== null) {
    utilization = Math.round((highestBalance / highestLimit) * 100);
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

// ── Requirements ──────────────────────────────────────────────────

const REQUIREMENTS: LenderRequirement[] = [
  {
    id: "min-revolving-3",
    label: "3+ open revolving accounts",
    description: "Lenders want to see at least 3 open credit cards or revolving lines in good standing",
    check: (inv) => {
      const open = inv.revolving.filter((a) => a.isOpen && !a.isNegative);
      return {
        status: open.length >= 3 ? "met" : open.length >= 1 ? "partial" : "not-met",
        current: `${open.length} open revolving`,
        target: "3+",
        gap: open.length < 3 ? `Need ${3 - open.length} more` : undefined,
      };
    },
  },
  {
    id: "highest-limit-5k",
    label: "At least one card with $5K+ limit",
    description: "Shows lenders you can handle meaningful credit lines",
    check: (inv) => {
      const cards = inv.revolving.filter((a) => a.isOpen && !a.isNegative);
      const max = Math.max(0, ...cards.map((c) => c.highestLimit ?? 0));
      return {
        status: max >= 5000 ? "met" : max >= 2500 ? "partial" : "not-met",
        current: max > 0 ? `$${max.toLocaleString("en-US")}` : "No cards",
        target: "$5,000+",
        gap: max < 5000 ? `Need $${(5000 - max).toLocaleString("en-US")} more limit` : undefined,
      };
    },
  },
  {
    id: "highest-limit-10k",
    label: "At least one card with $10K+ limit",
    description: "Drives better funding offers and shows strong credit capacity",
    check: (inv) => {
      const cards = [...inv.revolving, ...inv.authorizedUser].filter((a) => a.isOpen && !a.isNegative);
      const max = Math.max(0, ...cards.map((c) => c.highestLimit ?? 0));
      return {
        status: max >= 10000 ? "met" : max >= 5000 ? "partial" : "not-met",
        current: max > 0 ? `$${max.toLocaleString("en-US")}` : "No qualifying cards",
        target: "$10,000+",
        gap: max < 10000 ? `Need $${(10000 - max).toLocaleString("en-US")} more limit` : undefined,
      };
    },
  },
  {
    id: "avg-age-36mo",
    label: "Average account age 3+ years",
    description: "Seasoned accounts signal stability to lenders",
    check: (inv) => {
      if (inv.averageAgeMonths === null)
        return { status: "not-met", current: "No data", target: "36+ months" };
      return {
        status: inv.averageAgeMonths >= 36 ? "met" : inv.averageAgeMonths >= 24 ? "partial" : "not-met",
        current: formatMonths(inv.averageAgeMonths),
        target: "36+ months",
        gap: inv.averageAgeMonths < 36 ? `${36 - inv.averageAgeMonths} months short` : undefined,
      };
    },
  },
  {
    id: "oldest-account-5yr",
    label: "Oldest account 5+ years",
    description: "A long credit history anchor helps average age and shows lenders track record",
    check: (inv) => {
      if (inv.oldestAccountMonths === null)
        return { status: "not-met", current: "No data", target: "60+ months" };
      return {
        status: inv.oldestAccountMonths >= 60 ? "met" : inv.oldestAccountMonths >= 36 ? "partial" : "not-met",
        current: formatMonths(inv.oldestAccountMonths),
        target: "60+ months",
        gap: inv.oldestAccountMonths < 60 ? `${60 - inv.oldestAccountMonths} months short` : undefined,
      };
    },
  },
  {
    id: "utilization-under-30",
    label: "All cards under 30% utilization",
    description: "Per-card utilization over 30% hurts scores and signals risk to lenders",
    check: (inv) => {
      const cards = inv.revolving.filter((a) => a.isOpen && !a.isNegative && a.utilization !== null);
      if (cards.length === 0)
        return { status: "not-met", current: "No revolving cards", target: "All under 30%" };
      const over = cards.filter((c) => c.utilization! > 30);
      return {
        status: over.length === 0 ? "met" : "not-met",
        current: over.length === 0 ? "All under 30%" : `${over.length} card${over.length > 1 ? "s" : ""} over 30%`,
        target: "All under 30%",
        gap: over.length > 0
          ? over.map((c) => `${c.creditor}: ${c.utilization}%`).join(", ")
          : undefined,
      };
    },
  },
  {
    id: "no-lates-24mo",
    label: "No late payments in 24 months",
    description: "Even one late payment in the last 2 years is a red flag for lenders",
    check: (inv) => {
      const withLates = [...inv.revolving, ...inv.installment, ...inv.auto, ...inv.mortgage, ...inv.student, ...inv.other]
        .filter((a) => a.isOpen && a.hasLatePayments);
      return {
        status: withLates.length === 0 ? "met" : "not-met",
        current: withLates.length === 0 ? "Clean history" : `${withLates.length} account${withLates.length > 1 ? "s" : ""} with lates`,
        target: "No late payments",
        gap: withLates.length > 0
          ? withLates.map((a) => a.creditor).join(", ")
          : undefined,
      };
    },
  },
  {
    id: "au-tradeline",
    label: "Authorized user on aged account (optional boost)",
    description: "Being added as an AU on a 5+ year account lifts average age instantly",
    check: (inv) => {
      const aus = inv.authorizedUser.filter((a) => a.isOpen && !a.isNegative);
      const aged = aus.filter((a) => a.ageMonths !== null && a.ageMonths >= 60);
      if (aged.length > 0)
        return { status: "met", current: `${aged.length} aged AU${aged.length > 1 ? "s" : ""}`, target: "1+ AU on 5yr+ account" };
      if (aus.length > 0)
        return { status: "partial", current: `${aus.length} AU${aus.length > 1 ? "s" : ""} (under 5yr)`, target: "1+ AU on 5yr+ account" };
      return { status: "not-met", current: "No AU lines", target: "1+ AU on 5yr+ account" };
    },
  },
  {
    id: "installment-mix",
    label: "At least one installment account",
    description: "Credit mix matters — lenders want to see you can handle different account types",
    check: (inv) => {
      const open = [...inv.installment, ...inv.auto, ...inv.mortgage, ...inv.student].filter((a) => a.isOpen && !a.isNegative);
      return {
        status: open.length >= 1 ? "met" : "not-met",
        current: open.length > 0 ? `${open.length} installment-type account${open.length > 1 ? "s" : ""}` : "None",
        target: "1+",
        gap: open.length === 0 ? "No installment-type accounts on file" : undefined,
      };
    },
  },
  {
    id: "all-3-bureaus",
    label: "Accounts reporting to all 3 bureaus",
    description: "Gaps in bureau reporting mean some lenders won't see your full file",
    check: (inv) => {
      const allOpen = [
        ...inv.revolving, ...inv.installment, ...inv.auto,
        ...inv.mortgage, ...inv.student, ...inv.authorizedUser, ...inv.other,
      ].filter((a) => a.isOpen && !a.isNegative);
      const bureauHits = new Set<Bureau>();
      for (const a of allOpen) {
        for (const b of a.bureausReporting) bureauHits.add(b);
      }
      return {
        status: bureauHits.size >= 3 ? "met" : bureauHits.size >= 2 ? "partial" : "not-met",
        current: `Reporting to ${bureauHits.size}/3 bureaus`,
        target: "All 3 bureaus",
        gap: bureauHits.size < 3
          ? `Missing: ${BUREAUS.filter((b) => !bureauHits.has(b)).join(", ")}`
          : undefined,
      };
    },
  },
];

// ── Recommendation generator ─────────────────────────────────────

function generateRecommendations(
  inv: AccountInventory,
  reqs: AccountAdvisorResult["requirements"],
  report: CreditReport,
): Recommendation[] {
  const recs: Recommendation[] = [];
  const reqMap = new Map(reqs.map((r) => [r.id, r.result]));

  const revolving3 = reqMap.get("min-revolving-3")!;
  if (revolving3.status !== "met") {
    const openCount = inv.revolving.filter((a) => a.isOpen && !a.isNegative).length;
    const need = 3 - openCount;
    if (need > 0) {
      recs.push({
        action: "open",
        priority: 1,
        accountType: "Credit card (revolving)",
        target: `Open ${need} more revolving card${need > 1 ? "s" : ""}`,
        reason: "Lenders require at least 3 open revolving accounts. Cards like Discover It, Capital One Quicksilver, or a credit union card are good starting points.",
      });
    }
  }

  const limit5k = reqMap.get("highest-limit-5k")!;
  if (limit5k.status !== "met") {
    const cards = inv.revolving.filter((a) => a.isOpen && !a.isNegative);
    if (cards.length > 0) {
      const best = cards.reduce((a, b) => ((a.highestLimit ?? 0) > (b.highestLimit ?? 0) ? a : b));
      recs.push({
        action: "request-cli",
        priority: 2,
        accountType: "Credit limit increase",
        target: "Get at least one card to $5,000+ limit",
        reason: `Your highest card (${best.creditor}) is at $${(best.highestLimit ?? 0).toLocaleString("en-US")}. Request a credit limit increase, or open a card known for higher starting limits.`,
        existingAccount: best.creditor,
      });
    } else {
      recs.push({
        action: "open",
        priority: 2,
        accountType: "Credit card with high starting limit",
        target: "$5,000+ starting limit",
        reason: "No revolving cards on file. Open a card known for higher starting limits (Discover It, Apple Card, or credit union).",
      });
    }
  }

  const limit10k = reqMap.get("highest-limit-10k")!;
  if (limit10k.status !== "met" && limit5k.status === "met") {
    recs.push({
      action: "request-cli",
      priority: 3,
      accountType: "Credit limit increase or new premium card",
      target: "Get at least one card to $10,000+ limit",
      reason: "A $10K+ limit signals strong credit capacity. Request CLIs on existing cards, or apply for a premium card (Chase Freedom Unlimited, Citi Double Cash).",
    });
  }

  const util = reqMap.get("utilization-under-30")!;
  if (util.status !== "met") {
    const overCards = inv.revolving.filter((a) => a.isOpen && !a.isNegative && a.utilization !== null && a.utilization > 30);
    for (const card of overCards) {
      recs.push({
        action: "pay-down",
        priority: 1,
        accountType: "Pay down balance",
        target: `Reduce ${card.creditor} to under 30% utilization`,
        reason: `Currently at ${card.utilization}% ($${(card.highestBalance ?? 0).toLocaleString("en-US")} / $${(card.highestLimit ?? 0).toLocaleString("en-US")}). Pay down to $${Math.floor((card.highestLimit ?? 0) * 0.29).toLocaleString("en-US")} or less.`,
        existingAccount: card.creditor,
      });
    }
  }

  const avgAge = reqMap.get("avg-age-36mo")!;
  const auReq = reqMap.get("au-tradeline")!;
  if (avgAge.status !== "met" && auReq.status !== "met") {
    recs.push({
      action: "add-au",
      priority: 2,
      accountType: "Authorized user tradeline",
      target: "Get added as AU on a family member's 5+ year old card",
      reason: "An aged AU line instantly boosts your average account age. The card should have perfect payment history, low utilization, and be at least 5 years old.",
    });
  }

  const installment = reqMap.get("installment-mix")!;
  if (installment.status !== "met") {
    recs.push({
      action: "open",
      priority: 3,
      accountType: "Installment loan (credit builder)",
      target: "Add one installment account for credit mix",
      reason: "A credit-builder loan or small personal loan adds the installment type lenders want to see. Self, MoneyLion, or a credit union personal loan are low-barrier options.",
    });
  }

  const lates = reqMap.get("no-lates-24mo")!;
  if (lates.status !== "met") {
    const withLates = [...inv.revolving, ...inv.installment, ...inv.auto, ...inv.mortgage, ...inv.student, ...inv.other]
      .filter((a) => a.isOpen && a.hasLatePayments);
    for (const a of withLates) {
      recs.push({
        action: "fix",
        priority: 1,
        accountType: "Goodwill removal request",
        target: `Request late-payment removal on ${a.creditor}`,
        reason: "Call the creditor and ask for a goodwill late-payment removal. Explain the circumstances and your otherwise strong history. Many creditors will remove a single late for long-standing customers.",
        existingAccount: a.creditor,
      });
    }
  }

  const bureaus = reqMap.get("all-3-bureaus")!;
  if (bureaus.status !== "met") {
    recs.push({
      action: "open",
      priority: 3,
      accountType: "Card that reports to all 3 bureaus",
      target: "Fill bureau reporting gaps",
      reason: "Some of your accounts don't report to all 3 bureaus. Open a card (Discover, Capital One) that reports to all three, or contact existing creditors to request reporting to missing bureaus.",
    });
  }

  recs.sort((a, b) => a.priority - b.priority);
  return recs;
}

// ── Summary builder ──────────────────────────────────────────────

function buildSummary(
  inv: AccountInventory,
  metCount: number,
  totalCount: number,
  recs: Recommendation[],
): string {
  const parts: string[] = [];
  parts.push(`${metCount} of ${totalCount} funding requirements met.`);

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
    parts.push("All requirements met. Profile is funding-ready.");
  }

  return parts.join(" ");
}

// ── Helpers ───────────────────────────────────────────────────────

function monthsSince(dateStr: string): number | null {
  const d = new Date(dateStr);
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
