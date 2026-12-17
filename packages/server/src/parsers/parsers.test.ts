import { describe, it, expect } from "vitest";
import { parseStatement, StatementParseError } from "./index";
import { parseAmount, parseDate } from "./fields";

describe("parseAmount", () => {
  it.each([
    ["17.25", 17.25],
    ["-17.25", -17.25],
    ["1,234.56", 1234.56],
    ["$1,234.56", 1234.56],
    ["(45.00)", -45],
    ["600", 600],
    [" 7.5 ", 7.5],
  ])("reads %s", (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each(["", "abc", "12.3.4", "--5"])("rejects %j", (input) => {
    expect(parseAmount(input)).toBeNull();
  });
});

describe("parseDate", () => {
  it("reads each style to ISO", () => {
    expect(parseDate("3 Feb 2024", "dmy_text")).toBe("2024-02-03");
    expect(parseDate("03/09/2024", "mdy_slash")).toBe("2024-03-09");
    expect(parseDate("2024-01-15", "iso")).toBe("2024-01-15");
  });

  it("rejects dates that do not exist", () => {
    expect(parseDate("02/31/2024", "mdy_slash")).toBeNull();
    expect(parseDate("31 Foo 2024", "dmy_text")).toBeNull();
  });
});

describe("parseStatement — Amex", () => {
  const amex = [
    "﻿Date,Date Processed,Description,Card Member,Account #,Amount",
    "14 Feb 2024,14 Feb 2024,CARD FEE,JANE DOE,-10001,10.50",
    '12 Feb 2024,13 Feb 2024,"EXAMPLE, LTD            SPRINGFIELD",JANE DOE,-10001,"1,234.56"',
    "09 Feb 2024,09 Feb 2024,PAYMENT RECEIVED - THANK YOU,JANE DOE,-10001,-300.00",
    "",
  ].join("\n");

  it("detects the format and maps columns by header name", () => {
    const result = parseStatement(amex);
    expect(result.profile).toBe("amex");
    expect(result.institution).toBe("amex");
    expect(result.items).toEqual([
      { date: "2024-02-14", description: "CARD FEE", amount: 10.5, isCredit: false },
      { date: "2024-02-12", description: "EXAMPLE, LTD            SPRINGFIELD", amount: 1234.56, isCredit: false },
      { date: "2024-02-09", description: "PAYMENT RECEIVED - THANK YOU", amount: 300, isCredit: true },
    ]);
    expect(result.cardMembers).toEqual(["JANE DOE"]);
  });

  it("reads reordered columns", () => {
    const result = parseStatement("Amount,Description,Date\n4.50,COFFEE,01 Jan 2024");
    expect(result.items).toEqual([
      { date: "2024-01-01", description: "COFFEE", amount: 4.5, isCredit: false },
    ]);
  });

  it("reports unreadable rows instead of dropping them silently", () => {
    const result = parseStatement(
      "Date,Description,Amount\n01 Jan 2024,COFFEE,4.50\nnot a date,TEA,3.00\n02 Jan 2024,CAKE,n/a"
    );
    expect(result.items).toHaveLength(1);
    expect(result.skipped).toEqual([
      { row: 3, reason: 'unreadable date "not a date"' },
      { row: 4, reason: 'unreadable amount "n/a"' },
    ]);
  });
});

describe("parseStatement — TD", () => {
  it("reads the MM/DD/YYYY export with CRLF", () => {
    const content =
      "03/09/2024,EXAMPLE BOOKS #10001,35.00,,135.00\r\n" +
      "03/02/2024,PAYMENT - THANK YOU,,80.00,100.00\r\n";
    const result = parseStatement(content);
    expect(result.profile).toBe("td_mdy");
    expect(result.items).toEqual([
      { date: "2024-03-09", description: "EXAMPLE BOOKS #10001", amount: 35, isCredit: false },
      { date: "2024-03-02", description: "PAYMENT - THANK YOU", amount: 80, isCredit: true },
    ]);
  });

  it("reads the quoted ISO-date export that used to import zero rows", () => {
    const content = [
      '"2024-01-02","E-TRANSFER abc","50",,"950.00"',
      '"2024-01-03","E-TRANSFER IN",,"50","1000.00"',
    ].join("\n");
    const result = parseStatement(content);
    expect(result.profile).toBe("td_iso");
    expect(result.institution).toBe("td");
    expect(result.items).toEqual([
      { date: "2024-01-02", description: "E-TRANSFER abc", amount: 50, isCredit: false },
      { date: "2024-01-03", description: "E-TRANSFER IN", amount: 50, isCredit: true },
    ]);
  });

  it("reads a spreadsheet-resaved file that mixes both date styles", () => {
    const result = parseStatement(
      '"2024-04-05","A","1",,"9"\n04/04/2024,B,2,,7\n"2024-04-03","C","3",,"4"'
    );
    expect(result.profile).toBe("td_iso");
    expect(result.items.map((i) => i.date)).toEqual(["2024-04-05", "2024-04-04", "2024-04-03"]);
  });

  it("skips a header row if one is present", () => {
    const result = parseStatement(
      "Date,Description,Debit,Credit,Balance\n03/09/2024,COFFEE,4.00,,10.00"
    );
    expect(result.items).toHaveLength(1);
    expect(result.skipped).toEqual([{ row: 1, reason: "header row" }]);
  });
});

describe("parseStatement — failures", () => {
  it("rejects an empty file", () => {
    expect(() => parseStatement("\n\n")).toThrow(StatementParseError);
  });

  it("rejects an unrecognized format", () => {
    expect(() => parseStatement("foo,bar\n1,2")).toThrow(/Unrecognized format/);
  });

  it("rejects a recognized file with no readable rows", () => {
    expect(() => parseStatement("Date,Description,Amount\nbad,X,1")).toThrow(
      /no rows could be read/
    );
  });
});
