import { describe, it, expect } from "vitest";
import { bestRuleFor, planRuleSave, type SavableRule } from "@finance-tracker/shared";
import { computeRuleCoverage } from "./ruleCoverage";

const ALICE = 1;
const BOB = 2;

let nextId = 1;
const rule = (overrides: Partial<SavableRule> & { pattern: string }): SavableRule => ({
  id: nextId++,
  ruleType: "personal",
  userId: ALICE,
  action: "accept",
  categoryId: null,
  createdAt: "2024-01-01 00:00:00",
  ...overrides,
});

// A broad rule and a more specific one that both match the same description.
const ORDER = "EXAMPLE BOOKS   WEB";
const broad = rule({ pattern: "EXAMPLE BOOKS", action: "accept", createdAt: "2024-02-01 00:00:00" });
const specific = rule({ pattern: "EXAMPLE BOOKS WEB", action: "reject", categoryId: 103, createdAt: "2024-03-01 00:00:00" });
const rules = [broad, specific];

describe("bestRuleFor", () => {
  it("picks the longest pattern regardless of creation order", () => {
    expect(bestRuleFor(ORDER, rules, ALICE).match).toBe(specific);
  });

  it("prefers personal over split at equal length", () => {
    const split = rule({ pattern: "EXAMPLE BOOKS WEB", ruleType: "split", userId: null, createdAt: "2020-01-01" });
    expect(bestRuleFor(ORDER, [split, specific], ALICE).match).toBe(specific);
  });

  it("ignores another user's personal rules", () => {
    expect(bestRuleFor(ORDER, rules, BOB).match).toBeNull();
  });

  it("flags a same-type tie and keeps the first-created", () => {
    const twin = rule({ pattern: "example   books web", createdAt: "2025-01-01" });
    expect(bestRuleFor(ORDER, [twin, specific], ALICE)).toEqual({ match: specific, hasConflict: true });
  });
});

describe("planRuleSave", () => {
  const item = { description: ORDER, userId: ALICE };

  it("updates the matched rule when saved with its pattern", () => {
    const plan = planRuleSave(
      rules,
      { pattern: "EXAMPLE BOOKS WEB", ruleType: "personal", userId: ALICE, action: "accept", categoryId: 103 },
      item
    );
    expect(plan.existing).toBe(specific);
    expect(plan.changes).toEqual({ action: { from: "reject", to: "accept" } });
    expect(plan.beatenBy).toBeNull();
  });

  it("warns that a shorter pattern is still outranked on this item", () => {
    const plan = planRuleSave(
      rules,
      { pattern: "EXAMPLE BOOKS", ruleType: "personal", userId: ALICE, action: "accept", categoryId: 103 },
      item
    );
    expect(plan.existing).toBe(broad);
    expect(plan.changes).toEqual({ categoryId: { from: null, to: 103 } });
    expect(plan.beatenBy).toBe(specific);
  });

  it("creates a rule and loses an equal-length same-type tie to the older one", () => {
    const split = rule({ pattern: "EXAMPLE BOOKS WEB", ruleType: "split", userId: null });
    const plan = planRuleSave(
      [split],
      { pattern: "example books web", ruleType: "split", userId: ALICE, action: "reject", categoryId: null },
      item
    );
    expect(plan.existing).toBe(split);

    const fresh = planRuleSave(
      [split],
      { pattern: "BOOKS WEB X", ruleType: "split", userId: ALICE, action: "reject", categoryId: null },
      item
    );
    expect(fresh.existing).toBeNull();
    expect(fresh.matchesItem).toBe(false);
  });

  it("leaves an existing category alone when none is sent", () => {
    const plan = planRuleSave(
      rules,
      { pattern: "EXAMPLE BOOKS WEB", ruleType: "personal", userId: ALICE, action: "reject", categoryId: null },
      item
    );
    expect(plan.changes).toEqual({});
  });
});

