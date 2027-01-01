# Changelog

## 1.1.0

- feat: credit-builder advisor — detects existing account types (revolving, installment, auto, mortgage, student, AU) and identifies which credit-builder types are present or missing, with prioritized recommendations
- feat: new `bank_account_advisor` MCP tool for AI agents to explain recommendations
- feat: account advisor section in PDF report (inventory stats, requirements table, recommendation cards)
- feat: advisor data included in dashboard and `bank_run_full` pipeline output

## 1.0.0

- Initial release: capture, parse, score, render pipeline
- FSN, IIQ, SmartCredit, FreezeCard platform support
- 9-criteria funding scorecard
- Luxury PDF report with cover, qualification, path, negatives, strengths
- Local dashboard and MCP server
