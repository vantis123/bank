/**
 * deriveStatusLabel — unit tests.
 * Run: npx tsx packages/pdf-renderer/test/derive-status-label.test.ts
 */

import type { Account, Bureau } from "@bank/parsers";
import { deriveStatusLabel } from "../src/index.ts";

let passed = 0;
let failed = 0;

function assert(cond: unknown, msg: string): void {
  if (cond) {
    passed++;
    console.log(`  ✅ ${msg}`);
  } else {
    failed++;
    console.error(`  ❌ ${msg}`);
  }
}

function fakeAccount(overrides: {
  accountStatus?: string;
  category?: string;
}): Account {
  const bureaus: Account["bureaus"] = {};
  if (overrides.accountStatus) {
    bureaus.equifax = { accountStatus: overrides.accountStatus } as any;
  }
  return {
    creditor: "Test",
    category: overrides.category ?? "current",
    isNegative: false,
    bureaus,
  };
}

console.log("\nderiveStatusLabel:");

assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Collection Account" })) === "Collection",
  '"Collection Account" → "Collection"'
);
assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Collection" })) === "Collection",
  '"Collection" → "Collection"'
);
assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Charge Off" })) === "Charge-Off",
  '"Charge Off" → "Charge-Off"'
);
assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Charged Off" })) === "Charge-Off",
  '"Charged Off" → "Charge-Off"'
);
assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Closed" })) === "Closed",
  '"Closed" → "Closed"'
);
assert(
  deriveStatusLabel(fakeAccount({ accountStatus: "Open" })) === "Open",
  '"Open" → "Open"'
);
assert(
  deriveStatusLabel(fakeAccount({ category: "collection" })) === "Collection",
  'category "collection" fallback → "Collection"'
);
assert(
  deriveStatusLabel(fakeAccount({ category: "chargeoff" })) === "Charge-Off",
  'category "chargeoff" fallback → "Charge-Off"'
);

console.log(`\n${"=".repeat(50)}`);
console.log(`  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