describe("computeRuleCoverage", () => {
  it("counts wins and who beats a rule that never applies", () => {
    const coverage = computeRuleCoverage(rules, [
      { description: ORDER, userId: ALICE },
      { description: ORDER, userId: ALICE },
      { description: "EXAMPLE BOOKS KIOSK", userId: ALICE },
      { description: ORDER, userId: BOB },
    ]);
    expect(coverage).toEqual([
      {
        ruleId: broad.id,
        matches: 3,
        wins: 1,
        beatenBy: [{ ruleId: specific.id, count: 2 }],
        conflicts: [],
        affectedIfDeleted: 1,
      },
      {
        ruleId: specific.id,
        matches: 2,
        wins: 2,
        beatenBy: [],
        conflicts: [],
        affectedIfDeleted: 2,
      },
    ]);
  });

  it("flags a same-type tie at the top as a conflict on both rules", () => {
    const older = rule({ pattern: "EXAMPLE BOOKS WEB", action: "accept", createdAt: "2024-01-01" });
    const twin = rule({ pattern: "example   books web", action: "reject", createdAt: "2024-02-01" });
    const coverage = computeRuleCoverage([older, twin], [
      { description: ORDER, userId: ALICE },
      { description: ORDER, userId: ALICE },
    ]);
    const byId = new Map(coverage.map((c) => [c.ruleId, c]));
    expect(byId.get(older.id)!.conflicts).toEqual([{ ruleId: twin.id, count: 2 }]);
    expect(byId.get(twin.id)!.conflicts).toEqual([{ ruleId: older.id, count: 2 }]);
    expect(byId.get(twin.id)!.wins).toBe(0);
  });

  it("ignores ties below a longer winner, and personal-vs-split ties", () => {
    const a = rule({ pattern: "EXAMPLE", createdAt: "2024-01-01" });
    const b = rule({ pattern: "example", createdAt: "2024-02-01" });
    const longer = rule({ pattern: "EXAMPLE BOOKS" });
    const split = rule({ pattern: "EXAMPLE BOOKS", ruleType: "split", userId: null });
    const coverage = computeRuleCoverage([a, b, longer, split], [
      { description: ORDER, userId: ALICE },
    ]);
    expect(coverage.every((c) => c.conflicts.length === 0)).toBe(true);
  });

  it("counts only items whose outcome changes when the rule is deleted", () => {
    // Same outcome as the broad rule it shadows: deleting it changes nothing.
    const broadAccept = rule({ pattern: "OAK", action: "accept", categoryId: 4 });
    const sameOutcome = rule({ pattern: "OAK HARDWARE", action: "accept", categoryId: 4 });
    // Different category: deleting it moves its items to the broad rule.
    const otherCategory = rule({ pattern: "OAK HARDWARE #55", action: "accept", categoryId: 5 });
    const coverage = computeRuleCoverage([broadAccept, sameOutcome, otherCategory], [
      { description: "OAK HARDWARE #10", userId: ALICE },
      { description: "OAK HARDWARE #55 EAST", userId: ALICE },
      { description: "OAK HARDWARE #55 EAST", userId: ALICE },
      { description: "OAK FLORIST", userId: ALICE },
    ]);
    const byId = new Map(coverage.map((c) => [c.ruleId, c]));
    expect(byId.get(sameOutcome.id)!.affectedIfDeleted).toBe(0);
    expect(byId.get(otherCategory.id)!.affectedIfDeleted).toBe(2);
    // The last-resort rule leaves its items with no rule at all.
    expect(byId.get(broadAccept.id)!.affectedIfDeleted).toBe(1);
  });

  it("has nothing to change when a rule is overshadowed or matches nothing", () => {
    const unused = rule({ pattern: "NEVER SEEN" });
    const coverage = computeRuleCoverage([broad, specific, unused], [
      { description: ORDER, userId: ALICE },
    ]);
    const byId = new Map(coverage.map((c) => [c.ruleId, c]));
    expect(byId.get(broad.id)!).toMatchObject({ matches: 1, wins: 0, affectedIfDeleted: 0 });
    expect(byId.get(unused.id)!).toMatchObject({ matches: 0, wins: 0, affectedIfDeleted: 0 });
  });
});
