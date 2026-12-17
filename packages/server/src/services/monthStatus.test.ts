import { describe, it, expect } from "vitest";
import { computeReport } from "./computeReport";
import { computeMonthStatuses, diffReport, pairOf, type SettlementRecord } from "./monthStatus";
import { category, lineItem, user, type LineItemRow } from "../test/builders";

const ALICE = user(1, "Alice");
const BOB = user(2, "Bob");
const USERS = [ALICE, BOB];
const GROCERIES = category(101, "Groceries");
const RESTAURANTS = category(102, "Restaurants");
const CATEGORIES = [GROCERIES, RESTAURANTS];

const item = (o: Partial<LineItemRow> & Pick<LineItemRow, "date" | "amount">): LineItemRow =>
  lineItem({ userId: ALICE.id, categoryId: GROCERIES.id, ...o });

const snap = (items: LineItemRow[], month: number, year = 2023) =>
  computeReport(items, USERS, CATEGORIES, month, year);

const statuses = (items: LineItemRow[], snapshots = [] as ReturnType<typeof snap>[], settlements: SettlementRecord[] = []) =>
  computeMonthStatuses({ items, users: USERS, categories: CATEGORIES, snapshots, settlements });

// Alice paid $200 of shared groceries in January: Bob owes Alice $100.
const january = () => [
  item({ date: "2023-01-03", amount: 120 }),
  item({ date: "2023-01-10", amount: 80 }),
];

describe("report staleness", () => {
  it("is current right after generating, and not reported without a snapshot", () => {
    const items = january();
    expect(statuses(items).months[0]).toMatchObject({ report: null, stage: "reviewed" });
    const m = statuses(items, [snap(items, 1)]).months[0];
    expect(m.report).toMatchObject({ current: true, diff: null });
    expect(m.stage).toBe("reported");
  });

  it("flags an edit with an accurate diff, and clears when the edit is reverted", () => {
    const items = january();
    const snapshot = snap(items, 1);
    const edited = items.map((i, n) => (n === 0 ? { ...i, amount: 160 } : i));
    const m = statuses(edited, [snapshot]).months[0];
    expect(m.flags.outdated).toBe(true);
    expect(m.stage).toBe("reviewed");
    expect(m.report!.diff!.summary).toBe(
      "1 item changed · total $200 → $240 · settlement $100.00 → $120.00 · Groceries $200 → $240"
    );
    expect(statuses(items, [snapshot]).months[0].flags.outdated).toBe(false);
  });

  it("flags nothing when a bulk touch bumps updated_at without changing data", () => {
    const items = january();
    const snapshot = snap(items, 1);
    const touched = items.map((i) => ({ ...i, updatedAt: "2023-07-01T12:00:00.000Z", note: "backfilled" }));
    expect(statuses(touched, [snapshot]).months[0].flags.outdated).toBe(false);
  });

  it("diffs old snapshots without an item digest by their counts", () => {
    const items = january();
    const { itemStates: _drop, ...legacy } = snap(items, 1);
    const rejected = items.map((i, n) => (n === 1 ? { ...i, status: "rejected" } : i));
    const diff = diffReport(legacy, snap(rejected, 1), pairOf(USERS));
    expect(diff!.itemsChanged).toBeNull();
    expect(diff!.changes[0]).toBe("accepted 2 → 1, rejected 0 → 1");
  });

  it("names both people when the settlement direction flips", () => {
    const items = january();
    const flipped = items.map((i) => ({ ...i, userId: BOB.id }));
    const diff = diffReport(snap(items, 1), snap(flipped, 1), pairOf(USERS));
    expect(diff!.changes).toContain("settlement Bob owes Alice $100.00 → Alice owes Bob $100.00");
  });
});

describe("review", () => {
  it("is not reviewed with a pending item", () => {
    const items = [...january(), item({ date: "2023-01-20", amount: 5, status: "pending" })];
    expect(statuses(items).months[0]).toMatchObject({ reviewed: false, pendingCount: 1, stage: "imported" });
  });

  it("is not reviewed with an accepted uncategorized item", () => {
    const items = [...january(), item({ date: "2023-01-20", amount: 5, categoryId: null })];
    const m = statuses(items).months[0];
    expect(m).toMatchObject({ reviewed: false, uncategorizedCount: 1 });
    expect(m.flags.unreviewed).toBe(true);
  });

  it("ignores rejected uncategorized items", () => {
    const items = [...january(), item({ date: "2023-01-20", amount: 5, categoryId: null, status: "rejected" })];
    expect(statuses(items).months[0].reviewed).toBe(true);
  });
});

