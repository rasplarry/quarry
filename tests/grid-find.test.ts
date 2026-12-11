import { describe, expect, test } from "bun:test";
import { moveCell, pastePlan, rectCellCount, rectOf } from "../public/grid-range";
import { findMatches, findPattern, matchIndexFrom, replacementFor } from "../public/sql-find";

describe("grid cell ranges", () => {
  test("a range is the rectangle between anchor and focus in either direction", () => {
    const rect = rectOf({ row: 4, col: 1 }, { row: 2, col: 3 });
    expect(rect).toEqual({ top: 2, bottom: 4, left: 1, right: 3 });
    expect(rectCellCount(rect)).toBe(9);
  });

  test("moving a cell stays inside the grid", () => {
    expect(moveCell({ row: 0, col: 0 }, -1, -1, 5, 3)).toEqual({ row: 0, col: 0 });
    expect(moveCell({ row: 4, col: 2 }, 1, 9, 5, 3)).toEqual({ row: 4, col: 2 });
    expect(moveCell({ row: 1, col: 1 }, 1, 0, 5, 3)).toEqual({ row: 1, col: 2 });
  });

  test("one copied value fills every selected cell", () => {
    expect(pastePlan("x\n", rectOf({ row: 0, col: 0 }, { row: 1, col: 1 }), 10, 10)).toEqual([
      { row: 0, col: 0, value: "x" }, { row: 0, col: 1, value: "x" },
      { row: 1, col: 0, value: "x" }, { row: 1, col: 1, value: "x" }
    ]);
  });

  test("a copied block pastes from the top-left cell and is clipped to the grid", () => {
    const writes = pastePlan("a\tb\r\nc\td\n", { top: 2, left: 1, bottom: 2, right: 1 }, 3, 2);
    expect(writes).toEqual([{ row: 2, col: 1, value: "a" }]);
  });
});

describe("SQL editor find", () => {
  const plain = { matchCase: false, wholeWord: false, regex: false };

  test("plain text is literal and case-insensitive by default", () => {
    expect(findMatches("SELECT a.* FROM a; select 1", "select", plain)).toEqual([{ start: 0, end: 6 }, { start: 19, end: 25 }]);
    expect(findMatches("a.* a.b", "a.*", plain)).toEqual([{ start: 0, end: 3 }]);
    expect(findMatches("Select select", "select", { ...plain, matchCase: true })).toEqual([{ start: 7, end: 13 }]);
  });

  test("whole word skips identifiers that only contain the query", () => {
    expect(findMatches("id user_id id2 id", "id", { ...plain, wholeWord: true })).toEqual([{ start: 0, end: 2 }, { start: 15, end: 17 }]);
  });

  test("invalid regex reports null and empty matches never loop", () => {
    expect(findMatches("abc", "(", { ...plain, regex: true })).toBeNull();
    expect(findPattern("(", { ...plain, regex: true })).toBeNull();
    expect(findMatches("abc", "x*", { ...plain, regex: true })).toEqual([]);
  });

  test("regex replacement expands groups; plain replacement is literal", () => {
    expect(replacementFor("user_id", "(\\w+)_id", "$1_key", { ...plain, regex: true })).toBe("user_key");
    expect(replacementFor("a", "a", "$1", plain)).toBe("$1");
  });

  test("the next match starts at the caret and wraps", () => {
    const matches = [{ start: 2, end: 3 }, { start: 8, end: 9 }];
    expect(matchIndexFrom(matches, 5)).toBe(1);
    expect(matchIndexFrom(matches, 9)).toBe(0);
    expect(matchIndexFrom([], 0)).toBe(-1);
  });
});
