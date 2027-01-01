/**
 * @bank/parsers — credit report text parsers.
 *
 * Two parser families covering all supported platforms:
 *   - parseIIQ: IdentityIQ credit reports (PDF text via pdf-parse)
 *   - parseFSN / parseFSNAny: MyFreeScoreNow, SmartCredit, and FreezeCard
 *     web-rendered reports (all use the same ConsumerDirect layout)
 *
 * All return the same typed CreditReport shape.
 */

import type { CreditReport } from "./types.ts";
import type { PositionedItem } from "./fsn-pdf.ts";
import { parseFSN } from "./fsn.ts";
import { parseFSNLegacy, looksLikeFSNLegacy } from "./fsn-legacy.ts";
import { parseFSNPDF, parseFSNPDFPositioned, isFSNPdfFormat } from "./fsn-pdf.ts";

export { parseIIQ } from "./iiq.ts";
export { parseFSN } from "./fsn.ts";
export { parseFSNLegacy, looksLikeFSNLegacy } from "./fsn-legacy.ts";
export { parseFSNPDF, parseFSNPDFPositioned, isFSNPdfFormat } from "./fsn-pdf.ts";
export type { PositionedItem } from "./fsn-pdf.ts";
export { extractPdfPositionedItems } from "./pdf-positioned.ts";
export { parseSmartCredit, looksLikeSmartCredit3B } from "./smartcredit.ts";

// shared helpers
export { isNegativeCategory, categorizeBureau, normalizeReportName, normalizeForCompare } from "./shared.ts";

/**
 * Auto-pick FSN parser variant. Bank handles three FSN formats:
 *   - Print-button downloaded PDF ("Three Bureau Credit Report")
 *   - Legacy ConsumerDirect single-bureau page (member.myfreescorenow.com/credit-report)
 *   - New SmartCredit-style web layout (app.myfreescorenow.com)
 */
export function parseFSNAny(text: string, positionedItems?: PositionedItem[]): CreditReport {
  if (isFSNPdfFormat(text)) return parseFSNPDFPositioned(text, positionedItems);
  if (looksLikeFSNLegacy(text)) return parseFSNLegacy(text);
  return parseFSN(text);
}
export type {
  Account,
  AccountCategory,
  Bureau,
  BureauAccountDetail,
  BureauScores,
  BureauSummary,
  CreditReport,
  Inquiry,
  PaymentCode,
  PaymentHistoryEntry,
  PersonalInfo,
  Platform,
  PublicRecord,
  ReportSummary,
} from "./types.ts";
export { BUREAUS } from "./types.ts";
