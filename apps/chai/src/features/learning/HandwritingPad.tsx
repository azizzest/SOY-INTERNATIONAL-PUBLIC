import { useMemo, useRef, useState, type PointerEvent } from "react";
import { normalizeWritingCellCount } from "./writing-cells";

export type WritingPoint = readonly [number, number];
export type WritingCell = readonly (readonly WritingPoint[])[];
export type WritingCells = readonly WritingCell[];

function clampPoint(value: number): number {
  return Math.max(0, Math.min(1000, Math.round(value)));
}

function projectPoint(event: PointerEvent<SVGSVGElement>): WritingPoint {
  const bounds = event.currentTarget.getBoundingClientRect();
  const width = bounds.width || 300;
  const height = bounds.height || 300;
  return [clampPoint((event.clientX - bounds.left) / width * 1000), clampPoint((event.clientY - bounds.top) / height * 1000)];
}

/** Captures normalized strokes only; the Worker remains the handwriting grader. */
export function HandwritingPad({
  cellCount,
  accessibleName,
  clearLabel,
  guide,
  keyboardHint,
  onChange,
  medianGuides,
}: {
  cellCount: number;
  accessibleName: string;
  clearLabel: string;
  guide?: string;
  keyboardHint?: string;
  onChange?: (cells: WritingCells) => void;
  medianGuides?: number[][][][];
}) {
  const boundedCellCount = normalizeWritingCellCount(cellCount);
  const [cells, setCells] = useState<WritingCells>(() => Array.from({ length: boundedCellCount }, () => []));
  const pointerCell = useRef<number | null>(null);
  const keyboard = useRef<Record<number, { x: number; y: number; drawing: boolean }>>({});
  const cellsRef = useRef<WritingCells>(cells);
  cellsRef.current = cells;

  function updateCell(index: number, change: (cell: WritingCell) => WritingCell) {
    const next = cellsRef.current.map((cell, cellIndex) => cellIndex === index ? change(cell) : cell);
    cellsRef.current = next;
    setCells(next);
    onChange?.(next);
  }

  function beginStroke(index: number, event: PointerEvent<SVGSVGElement>) {
    event.preventDefault();
    pointerCell.current = index;
    const point = projectPoint(event);
    updateCell(index, (cell) => [...cell, [point]]);
  }

  function continueStroke(index: number, event: PointerEvent<SVGSVGElement>) {
    if (pointerCell.current !== index) return;
    event.preventDefault();
    const point = projectPoint(event);
    updateCell(index, (cell) => {
      if (!cell.length) return [[point]];
      const next = cell.slice();
      const lastStroke = next[next.length - 1] ?? [];
      next[next.length - 1] = [...lastStroke, point];
      return next;
    });
  }

  function endStroke(index: number) {
    if (pointerCell.current === index) pointerCell.current = null;
  }

  const renderedCells = useMemo(() => cells.map((strokes, index) => (
    <svg
      key={index}
      className="learning-writing-cell"
      viewBox="0 0 1000 1000"
      role="application"
      tabIndex={0}
      onKeyDown={(event) => {
        const directions: Record<string, [number, number]> = { ArrowLeft: [-50, 0], ArrowRight: [50, 0], ArrowUp: [0, -50], ArrowDown: [0, 50] };
        const cursor = keyboard.current[index] ??= { x: 500, y: 500, drawing: false };
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          if (!cursor.drawing) updateCell(index, (cell) => [...cell, [[cursor.x, cursor.y]]]);
          cursor.drawing = !cursor.drawing;
        } else if (directions[event.key]) {
          event.preventDefault();
          const [dx, dy] = directions[event.key] ?? [0, 0];
          cursor.x = clampPoint(cursor.x + dx); cursor.y = clampPoint(cursor.y + dy);
          if (cursor.drawing) updateCell(index, (cell) => {
            if (!cell.length) return cell;
            const next = cell.slice();
            next[next.length - 1] = [...(next[next.length - 1] ?? []), [cursor.x, cursor.y]];
            return next;
          });
        }
      }}
      aria-label={`${accessibleName} ${index + 1}`}
      onPointerDown={(event) => beginStroke(index, event)}
      onPointerMove={(event) => continueStroke(index, event)}
      onPointerUp={() => endStroke(index)}
      onPointerCancel={() => endStroke(index)}
    >
      <rect x="0" y="0" width="1000" height="1000" className="learning-writing-cell-bg" />
      <path d="M 500 0 V 1000 M 0 500 H 1000 M 0 0 L 1000 1000 M 1000 0 L 0 1000" className="learning-writing-guides" />
      {index === 0 && guide ? <text x="500" y="660" textAnchor="middle" className="learning-writing-watermark">{guide}</text> : null}
      {medianGuides?.[index]?.map((stroke, strokeIndex) => <polyline key={`guide-${strokeIndex}`}
        points={stroke.map(([x, y]) => `${Number(x) / 1024 * 1000},${(900 - Number(y)) / 1024 * 1000}`).join(" ")}
        className="learning-writing-median-hint" fill="none" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" />)}
      {strokes.map((stroke, strokeIndex) => (
        <polyline
          key={strokeIndex}
          points={stroke.map(([x, y]) => `${x},${y}`).join(" ")}
          className="learning-writing-stroke"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )), [cells, accessibleName, guide, medianGuides]);

  return (
    <div className="learning-writing-pad">
      {keyboardHint ? <p>{keyboardHint}</p> : null}
      <div className="learning-writing-cells">{renderedCells}</div>
      <button type="button" className="learning-writing-clear" onClick={() => {
        const cleared = Array.from({ length: boundedCellCount }, () => [] as WritingCell);
        cellsRef.current = cleared;
        setCells(cleared);
        onChange?.(cleared);
      }}>{clearLabel}</button>
    </div>
  );
}
