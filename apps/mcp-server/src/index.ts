#!/usr/bin/env node
/**
 * @bank/mcp-server
 * ----------------
 * Stdio MCP server exposing Bank as 6 tools any MCP-aware client (Claude
 * Code / Cursor / Codex) can call:
 *
 *   bank_capture        login → scrape FSN/IIQ → return text + source
 *   bank_parse          text → CreditReport (auto-detects platform/format)
 *   bank_score          CreditReport → Scorecard (the 9 funding criteria)
 *   bank_render         CreditReport + Scorecard + client info → PDF on disk
 *   bank_run_full       one call: capture → parse → score → render → PDF path
 *   bank_freeze_status  check bureau freeze/lock status via SmartCredit
 *
 * Add to ~/.claude/mcp.json:
 *   { "mcpServers": { "bank": { "command": "node", "args": ["/path/to/bank/apps/mcp-server/src/index.ts"] } } }
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";

import {
  parseFSNAny,
  parseIIQ,
  parseSmartCredit,
  looksLikeSmartCredit3B,
  isFSNPdfFormat,
  extractPdfPositionedItems,
  type CreditReport,
  type PositionedItem,
} from "@bank/parsers";
import { computeScorecard, analyzeAccounts, type Scorecard } from "@bank/funding-rules";
import { renderBankPdf } from "@bank/pdf-renderer";
import { captureFSN, captureIIQ, captureSmartCredit, captureFreezeCard, freezeCardStatus } from "@bank/playwright-flows";

const server = new McpServer(
  {
    name: "bank",
    version: "0.0.1",
  },
  {
    instructions:
      "Bank is Arvantis Tech's funding-intelligence agent. It logs into a client's " +
      "MyFreeScoreNow, IdentityIQ, SmartCredit, or FreezeCard account, pulls their full 3-bureau credit report, " +
      "grades it against 9 funding-underwriter criteria, and renders a luxury PDF " +
      "with a clear verdict (Refer to Credit Repair / Qualified $30K-$75K / Ideal $75K+).\n\n" +
      "FOR TYPICAL USER REQUESTS like 'run a Bank report for client X' or 'pull funding " +
      "analysis for this client', call `bank_run_full` — it's one call from credentials " +
      "to PDF.\n\n" +
      "USE THE GRANULAR TOOLS (`bank_capture`, `bank_parse`, `bank_score`, `bank_render`) " +
      "only when the user wants finer control — e.g., reviewing the parsed accounts before " +
      "scoring, scoring text the user pasted manually, or rendering a report from a " +
      "previously captured fixture.\n\n" +
      "CREDIT BUILDER ADVISOR: `bank_account_advisor` takes a parsed report and shows " +
      "which credit-builder account types are present or missing (secured card, " +
      "credit-builder loan, rent/utility reporting, authorized-user tradeline, " +
      "installment builder). It inventories existing tradelines with age/limits/utilization " +
      "and generates prioritized recommendations for what to add next. Use after bank_parse " +
      "to give actionable next steps.\n\n" +
      "FREEZE STATUS: `bank_freeze_status` attempts to read freeze/lock state per bureau " +
      "from SmartCredit, but SmartCredit currently has NO freeze management page — it " +
      "will return ok:false. Direct clients to bureau websites for freeze management.\n\n" +
      "NOTE: Bank opens a real browser window during capture so the user can see it work. " +
      "All processing is local — no client data ever leaves the user's machine.",
  }
);

// Default sandbox + output directories — under user's home so the dist zip
// doesn't pollute the package itself.
const HOME = process.env.HOME || process.cwd();
const DEFAULT_SANDBOX = resolve(HOME, ".bank", "sandbox");
const DEFAULT_OUT = resolve(HOME, ".bank", "reports");

// ───────────── bank_capture ─────────────────────────────────────────

server.registerTool(
  "bank_capture",
  {
    title: "Capture credit report",
    description:
      "Logs into FSN or IdentityIQ in a real browser (headed by default) and " +
      "scrapes the credit report. Returns the raw text + diagnostic info. " +
      "Pipe the text into bank_parse next.",
    inputSchema: {
      platform: z.enum(["fsn", "iiq", "smartcredit", "freezecard"]).describe("Which monitoring service the user is on: fsn=MyFreeScoreNow, iiq=IdentityIQ, smartcredit=SmartCredit, freezecard=FreezeCard"),
      username: z.string().describe("Login email or username"),
      password: z.string().describe("Login password"),
      last4: z
        .string()
        .optional()
        .describe("Last 4 of SSN — required for IIQ security challenge, ignored for other platforms"),
      headed: z
        .boolean()
        .default(true)
        .describe("Show the browser window — default true so the user can watch"),
      sandboxDir: z
        .string()
        .optional()
        .describe(`Where intermediate files are saved (default: ${DEFAULT_SANDBOX})`),
    },
  },
  async (args) => {
    const sandboxDir = args.sandboxDir ?? DEFAULT_SANDBOX;
    await mkdir(sandboxDir, { recursive: true });

    const captureFns: Record<string, typeof captureFSN> = { fsn: captureFSN, iiq: captureIIQ, smartcredit: captureSmartCredit, freezecard: captureFreezeCard };
    const fn = captureFns[args.platform] ?? captureFSN;
    const result = await fn({
      username: args.username,
      password: args.password,
      last4: args.last4,
      headed: args.headed,
      sandboxDir,
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: result.ok,
              platform: result.platform,
              source: result.source,
              chars: result.text.length,
              pdfPath: result.pdfPath,
              screenshots: result.screenshots,
              warnings: result.warnings,
              error: result.error,
              text: result.text,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

// ───────────── bank_parse ───────────────────────────────────────────

server.registerTool(
  "bank_parse",
  {
    title: "Parse credit report text",
    description:
      "Takes raw report text (from bank_capture or pasted manually) and returns " +
      "a typed CreditReport. Auto-detects FSN vs IIQ vs FSN-legacy format. " +
      "For FSN PDFs, pass pdfPath to extract positioned items (scores, personal info) " +
      "that text-only parsing misses.",
    inputSchema: {
      text: z.string().describe("Raw report text"),
      pdfPath: z
        .string()
        .optional()
        .describe("Path to the PDF file — enables positioned extraction for scores and personal info that text-only parsing misses"),
      platform: z
        .enum(["fsn", "iiq", "smartcredit", "freezecard", "auto"])
        .default("auto")
        .describe("Force a parser, or auto-detect. smartcredit and freezecard use the FSN parser (same ConsumerDirect engine)"),
    },
  },
  async (args) => {
    const platform = args.platform === "auto" ? detectPlatform(args.text) : args.platform;

    let posItems: PositionedItem[] | undefined;
    if (platform !== "iiq" && args.pdfPath && isFSNPdfFormat(args.text)) {
      try { posItems = await extractPdfPositionedItems(args.pdfPath); } catch { /* fall back to text */ }
    }

    let report: CreditReport;
    if (platform === "iiq") {
      report = parseIIQ(args.text);
    } else if (platform === "smartcredit") {
      report = looksLikeSmartCredit3B(args.text)
        ? parseSmartCredit(args.text)
        : parseFSNAny(args.text, posItems);
      report.platform = "smartcredit";
    } else {
      report = parseFSNAny(args.text, posItems);
    }
    if (platform === "freezecard") report.platform = "freezecard";
    return jsonResult(report);
  }
);

