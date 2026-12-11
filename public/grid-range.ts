/**
 * Rectangular cell selection for the data and result grids, as in TablePlus:
 * click a cell, Shift+click or drag to span a block. Positions are visible
 * row and column indexes, so hidden columns and filtered rows never count.
 */

export interface CellPos {
  row: number;
  col: number;
}

export interface CellRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface CellWrite extends CellPos {
  value: string;
}

export function rectOf(anchor: CellPos, focus: CellPos): CellRect {
  return {
    top: Math.min(anchor.row, focus.row),
    bottom: Math.max(anchor.row, focus.row),
    left: Math.min(anchor.col, focus.col),
    right: Math.max(anchor.col, focus.col)
  };
}

export function rectCellCount(rect: CellRect): number {
  return (rect.bottom - rect.top + 1) * (rect.right - rect.left + 1);
}

/** Moves a cell by (dx, dy), clamped to a rows × cols grid. */
export function moveCell(pos: CellPos, dx: number, dy: number, rows: number, cols: number): CellPos {
  const clamp = (value: number, size: number) => Math.min(Math.max(value, 0), Math.max(size - 1, 0));
  return { row: clamp(pos.row + dy, rows), col: clamp(pos.col + dx, cols) };
}

/**
 * Clipboard text → cell writes. One value fills every selected cell; a block
 * (tab-separated columns, one line per row) is pasted from the selection's
 * top-left cell and clipped to the grid.
 */
export function pastePlan(text: string, rect: CellRect, rows: number, cols: number): CellWrite[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
  const writes: CellWrite[] = [];
  if (lines.length === 1 && lines[0].length === 1) {
    for (let row = rect.top; row <= Math.min(rect.bottom, rows - 1); row++) {
      for (let col = rect.left; col <= Math.min(rect.right, cols - 1); col++) writes.push({ row, col, value: lines[0][0] });
    }
    return writes;
  }
  lines.forEach((cells, i) => cells.forEach((value, j) => {
    const row = rect.top + i;
    const col = rect.left + j;
    if (row < rows && col < cols) writes.push({ row, col, value });
  }));
  return writes;
}