describe("settlement", () => {
  // Jan–Apr, each month Alice pays $200 shared: Bob owes $100 per month.
  const months = [1, 2, 3, 4];
  const fourMonths = () =>
    months.flatMap((m) => [item({ date: `2023-0${m}-05`, amount: 200 })]);
  // Canonical direction is Alice (id 1) → Bob (id 2); Bob owes, so the
  // settlement is from Bob to Alice and stored positive.
  const settlement = (over: Partial<SettlementRecord> = {}): SettlementRecord => ({
    id: 1,
    fromUserId: BOB.id,
    toUserId: ALICE.id,
    amountOwed: 400,
    note: null,
    createdAt: "2023-07-11 12:00:00",
    months: months.map((m) => ({ year: 2023, month: m, amountOwed: 100, isAdjustment: false })),
    payments: [
      { id: 1, amount: 180, paidOn: "2023-07-03" },
      { id: 2, amount: 120, paidOn: "2023-07-08" },
      { id: 3, amount: 100, paidOn: "2023-07-11" },
    ],
    ...over,
  });

  it("before settling, every month is open and owed", () => {
    const items = fourMonths();
    const report = statuses(items, months.map((m) => snap(items, m)));
    expect(report.outstanding).toMatchObject({ total: -400, unsettledShares: -400, carried: 0 });
    expect(report.outstanding.openMonths).toEqual(["2023-01", "2023-02", "2023-03", "2023-04"]);
  });

  it("settling Jan–Apr in 3 transfers settles all four months", () => {
    const items = fourMonths();
    const report = statuses(items, months.map((m) => snap(items, m)), [settlement()]);
    expect(report.months.every((m) => m.stage === "settled")).toBe(true);
    expect(report.months.at(-1)!.settlement).toMatchObject({
      settledOn: "2023-07-11",
      paymentCount: 3,
      recorded: -100,
      pendingAdjustment: 0,
      coveredMonths: ["2023-01", "2023-02", "2023-03", "2023-04"],
    });
    expect(report.outstanding).toMatchObject({ total: 0, openMonths: [] });
  });

  it("an edit to a settled month shows an adjustment that the next settlement clears", () => {
    const items = fourMonths();
    const edited = items.map((i) => (i.date.startsWith("2023-03") ? { ...i, amount: 240 } : i));
    const before = statuses(edited, months.map((m) => snap(edited, m)), [settlement()]);
    const march = before.months.find((m) => m.key === "2023-03")!;
    expect(march.flags.adjustmentPending).toBe(true);
    expect(march.settlement!.pendingAdjustment).toBe(-20);
    expect(before.outstanding.total).toBe(-20);

    const next = settlement({
      id: 2,
      amountOwed: 20,
      months: [{ year: 2023, month: 3, amountOwed: 20, isAdjustment: true }],
      payments: [{ id: 4, amount: 20, paidOn: "2023-08-01" }],
    });
    const after = statuses(edited, months.map((m) => snap(edited, m)), [settlement(), next]);
    const marchAfter = after.months.find((m) => m.key === "2023-03")!;
    expect(marchAfter.flags.adjustmentPending).toBe(false);
    // Still reported as settled by the settlement that covered it.
    expect(marchAfter.settlement!.settlementId).toBe(1);
    expect(after.outstanding.total).toBe(0);
  });

  it("carries a short payment forward, and clears it when the next settlement pays it", () => {
    const items = fourMonths();
    const short = settlement({ payments: [{ id: 1, amount: 360, paidOn: "2023-07-11" }] });
    const report = statuses(items, months.map((m) => snap(items, m)), [short]);
    expect(report.outstanding).toMatchObject({ carried: -40, total: -40 });

    const july = [...items, item({ date: "2023-07-05", amount: 200 })];
    const catchUp = settlement({
      id: 2,
      amountOwed: 140,
      months: [{ year: 2023, month: 7, amountOwed: 100, isAdjustment: false }],
      payments: [{ id: 2, amount: 140, paidOn: "2023-08-02" }],
    });
    const later = statuses(july, [...months, 7].map((m) => snap(july, m)), [short, catchUp]);
    expect(later.outstanding.total).toBe(0);
  });
});