// ───────────── bank_score ───────────────────────────────────────────

server.registerTool(
  "bank_score",
  {
    title: "Compute funding scorecard",
    description:
      "Takes a parsed CreditReport and returns a Scorecard with a verdict " +
      "(refer-credit-repair / qualified / ideal) plus per-bureau grades for " +
      "9 funding criteria: credit score 680+, no collections, no lates 24mo, " +
      "under 2 hard inquiries per bureau, 3+ open accounts, 36mo+ average " +
      "account age, per-card utilization under 30%, $5K+ card limit, $10K+ " +
      "card limit. Any FAIL → refer-credit-repair. All PASS at stricter " +
      "thresholds → ideal. Pipe the result into bank_render for the PDF.",
    inputSchema: {
      report: z
        .unknown()
        .describe(
          "CreditReport object (the JSON returned by bank_parse — has scores, summary, accounts arrays)"
        ),
    },
  },
  async (args) => {
    const scorecard = computeScorecard(args.report as CreditReport);
    return jsonResult(scorecard);
  }
);

// ───────────── bank_render ──────────────────────────────────────────

server.registerTool(
  "bank_render",
  {
    title: "Render Bank PDF",
    description:
      "Takes a CreditReport + Scorecard + client info and renders a luxury " +
      "5-page Arvantis-branded PDF. Returns the file path.",
    inputSchema: {
      report: z
        .unknown()
        .describe("CreditReport object from bank_parse — the parsed credit report data"),
      scorecard: z
        .unknown()
        .describe("Scorecard object from bank_score — has the verdict + 9 criteria grades"),
      clientName: z.string().describe("Client's full name — appears on the cover and page headers"),
      preparer: z
        .string()
        .optional()
        .describe(
          "Credit pro's name (the user) — appears in the PDF footer. Falls back to env BANK_PREPARER; omitted if neither is set."
        ),
      phone: z.string().optional().describe("Preparer's phone — shows in the PDF footer"),
      email: z.string().optional().describe("Preparer's email — shows in the PDF footer"),
      outputPath: z
        .string()
        .optional()
        .describe(`Where to write the PDF. Defaults to ${DEFAULT_OUT}/<client-name-slug>-bank-report.pdf`),
    },
  },
  async (args) => {
    const outDir = DEFAULT_OUT;
    await mkdir(outDir, { recursive: true });
    const outPath =
      args.outputPath ?? resolve(outDir, `${slug(args.clientName)}-bank-report.pdf`);

    const advisor = analyzeAccounts(args.report as CreditReport);
    await renderBankPdf({
      report: args.report as CreditReport,
      scorecard: args.scorecard as Scorecard,
      advisor,
      client: {
        name: args.clientName,
        preparer: args.preparer || process.env.BANK_PREPARER || undefined,
        phone: args.phone,
        email: args.email,
      },
      outputPath: outPath,
    });

    return jsonResult({ ok: true, path: outPath });
  }
);

