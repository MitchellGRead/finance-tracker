import { describe, it, expect, vi } from "vitest";

// planSettlement is pure; keep the module's DB import from opening a file.
vi.mock("../db", () => ({ db: {} }));

import { computeReport } from "./computeReport";
import { computeMonthStatuses, type SettlementRecord } from "./monthStatus";
import { paymentDifference, planSettlement } from "./settlements";
import { category, lineItem, user, type LineItemRow } from "../test/builders";

const ALICE = user(1, "Alice");
const BOB = user(2, "Bob");
const USERS = [ALICE, BOB];
const GROCERIES = category(101, "Groceries");

// Each month Alice pays $200 of shared groceries: Bob owes $100.
const MONTHS = [1, 2, 3, 4];
const itemsFor = (months: number[], amount = 200): LineItemRow[] =>
  months.map((m) =>
    lineItem({ date: `2023-${String(m).padStart(2, "0")}-05`, amount, userId: ALICE.id, categoryId: GROCERIES.id })
  );
const snap = (items: LineItemRow[], m: number) => computeReport(items, USERS, [GROCERIES], m, 2023);
const status = (items: LineItemRow[], reported: number[], settlements: SettlementRecord[] = []) =>
  computeMonthStatuses({
    items,
    users: USERS,
    categories: [GROCERIES],
    snapshots: reported.map((m) => snap(items, m)),
    settlements,
  });
const keys = (months: number[]) => months.map((m) => `2023-${String(m).padStart(2, "0")}`);

describe("planSettlement", () => {
  it("settles Jan–Apr: Bob owes Alice the sum of the four shares", () => {
    const items = itemsFor(MONTHS);
    const plan = planSettlement(status(items, MONTHS), keys(MONTHS));
    expect(plan.problems).toEqual([]);
    expect(plan.months.map((m) => [m.key, m.share])).toEqual(keys(MONTHS).map((k) => [k, -100]));
    expect(plan).toMatchObject({ total: -400, amountOwed: 400, fromUserId: BOB.id, toUserId: ALICE.id });
  });

  it("refuses months whose report is missing or outdated, or that are settled or empty", () => {
    const items = itemsFor(MONTHS);
    const snapshots = [1, 2].map((m) => snap(items, m));
    const edited = items.map((i) => (i.date.startsWith("2023-02") ? { ...i, amount: 300 } : i));
    const settled: SettlementRecord = {
      id: 1,
      fromUserId: BOB.id,
      toUserId: ALICE.id,
      amountOwed: 100,
      note: null,
      createdAt: "2023-02-01",
      months: [{ year: 2023, month: 1, amountOwed: 100, isAdjustment: false }],
      payments: [{ id: 1, amount: 100, paidOn: "2023-02-01" }],
    };
    const s = computeMonthStatuses({ items: edited, users: USERS, categories: [GROCERIES], snapshots, settlements: [settled] });
    expect(planSettlement(s, ["2023-01", "2023-02", "2023-03", "2023-09"]).problems).toEqual([
      { key: "2023-01", problem: "already_settled" },
      { key: "2023-02", problem: "report_outdated" },
      { key: "2023-03", problem: "no_report" },
      { key: "2023-09", problem: "no_items" },
    ]);
  });

  it("includes pending adjustments and the carried difference", () => {
    const items = itemsFor([1, 2]);
    const first: SettlementRecord = {
      id: 1,
      fromUserId: BOB.id,
      toUserId: ALICE.id,
      amountOwed: 100,
      note: null,
      createdAt: "2023-02-01",
      months: [{ year: 2023, month: 1, amountOwed: 100, isAdjustment: false }],
      // Paid $10 short.
      payments: [{ id: 1, amount: 90, paidOn: "2023-02-01" }],
    };
    // January later grows from $200 to $240 shared: $20 more owed.
    const edited = items.map((i) => (i.date.startsWith("2023-01") ? { ...i, amount: 240 } : i));
    const s = computeMonthStatuses({
      items: edited,
      users: USERS,
      categories: [GROCERIES],
      snapshots: [1, 2].map((m) => snap(edited, m)),
      settlements: [first],
    });
    const plan = planSettlement(s, ["2023-02"]);
    expect(plan.adjustments).toEqual([{ key: "2023-01", year: 2023, month: 1, amount: -20 }]);
    expect(plan.carried).toBe(-10);
    expect(plan).toMatchObject({ total: -130, amountOwed: 130, fromUserId: BOB.id });
  });

  it("undoing a settlement that a later one adjusted does not double-count what was paid", () => {
    const january = itemsFor([1]);
    const raised = january.map((i) => ({ ...i, amount: 220 })); // share −100 → −110
    // S1 covered January at −100; S2 later paid the −10 adjustment. S1 is undone.
    const s2: SettlementRecord = {
      id: 2,
      fromUserId: BOB.id,
      toUserId: ALICE.id,
      amountOwed: 10,
      note: null,
      createdAt: "2023-03-01",
      months: [{ year: 2023, month: 1, amountOwed: 10, isAdjustment: true }],
      payments: [{ id: 2, amount: 10, paidOn: "2023-03-01" }],
    };
    const s = computeMonthStatuses({
      items: raised,
      users: USERS,
      categories: [GROCERIES],
      snapshots: [snap(raised, 1)],
      settlements: [s2],
    });
    expect(s.outstanding.total).toBe(-100);
    const plan = planSettlement(s, ["2023-01"]);
    expect(plan.months[0].share).toBe(-100);

    // Re-settling January at −100 leaves nothing pending.
    const s3: SettlementRecord = { ...s2, id: 3, amountOwed: 100,
      months: [{ year: 2023, month: 1, amountOwed: 100, isAdjustment: false }],
      payments: [{ id: 3, amount: 100, paidOn: "2023-03-02" }] };
    const after = computeMonthStatuses({
      items: raised, users: USERS, categories: [GROCERIES], snapshots: [snap(raised, 1)], settlements: [s2, s3],
    });
    expect(after.months[0].flags.adjustmentPending).toBe(false);
    expect(after.outstanding.total).toBe(0);
  });

  it("settles a zero-share month with no transfers", () => {
    const personal = itemsFor([1]).map((i) => ({ ...i, splitRatio: 1 }));
    const plan = planSettlement(status(personal, [1]), ["2023-01"]);
    expect(plan).toMatchObject({ problems: [], amountOwed: 0 });
  });

  it("flips direction when the other person owes overall", () => {
    const items = itemsFor([1]).map((i) => ({ ...i, userId: BOB.id }));
    const plan = planSettlement(status(items, [1]), ["2023-01"]);
    expect(plan).toMatchObject({ total: 100, fromUserId: ALICE.id, toUserId: BOB.id, amountOwed: 100 });
  });
});

describe("paymentDifference", () => {
  const base: SettlementRecord = {
    id: 1,
    fromUserId: 2,
    toUserId: 1,
    amountOwed: 700,
    note: null,
    createdAt: "2023-07-11",
    months: [],
    payments: [
      { id: 1, amount: 450, paidOn: "2023-07-11" },
      { id: 2, amount: 250, paidOn: "2023-07-12" },
    ],
  };
  it("is zero when transfers cover what was owed", () => expect(paymentDifference(base)).toBe(0));
  it("is negative when underpaid", () =>
    expect(paymentDifference({ ...base, payments: [{ id: 1, amount: 680, paidOn: "2023-07-11" }] })).toBe(-20));
});
