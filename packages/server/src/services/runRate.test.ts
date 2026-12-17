import { describe, it, expect } from "vitest";
import { computeRunRate } from "./runRate";
import type { ReportTrend } from "./reportTrend";

const trend = (months: string[], household: Array<number | null>, alice?: Array<number | null>): ReportTrend => ({
  months,
  views: [
    { key: "household", label: "Household", series: [{ key: "total", name: "Total", slot: null, values: household }] },
    ...(alice
      ? [{ key: "user:1", label: "Alice", series: [{ key: "total", name: "Total", slot: null, values: alice }] }]
      : []),
  ],
});

describe("computeRunRate", () => {
  it("averages the three months ending at the selected month", () => {
    const rr = computeRunRate(
      trend(["2024-03", "2024-04", "2024-05", "2024-06"], [100, 3000, 3600, 4200], [50, 1500, 1800, 2100]),
      "2024-06"
    );
    expect(rr.window).toEqual(["2024-04", "2024-05", "2024-06"]);
    expect(rr.monthsUsed).toEqual(["2024-04", "2024-05", "2024-06"]);
    expect(rr.figures[0]).toMatchObject({ key: "household", average: 3600, current: 4200 });
    expect(rr.figures[0].vsAverage).toBeCloseTo(600 / 3600);
    expect(rr.figures[1]).toMatchObject({ key: "user:1", average: 1800, current: 2100 });
  });

  it("leaves out months without a snapshot instead of counting zero", () => {
    const rr = computeRunRate(trend(["2024-04", "2024-05", "2024-06"], [2000, null, 3000]), "2024-06");
    expect(rr.monthsUsed).toEqual(["2024-04", "2024-06"]);
    expect(rr.figures[0].average).toBe(2500);
  });

  it("has no comparison when the selected month has no snapshot", () => {
    const rr = computeRunRate(trend(["2024-04", "2024-05"], [2000, 3000]), "2024-06");
    expect(rr.monthsUsed).toEqual(["2024-04", "2024-05"]);
    expect(rr.figures[0]).toMatchObject({ average: 2500, current: null, vsAverage: null });
  });

  it("is empty before any report exists", () => {
    const rr = computeRunRate({ months: [], views: [] }, "2024-06");
    expect(rr).toEqual({ window: ["2024-04", "2024-05", "2024-06"], monthsUsed: [], figures: [] });
  });

  it("crosses a year boundary", () => {
    expect(computeRunRate({ months: [], views: [] }, "2024-01").window).toEqual(["2023-11", "2023-12", "2024-01"]);
  });
});