// ───────────── bank_run_full ────────────────────────────────────────

server.registerTool(
  "bank_run_full",
  {
    title: "Full pipeline — capture to PDF",
    description:
      "One-call pipeline: logs into the client's credit-monitoring account, " +
      "captures their 3-bureau report, parses it, scores it against the 9 " +
      "funding criteria, and renders the luxury PDF — all in ~60 seconds. " +
      "This is the right tool for typical user requests like 'pull a Bank " +
      "report for client X' or 'run funding analysis on my client'. Returns " +
      "the PDF path + a summary of the verdict, scores, and account counts. " +
      "Opens a real browser window during capture (headed=true by default).",
    inputSchema: {
      platform: z
        .enum(["fsn", "iiq", "smartcredit", "freezecard"])
        .describe(
          "Which credit-monitoring service the client uses. 'fsn' = MyFreeScoreNow, 'iiq' = IdentityIQ, 'smartcredit' = SmartCredit, 'freezecard' = FreezeCard."
        ),
      username: z.string().describe("Client's login email or username for the monitoring service"),
      password: z.string().describe("Client's login password for the monitoring service"),
      last4: z
        .string()
        .optional()
        .describe(
          "Last 4 of client's SSN — required for IdentityIQ's security challenge, ignored for FSN. Skip if platform=fsn."
        ),
      clientName: z
        .string()
        .describe("Client's full name — appears on the PDF cover, every page header, and the filename"),
      preparer: z
        .string()
        .optional()
        .describe(
          "The credit pro's name (the user calling Bank) — appears in the PDF footer as who prepared the report. Falls back to env BANK_PREPARER; omitted if neither is set."
        ),
      phone: z.string().optional().describe("Preparer's phone — appears in the PDF footer next to the preparer name"),
      email: z.string().optional().describe("Preparer's email — appears in the PDF footer"),
      outputPath: z
        .string()
        .optional()
        .describe(
          `Where to write the PDF. Defaults to ${DEFAULT_OUT}/<client-name-slug>-bank-report.pdf`
        ),
      headed: z
        .boolean()
        .default(true)
        .describe(
          "Show the Playwright browser window during capture (default true). Set false for headless environments like servers/codespaces."
        ),
    },
  },
  async (args) => {
    const sandboxDir = DEFAULT_SANDBOX;
    await mkdir(sandboxDir, { recursive: true });
    await mkdir(DEFAULT_OUT, { recursive: true });

    const captureFns2: Record<string, typeof captureFSN> = { fsn: captureFSN, iiq: captureIIQ, smartcredit: captureSmartCredit, freezecard: captureFreezeCard };
    const captureFn2 = captureFns2[args.platform] ?? captureFSN;
    const cap = await captureFn2({
      username: args.username,
      password: args.password,
      last4: args.last4,
      headed: args.headed,
      sandboxDir,
    });
    if (!cap.ok || cap.text.length === 0) {
      return jsonResult({
        ok: false,
        stage: "capture",
        error: cap.error ?? "Empty capture text",
        warnings: cap.warnings,
      });
    }

    let posItems: PositionedItem[] | undefined;
    if (args.platform !== "iiq" && cap.pdfPath && isFSNPdfFormat(cap.text)) {
      try { posItems = await extractPdfPositionedItems(cap.pdfPath); } catch { /* fall back to text */ }
    }
    let report: CreditReport;
    if (args.platform === "iiq") {
      report = parseIIQ(cap.text);
    } else if (args.platform === "smartcredit") {
      report = looksLikeSmartCredit3B(cap.text)
        ? parseSmartCredit(cap.text)
        : parseFSNAny(cap.text, posItems);
      report.platform = "smartcredit";
    } else {
      report = parseFSNAny(cap.text, posItems);
    }
    if (args.platform === "freezecard") report.platform = "freezecard";

    const hasScores = report.scores.transunion || report.scores.experian || report.scores.equifax;
    if (report.errors.length > 0 || (!hasScores && report.accounts.length === 0)) {
      return jsonResult({
        ok: false,
        stage: "parse",
        error: report.errors.length > 0
          ? `Parse errors: ${report.errors.join("; ")}`
          : "No scores and no accounts found — report may be empty or unparseable",
        warnings: [...(cap.warnings ?? []), ...report.errors],
      });
    }

    const scorecard = computeScorecard(report);
    const advisor = analyzeAccounts(report);
    const outPath =
      args.outputPath ??
      resolve(DEFAULT_OUT, `${slug(args.clientName)}-bank-report.pdf`);

    await renderBankPdf({
      report,
      scorecard,
      advisor,
      client: {
        name: args.clientName,
        preparer: args.preparer || process.env.BANK_PREPARER || undefined,
        phone: args.phone,
        email: args.email,
      },
      outputPath: outPath,
    });

    return jsonResult({
      ok: true,
      pdfPath: outPath,
      verdict: scorecard.verdict,
      fundingRange: scorecard.fundingRange,
      passCount: scorecard.passCount,
      failCount: scorecard.failCount,
      mixedCount: scorecard.mixedCount,
      accountsTotal: report.accounts.length,
      accountsNegative: report.accounts.filter((a) => a.isNegative).length,
      captureSource: cap.source,
      captureWarnings: cap.warnings,
      accountAdvisor: {
        presentCount: advisor.presentCount,
        totalCount: advisor.totalCount,
        builders: advisor.builders,
        recommendations: advisor.recommendations,
        summary: advisor.summary,
      },
    });
  }
);

