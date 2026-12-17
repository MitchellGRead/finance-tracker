import { describe, it, expect } from "vitest";
import {
  normalizeForMatch,
  descriptionMatchesPattern,
  patternMatchLength,
  patternsAreEquivalent,
} from "@finance-tracker/shared";

// Descriptions are fixed-width column dumps from the statement CSVs. These are
// made up but keep the padding, which is why such rules used to silently never
// fire.
const RIVER_BOOKS = "RIVER BOOKS        SPRINGFIELD";
const OAK_HARDWARE = "OAK HARDWARE       SPRINGFIELD";

describe("normalizeForMatch", () => {
  it("collapses whitespace runs and lowercases", () => {
    expect(normalizeForMatch(RIVER_BOOKS)).toBe("river books springfield");
  });

  it("collapses tabs and newlines, not just spaces", () => {
    expect(normalizeForMatch("A\t\tB\nC")).toBe("a b c");
  });

  it("trims leading and trailing whitespace", () => {
    expect(normalizeForMatch("  PADDED  ")).toBe("padded");
  });
});

describe("descriptionMatchesPattern", () => {
  it("matches a pattern spanning a run of spaces in the description", () => {
    expect(descriptionMatchesPattern(RIVER_BOOKS, "RIVER BOOKS SPRING")).toBe(true);
    expect(descriptionMatchesPattern(OAK_HARDWARE, "OAK HARDWARE SPRING")).toBe(true);
  });

  it("matches the full padded pattern too", () => {
    expect(descriptionMatchesPattern(RIVER_BOOKS, "TOY BARN SPRINGFIELD")).toBe(
      false
    );
    expect(
      descriptionMatchesPattern(
        "TOY BARN           SPRINGFIELD",
        "TOY BARN SPRINGFIELD"
      )
    ).toBe(true);
  });

  it("stays case-insensitive", () => {
    expect(descriptionMatchesPattern("Puzzle Club", "PUZZLE CLUB")).toBe(
      true
    );
  });

  it("still matches single-token patterns", () => {
    expect(descriptionMatchesPattern(RIVER_BOOKS, "RIVER")).toBe(true);
  });

  it("does not match unrelated descriptions", () => {
    expect(descriptionMatchesPattern(RIVER_BOOKS, "OAK HARDWARE SPRING")).toBe(false);
    expect(descriptionMatchesPattern("TOY BARN #55", "KITE")).toBe(
      false
    );
  });

  it("treats an all-whitespace or empty pattern as no match", () => {
    // Otherwise "" would match every description and hijack every import.
    expect(descriptionMatchesPattern(RIVER_BOOKS, "")).toBe(false);
    expect(descriptionMatchesPattern(RIVER_BOOKS, "   ")).toBe(false);
  });

  it("normalizes the pattern side as well as the description", () => {
    expect(descriptionMatchesPattern("RIVER BOOKS SPRINGFIELD", "RIVER BOOKS    SPRING")).toBe(
      true
    );
  });
});

describe("patternMatchLength", () => {
  it("ranks by normalized length so padding cannot inflate precedence", () => {
    expect(patternMatchLength("RIVER BOOKS    SPRING")).toBe(
      patternMatchLength("RIVER BOOKS SPRING")
    );
    expect(patternMatchLength("OAK HARDWARE SPRING")).toBeGreaterThan(
      patternMatchLength("OAK HARDWARE")
    );
  });
});

describe("patternsAreEquivalent", () => {
  it("treats padding- and case-only differences as the same rule", () => {
    expect(patternsAreEquivalent("RIVER BOOKS SPRING", "river books   spring")).toBe(true);
  });

  it("keeps genuinely different patterns distinct", () => {
    expect(patternsAreEquivalent("RIVER BOOKS SPRING", "RIVER BOOKS SPRINGFIELD")).toBe(
      false
    );
  });
});
