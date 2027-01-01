# Changelog

## 1.1.0

- feat: account advisor — detects existing account types (revolving, installment, auto, mortgage, student, AU), checks 10 lender funding requirements, and generates prioritized recommendations (which accounts to open, add, or fix)
- feat: new `bank_account_advisor` MCP tool for AI agents to explain recommendations
- feat: account advisor section in PDF report (inventory stats, requirements table, recommendation cards)
- feat: advisor data included in dashboard and `bank_run_full` pipeline output

## 1.0.0

- Initial release: capture, parse, score, render pipeline
- FSN, IIQ, SmartCredit, FreezeCard platform support
- 9-criteria funding scorecard
- Luxury PDF report with cover, qualification, path, negatives, strengths
- Local dashboard and MCP server
