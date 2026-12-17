import { describe, it, expect } from "vitest";
import type { ParsedLineItem } from "@finance-tracker/shared";
import type { ProfileResult } from "../parsers";
import { guessUserId, planImport, type ExistingRow, type PlanFileInput } from "./importPlan";

const USER = 1;

const row = (date: string, description: string, amount: number): ParsedLineItem => ({
  date,
  description,
  amount,
  isCredit: false,
});

const file = (
  items: ParsedLineItem[],
  overrides: Partial<PlanFileInput> = {}
): PlanFileInput => {
  const parsed: ProfileResult = {
    profile: "amex",
    institution: "amex",
    items,
    skipped: [],
    cardMembers: [],
  };
  return { fileName: "f.csv", userId: USER, institution: null, parsed, ...overrides };
};

const stored = (item: ParsedLineItem, overrides: Partial<ExistingRow> = {}): ExistingRow => ({
  ...item,
  userId: USER,
  institution: "amex",
  fingerprint: null,
  ...overrides,
});

const coffee = row("2024-02-09", "CAFE", 4.5);
const snack = row("2024-01-17", "VENDING MACHINE         SPRINGFIELD", 2.5);

describe("planImport — count-aware dedupe", () => {
  it("drops a boundary-day overlap row", () => {
    const [plan] = planImport([file([coffee])], [stored(coffee)]);
    expect(plan.newItems).toHaveLength(0);
    expect(plan.duplicateCount).toBe(1);
  });

  it("keeps genuine same-day repeats on first import", () => {
    const [plan] = planImport([file([snack, snack])], []);
    expect(plan.newItems).toHaveLength(2);
  });

  it("adds only the missing copy when an earlier export had a partial day", () => {
    const [plan] = planImport([file([snack, snack])], [stored(snack)]);
    expect(plan.newItems).toHaveLength(1);
    expect(plan.duplicateCount).toBe(1);
  });

  it("is idempotent when the same file is uploaded again", () => {
    const items = [coffee, snack, snack];
    const [plan] = planImport([file(items)], items.map((i) => stored(i)));
    expect(plan.newItems).toHaveLength(0);
  });

  it("matches across whitespace padding differences between exports", () => {
    const repadded = { ...snack, description: "VENDING MACHINE SPRINGFIELD" };
    const [plan] = planImport([file([repadded])], [stored(snack)]);
    expect(plan.newItems).toHaveLength(0);
  });

  it("does not treat another user's or institution's row as a duplicate", () => {
    const [plan] = planImport(
      [file([coffee])],
      [stored(coffee, { userId: 2 }), stored(coffee, { institution: "td" })]
    );
    expect(plan.newItems).toHaveLength(1);
  });

  it("dedupes overlapping files dropped in the same batch", () => {
    const tea = row("2024-02-10", "TEA", 3);
    const [first, second] = planImport(
      [file([coffee, tea]), file([tea, row("2024-02-11", "CAKE", 6)])],
      []
    );
    expect(first.newItems).toHaveLength(2);
    expect(second.newItems.map((i) => i.description)).toEqual(["CAKE"]);
  });

  it("uses a stored fingerprint over recomputing it", () => {
    const [plan] = planImport(
      [file([coffee])],
      [stored(coffee, { description: "edited", fingerprint: "1|amex|2024-02-09|cafe|450|dr" })]
    );
    expect(plan.newItems).toHaveLength(0);
  });
});

describe("planImport — file metadata and errors", () => {
  it("reports date range and months touched", () => {
    const [plan] = planImport([file([row("2024-02-09", "A", 1), row("2024-03-12", "B", 2)])], []);
    expect(plan).toMatchObject({
      dateFrom: "2024-02-09",
      dateTo: "2024-03-12",
      months: ["2024-02", "2024-03"],
      institution: "amex",
      error: null,
    });
  });

  it("errors when the chosen institution contradicts the content", () => {
    const [plan] = planImport([file([coffee], { institution: "td" })], []);
    expect(plan.error).toMatch(/looks like AMEX/);
    expect(plan.newItems).toHaveLength(0);
  });

  it("errors when no user is set", () => {
    const [plan] = planImport([file([coffee], { userId: null })], []);
    expect(plan.error).toMatch(/Pick whose statement/);
  });

  it("passes parse errors through", () => {
    const [plan] = planImport([file([], { parsed: { error: "File is empty" } })], []);
    expect(plan.error).toBe("File is empty");
  });
});

describe("planImport — near duplicates", () => {
  it("flags a stored row the new export no longer contains, matched by amount", () => {
    const pending = row("2024-02-09", "ONLINE SHOP PENDING", 20.5);
    const posted = row("2024-02-10", "ONLINE SHOP*ABC123", 20.5);
    const [plan] = planImport([file([coffee, posted])], [stored(pending), stored(coffee)]);
    expect(plan.newItems).toHaveLength(1);
    expect(plan.nearDuplicates).toEqual([
      {
        incoming: { date: "2024-02-10", description: "ONLINE SHOP*ABC123", amount: 20.5 },
        existing: { date: "2024-02-09", description: "ONLINE SHOP PENDING" },
      },
    ]);
  });

  it("does not flag rows outside the file's range", () => {
    const old = row("2024-02-08", "X", 9);
    const [plan] = planImport([file([row("2024-02-09", "Y", 9)])], [stored(old)]);
    expect(plan.nearDuplicates).toEqual([]);
  });

  it("does not flag repeat purchases the new export still contains", () => {
    const monday = row("2024-02-05", "EXAMPLE BAKERY", 6.75);
    const tuesday = row("2024-02-06", "EXAMPLE BAKERY", 6.75);
    const [plan] = planImport([file([monday, tuesday])], [stored(monday)]);
    expect(plan.newItems).toEqual([expect.objectContaining({ date: "2024-02-06" })]);
    expect(plan.nearDuplicates).toEqual([]);
  });
});

describe("guessUserId", () => {
  const users = [
    { id: 1, name: "Alice" },
    { id: 2, name: "Bob" },
  ];

  it("finds a user's name in the file name", () => {
    expect(guessUserId("bob-export-1.csv", [], users)).toBe(2);
    expect(guessUserId("Alice_Card_Export.csv", [], users)).toBe(1);
  });

  it("falls back to the card member column", () => {
    expect(guessUserId("download.csv", ["ALICE DOE"], users)).toBe(1);
  });

  it("returns null when nothing or more than one user matches", () => {
    expect(guessUserId("export.csv", [], users)).toBeNull();
    expect(guessUserId("alice-bob.csv", [], users)).toBeNull();
  });
});
