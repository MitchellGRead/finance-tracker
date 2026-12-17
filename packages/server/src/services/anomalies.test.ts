import { describe, it, expect } from "vitest";
import type { ReportSnapshot } from "@finance-tracker/shared";
import { applyDismissals, detectAnomalies, merchantKey, median, type AnomalyItem } from "./anomalies";

// Made-up fixtures: a month where two categories spike, and a month with
// one large purchase in a new category.
const HOBBY = 101;
const GARDEN = 102;
const RENT = 103;
const GROCERIES = 104;
const MUSIC = 105;
const NAMES: Record<number, string> = {
  [HOBBY]: "Hobby",
  [GARDEN]: "Garden",
  [RENT]: "Rent",
  [GROCERIES]: "Groceries",
  [MUSIC]: "Music",
};
const categoryName = (id: number | null) => (id === null ? "Uncategorized" : NAMES[id] ?? "?");

const snapshot = (year: number, month: number, totals: Record<number, number>): ReportSnapshot => ({
  periodMonth: month,
  periodYear: year,
  generatedAt: "2024-08-01T00:00:00Z",
  categoryTotals: Object.entries(totals).map(([id, total]) => ({
    categoryId: Number(id),
    categoryName: categoryName(Number(id)),
    total,
  })),
  userBreakdowns: [],
  splitSummary: { settlements: [] },
  lineItemCount: 0,
  acceptedCount: 0,
  rejectedCount: 0,
});

let nextId = 1;
const item = (date: string, description: string, amount: number, categoryId: number | null, extra: Partial<AnomalyItem> = {}): AnomalyItem => ({
  id: nextId++,
  date,
  description,
  amount,
  isCredit: false,
  status: "accepted",
  categoryId,
  ...extra,
});