// ───────────── bank_freeze_status ───────────────────────────────────

server.registerTool(
  "bank_freeze_status",
  {
    title: "Check credit freeze status",
    description:
      "Logs into SmartCredit and attempts to read freeze/lock status. " +
      "NOTE: SmartCredit does not currently expose a freeze management page — " +
      "this tool will return ok:false with a message to use bureau sites directly. " +
      "Read-only — no freeze/unfreeze actions.",
    inputSchema: {
      username: z.string().describe("SmartCredit login email"),
      password: z.string().describe("SmartCredit login password"),
      headed: z
        .boolean()
        .default(true)
        .describe("Show the browser window (default true)"),
    },
  },
  async (args) => {
    const sandboxDir = DEFAULT_SANDBOX;
    await mkdir(sandboxDir, { recursive: true });

    const result = await freezeCardStatus({
      username: args.username,
      password: args.password,
      headed: args.headed,
      sandboxDir,
    });

    return jsonResult(result);
  }
);

// ───────────── bank_account_advisor ─────────────────────────────────

server.registerTool(
  "bank_account_advisor",
  {
    title: "Credit-builder analysis",
    description:
      "Takes a parsed CreditReport and identifies which credit-builder account types " +
      "are present or missing (secured card, credit-builder loan, rent/utility reporting, " +
      "authorized-user tradeline, installment builder). Returns an inventory of what " +
      "they have (revolving cards, installment loans, auto, mortgage, student, AU lines — " +
      "with age, limits, utilization, payment history), which builder types are detected, " +
      "and what to add next with prioritized recommendations. " +
      "Use after bank_parse or bank_score to give the client a concrete action plan.",
    inputSchema: {
      report: z
        .unknown()
        .describe(
          "CreditReport object (from bank_parse) — has accounts, scores, summary"
        ),
    },
  },
  async (args) => {
    const result = analyzeAccounts(args.report as CreditReport);
    return jsonResult(result);
  }
);

// ───────────── Helpers ──────────────────────────────────────────────

function jsonResult(obj: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }],
  };
}

function detectPlatform(text: string): "fsn" | "iiq" | "smartcredit" | "freezecard" {
  if (/IdentityIQ|identityiq\.com/i.test(text)) return "iiq";
  if (/SmartCredit|smartcredit\.com/i.test(text)) return "smartcredit";
  if (/FreezeCard|freezecard\.com/i.test(text)) return "freezecard";
  return "fsn";
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "client"
  );
}

// ───────────── Boot ─────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write("[bank-mcp] ready\n");
