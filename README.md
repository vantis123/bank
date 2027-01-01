# Bank

**AI-powered credit analysis tool for credit professionals.**

Bank logs into MyFreeScoreNow, IdentityIQ, FreezeCard, or SmartCredit, pulls the full 3-bureau report, grades it per bureau across 9 funding criteria, detects which credit-builder account types are present or missing, and returns a branded PDF with a clear action plan. Everything runs locally — no cloud, no SaaS account, no data leaves your machine.

## Why Bank exists

Most credit pros eyeball a credit report and guess at what to do next. That works until you scale. Bank standardizes the call:

- **Same 9 criteria, every client, every time** — no more gut calls
- **Per-bureau grading** — your lowest score across bureaus matters most
- **Credit-builder detection** — see which account types your report is missing and what to add next
- **Branded PDF** — hand over a professional document instead of a screenshot

Two ways to use it. **Same engine.** Pick the door that fits how you work.

## Supported platforms

| Platform | Dashboard value | MCP value | Notes |
|---|---|---|---|
| MyFreeScoreNow | `fsn` | `fsn` | Both new (app.*) and legacy (member.*) sites |
| IdentityIQ | `iiq` | `iiq` | Requires last 4 SSN for security challenge |
| FreezeCard | `freezecard` | `freezecard` | Same ConsumerDirect engine as FSN |
| SmartCredit | `smartcredit` | `smartcredit` | Same ConsumerDirect engine as FSN |

All four platforms produce the same typed `CreditReport`, score against the same 9 criteria, and render the same branded PDF.

## Quick start

### Step 1 — Get your 3-bureau credit report ($1)

Bank reads your real credit report. Sign up for a MyFreeScoreNow account to get all three bureaus:

→ **[Get your 3-bureau report for $1](https://app.myfreescorenow.com/enroll/C01B5894)**

*$1 for the 7-day trial, then $40.95/mo. Cancel anytime by phone. Affiliate link — we may earn a commission at no extra cost to you.*

Already have a MyFreeScoreNow, IdentityIQ, SmartCredit, or FreezeCard account? Skip this step — Bank works with all of them.

### Step 2 — Install Node.js (skip if you already have it)

Bank runs on a free program called Node.js. Get it here:

→ **[nodejs.org/en/download](https://nodejs.org/en/download)**

Click the big green **LTS** button. Run the installer. Click *Next* through every screen. Done.

### Step 3 — Download Bank

1. At the top of this page, click the green **`< > Code`** button.
2. In the dropdown, click **Download ZIP**.
3. Open your **Downloads** folder. Find `bank-main.zip` and double-click it to unzip.
4. You'll get a folder called **`bank-main`**. That's Bank.

### Step 4 — Open Bank

**On a Mac:**
- Open the `bank-main` folder.
- Double-click **`Run Bank.command`**.
- *First time only:* if Mac says *"cannot be opened because Apple cannot check it"*, close that popup, **right-click** `Run Bank.command` → click **Open** → click **Open** again. Mac won't ask again after this.
- A black window opens. Wait ~3 minutes the first time (it's downloading parts).
- Your web browser pops open to **Bank**. You're ready.

**On Windows:**
- Open the `bank-main` folder.
- Double-click **`Run Bank.bat`**.
- *First time only:* if Windows says *"Windows protected your PC"*, click **More info** → **Run anyway**.
- A black window opens. Wait ~3 minutes the first time (it's downloading parts).
- Your web browser pops open to **Bank**. You're ready.

### Step 5 — Every time after that

Just open the `bank-main` folder and double-click `Run Bank.command` (Mac) or `Run Bank.bat` (Windows). It only does the long setup once.

> Need more detail or stuck somewhere? See **[INSTALL.md](INSTALL.md)** for the deep walkthrough with troubleshooting for every common issue.

### Testing with a sample report

Want to verify Bank is working? Click **"Try with sample report"** on the dashboard to run the full pipeline on a built-in synthetic credit report. This generates a PDF so you can see the scorecard and layout before pulling a live report.

## MCP server (for Claude Code, Cursor, etc.)

Bank exposes 6 tools any MCP-compatible AI client can call. Add this to your `~/.claude/mcp.json` (or your client's equivalent):

```json
{
  "mcpServers": {
    "bank": {
      "command": "node",
      "args": ["/absolute/path/to/bank/apps/mcp-server/src/index.ts"]
    }
  }
}
```

Restart your AI client. Then prompt:

> *"Run a Bank report for John Smith. He's on MyFreeScoreNow, login is john@email.com, password is hunter2."*
>
> Also works with IdentityIQ, FreezeCard, and SmartCredit — just name the platform in your prompt.

The AI calls `bank_run_full` automatically. ~60 seconds later it responds with the verdict and a path to the PDF.

| Tool | What it does |
|---|---|
| `bank_capture` | Login + scrape FSN/IIQ/FreezeCard/SmartCredit → raw report text |
| `bank_parse` | Text → typed CreditReport JSON (auto-detects FSN/IIQ/SmartCredit/FreezeCard) |
| `bank_score` | CreditReport → Scorecard with 9-criterion verdict |
| `bank_render` | CreditReport + Scorecard + client info → branded PDF |
| `bank_run_full` | One call: capture → parse → score → render |
| `bank_freeze_status` | Check bureau freeze/lock status via SmartCredit |

## The 9 funding criteria

Each criterion is graded **per bureau**. Any FAIL → *Refer to Credit Repair*. All PASS with stricter thresholds → *Ideal Profile*.

1. Credit score 680+ (lowest of 3 bureaus)
2. No collections / charge-offs / bankruptcies
3. No late payments in last 24 months
4. Under 2 hard inquiries per bureau
5. 3+ open accounts in good standing
6. Average account age 3+ years
7. Per-card utilization under 30%
8. Has a credit card with $5K+ limit
9. Has a credit card with $10K+ limit (AU acceptable)

## What's in this repo

```
bank/
├── apps/
│   ├── dashboard/         Local Express + vanilla web UI
│   └── mcp-server/        MCP stdio server (6 tools)
├── packages/
│   ├── parsers/           FSN/IIQ/SmartCredit/FreezeCard → typed CreditReport
│   ├── playwright-flows/  Login + capture for all 4 platforms (headed by default)
│   ├── funding-rules/     9-criterion scorecard engine
│   └── pdf-renderer/      Branded PDF generator
├── INSTALL.md             Tester-friendly install guide
└── Run Bank.command       Mac one-click launcher
```

## Design decisions

- **Local-first, no cloud** — Bank doesn't phone home, doesn't upload reports, doesn't store credentials. Captured text and rendered PDFs live in `~/.bank/` on your machine. Delete that folder to wipe everything
- **Headed browser by default** — Playwright runs visible so you can watch the login flow and debug if a site changes its layout
- **Rules-based scoring, not LLM** — The 9 criteria are deterministic. No API keys, no prompt variance, no hallucinated grades
- **Same engine, two doors** — Dashboard for humans, MCP server for AI agents. One set of parsers, one scorecard, one renderer
- **All four platforms normalized** — FSN, IIQ, FreezeCard, and SmartCredit all parse into the same `CreditReport` type, so downstream code never branches on platform

## License

MIT

## Built by

[Arvantis Tech](https://github.com/vantis123) — AI tools for credit professionals.