// Jan–Jun 2024 baseline: Hobby typical $100, Garden $50, Rent $1,400.
const baseline: Array<[number, Record<number, number>]> = [
  [1, { [HOBBY]: 100, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
  [2, { [HOBBY]: 100, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
  [3, { [HOBBY]: 100, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
  [4, { [HOBBY]: 120, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
  [5, { [HOBBY]: 80, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
  [6, { [HOBBY]: 100, [GARDEN]: 50, [RENT]: 1400, [GROCERIES]: 300 }],
];
const snapshots = [
  ...baseline.map(([m, totals]) => snapshot(2024, m, totals)),
  snapshot(2024, 7, { [HOBBY]: 1500, [GARDEN]: 800, [RENT]: 1400, [GROCERIES]: 320 }),
];
const rentHistory = baseline.map(([m]) => item(`2024-0${m}-01`, "RENT", 1400, RENT));
const bulkHistory = baseline.map(([m]) => item(`2024-0${m}-10`, "BULK STORE #1", 270, GROCERIES));

const telescope = item("2024-07-08", "TELESCOPE SHOP", 1250, HOBBY);
const greenhouse = item("2024-07-20", "GREENHOUSE KIT #1    SPRINGFIELD", 450, GARDEN);
const planters = item("2024-07-22", "PLANTER BEDS", 310, GARDEN);
const julyItems = [
  ...rentHistory,
  ...bulkHistory,
  telescope,
  greenhouse,
  planters,
  item("2024-07-01", "RENT", 1400, RENT),
  item("2024-07-10", "BULK STORE #2", 280, GROCERIES),
  item("2024-07-11", "SOME REFUND", 900, null, { isCredit: true }),
  item("2024-07-12", "BIG BUT REJECTED", 5000, null, { status: "rejected" }),
];

describe("detectAnomalies — Jul 2024", () => {
  const anomalies = detectAnomalies({
    month: 7,
    year: 2024,
    snapshots,
    items: julyItems,
    categoryName,
  });

  it("flags Hobby and Garden as spikes, with the purchases behind them", () => {
    expect(anomalies.map((a) => [a.kind, a.label])).toEqual([
      ["category_spike", "Hobby"],
      ["category_spike", "Garden"],
    ]);
    const [hobby, garden] = anomalies;
    expect(hobby).toMatchObject({ subjectKey: `cat:${HOBBY}`, amount: 1500, typical: 100, baselineMonths: 6 });
    expect(hobby.drivers.map((d) => d.description)).toEqual(["TELESCOPE SHOP"]);
    expect(garden.drivers).toEqual([
      { lineItemId: greenhouse.id, date: "2024-07-20", description: "GREENHOUSE KIT #1 SPRINGFIELD", amount: 450 },
      { lineItemId: planters.id, date: "2024-07-22", description: "PLANTER BEDS", amount: 310 },
    ]);
  });

  it("never flags recurring charges, credits or rejected items", () => {
    const labels = JSON.stringify(anomalies);
    expect(labels).not.toContain("RENT");
    expect(labels).not.toContain("BULK STORE");
    expect(labels).not.toContain("REFUND");
    expect(labels).not.toContain("REJECTED");
  });

  it("lists large items on their own when their category did not spike", () => {
    const quiet = snapshots.map((s) =>
      s.periodMonth === 7 ? snapshot(2024, 7, { [HOBBY]: 1200, [GARDEN]: 50, [RENT]: 1400 }) : s
    );
    const result = detectAnomalies({ month: 7, year: 2024, snapshots: quiet, items: julyItems, categoryName });
    // Hobby still spikes ($1,200 vs $100); Garden no longer does, so its purchases stand alone.
    expect(result.map((a) => [a.kind, a.subjectKey])).toEqual([
      ["category_spike", `cat:${HOBBY}`],
      ["large_item", `item:${greenhouse.id}`],
      ["large_item", `item:${planters.id}`],
    ]);
    expect(result[1]).toMatchObject({ label: "GREENHOUSE KIT #1 SPRINGFIELD", categoryName: "Garden", typical: 50 });
  });
});

describe("detectAnomalies — large purchase in a new category", () => {
  const priorMonthsSnapshots = [11, 12].map((m) => snapshot(2023, m, { [RENT]: 1400, [GROCERIES]: 300 }))
    .concat([1, 2].map((m) => snapshot(2024, m, { [RENT]: 1400, [GROCERIES]: 300 })));
  const piano = item("2024-03-10", "PIANO STORE", 2350, MUSIC);

  it("flags a large charge in a category with no history", () => {
    const result = detectAnomalies({
      month: 3,
      year: 2024,
      snapshots: [...priorMonthsSnapshots, snapshot(2024, 3, { [RENT]: 1400, [GROCERIES]: 320, [MUSIC]: 2350 })],
      items: [piano],
      categoryName,
    });
    // Music has no track record, so it cannot "spike" — the item carries it.
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: "large_item", subjectKey: `item:${piano.id}`, categoryName: "Music", typical: null });
  });

  it("still flags large items before there is enough history for spikes", () => {
    const result = detectAnomalies({
      month: 3,
      year: 2024,
      snapshots: [snapshot(2024, 2, { [RENT]: 1400 }), snapshot(2024, 3, { [MUSIC]: 2350 })],
      items: [piano],
      categoryName,
    });
    expect(result.map((a) => a.kind)).toEqual(["large_item"]);
  });
});

describe("baselines", () => {
  it("leave out months without a report rather than counting them as zero", () => {
    // Only Apr–Jun have reports; Hobby at $500 typical, $900 is not 2×.
    const sparse = [
      snapshot(2024, 4, { [HOBBY]: 500 }),
      snapshot(2024, 5, { [HOBBY]: 490 }),
      snapshot(2024, 6, { [HOBBY]: 510 }),
      snapshot(2024, 7, { [HOBBY]: 900 }),
    ];
    expect(detectAnomalies({ month: 7, year: 2024, snapshots: sparse, items: [], categoryName })).toEqual([]);
  });

  it("need the category to have spend in enough prior months to spike", () => {
    const thin = [
      snapshot(2024, 4, { [HOBBY]: 100, [RENT]: 1 }),
      snapshot(2024, 5, { [RENT]: 1 }),
      snapshot(2024, 6, { [RENT]: 1 }),
      snapshot(2024, 7, { [HOBBY]: 2000 }),
    ];
    expect(detectAnomalies({ month: 7, year: 2024, snapshots: thin, items: [], categoryName })).toEqual([]);
  });
});

describe("helpers", () => {
  it("merchantKey drops reference tokens", () => {
    expect(merchantKey("SEND E-TFR ***aB1")).toBe("send e-tfr");
    expect(merchantKey("SEND E-TFR   ***cD2")).toBe("send e-tfr");
    expect(merchantKey("EXAMPLE * REF123 SPRINGFIELD")).toBe("example springfield");
  });

  it("median handles even and odd lengths", () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("applyDismissals", () => {
  const detect = (snaps: ReportSnapshot[]) =>
    detectAnomalies({ month: 7, year: 2024, snapshots: snaps, items: julyItems, categoryName });
  const dismissal = {
    periodYear: 2024,
    periodMonth: 7,
    kind: "category_spike",
    subjectKey: `cat:${GARDEN}`,
    note: "expected — annual order",
    createdAt: "2024-08-02 00:00:00",
  };

  it("keeps a dismissal after the report is regenerated with different numbers", () => {
    const regenerated = snapshots.map((s) =>
      s.periodMonth === 7 ? snapshot(2024, 7, { [HOBBY]: 1600, [GARDEN]: 900, [RENT]: 1400 }) : s
    );
    for (const snaps of [snapshots, regenerated]) {
      const result = applyDismissals(detect(snaps), [dismissal], 7, 2024);
      expect(result.find((a) => a.label === "Garden")!.dismissal).toEqual({
        note: "expected — annual order",
        dismissedAt: "2024-08-02 00:00:00",
      });
      expect(result.find((a) => a.label === "Hobby")!.dismissal).toBeNull();
    }
  });

  it("does not carry a dismissal into another month", () => {
    const result = applyDismissals(detect(snapshots), [{ ...dismissal, periodMonth: 6 }], 7, 2024);
    expect(result.every((a) => a.dismissal === null)).toBe(true);
  });
});
