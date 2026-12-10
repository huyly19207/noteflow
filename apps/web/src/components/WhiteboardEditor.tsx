'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  NoteBlock,
  NoteDTO,
  WhiteboardPaperPattern,
  WhiteboardPoint,
  WhiteboardSceneData,
  WhiteboardStroke,
  WhiteboardToolType,
} from '@note/shared-types';
import {
  ArrowUpRight,
  Circle,
  Download,
  Eraser,
  Grid,
  Hand,
  Highlighter,
  Minus,
  PaintBucket,
  Pen,
  Pencil,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

const BOARD_WIDTH = 2200;
const BOARD_HEIGHT = 1500;

const COLOR_PALETTE: { id: string; label: string; darkHex: string; lightHex: string }[] = [
  { id: 'adaptive', label: 'Tự động (Đen/Trắng theo giao diện)', darkHex: '#F4F4F5', lightHex: '#18181B' },
  { id: '#EF4444', label: 'Đỏ', darkHex: '#EF4444', lightHex: '#EF4444' },
  { id: '#F97316', label: 'Cam', darkHex: '#F97316', lightHex: '#F97316' },
  { id: '#EAB308', label: 'Vàng', darkHex: '#EAB308', lightHex: '#CA8A04' },
  { id: '#22C55E', label: 'Xanh lá', darkHex: '#22C55E', lightHex: '#16A34A' },
  { id: '#06B6D4', label: 'Xanh ngọc', darkHex: '#06B6D4', lightHex: '#0891B2' },
  { id: '#3B82F6', label: 'Xanh dương', darkHex: '#3B82F6', lightHex: '#2563EB' },
  { id: '#818CF8', label: 'Chàm Indigo', darkHex: '#818CF8', lightHex: '#6366F1' },
  { id: '#A855F7', label: 'Tím', darkHex: '#A855F7', lightHex: '#9333EA' },
  { id: '#EC4899', label: 'Hồng', darkHex: '#EC4899', lightHex: '#DB2777' },
];

const SIZE_PRESETS = [
  { label: 'S', value: 2.5 },
  { label: 'M', value: 5 },
  { label: 'L', value: 10 },
  { label: 'XL', value: 18 },
];

const PAPER_OPTIONS: { id: WhiteboardPaperPattern; label: string }[] = [
  { id: 'blank', label: 'Trơn' },
  { id: 'dots', label: 'Chấm bi' },
  { id: 'grid', label: 'Ô ly' },
  { id: 'ruled', label: 'Kẻ ngang' },
];

type ActiveUiTool = WhiteboardToolType | 'pan' | 'pixel-eraser';

export function parseWhiteboardScene(blocks: NoteBlock[]): WhiteboardSceneData {
  const wbBlock = blocks.find((b) => b.type === 'whiteboard');
  if (wbBlock?.content) {
    try {
      const parsed = JSON.parse(wbBlock.content) as Partial<WhiteboardSceneData>;
      if (parsed && Array.isArray(parsed.strokes)) {
        return {
          version: 1,
          paper:
            parsed.paper === 'dots' ||
            parsed.paper === 'grid' ||
            parsed.paper === 'ruled' ||
            parsed.paper === 'blank'
              ? parsed.paper
              : 'dots',
          strokes: parsed.strokes,
        };
      }
    } catch {
      // Fallback to empty scene
    }
  }
  return { version: 1, paper: 'dots', strokes: [] };
}

export function isWhiteboardNote(note: Pick<NoteDTO, 'blocks'> | null | undefined): boolean {
  if (!note || !Array.isArray(note.blocks)) return false;
  return note.blocks.some((b) => b.type === 'whiteboard');
}

function resolveColor(color: string, darkMode: boolean): string {
  if (color === 'adaptive') {
    return darkMode ? '#F4F4F5' : '#18181B';
  }
  if (color === 'board-bg') {
    return darkMode ? '#0F1014' : '#FFFFFF';
  }
  return color;
}

function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
    alpha,
  ];
}

function drawPaperPattern(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  paper: WhiteboardPaperPattern,
  darkMode: boolean
) {
  ctx.save();
  ctx.fillStyle = darkMode ? '#0F1014' : '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (paper === 'blank') {
    ctx.restore();
    return;
  }

  const lineColor = darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.09)';
  const dotColor = darkMode ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.18)';
  const step = 32;

  if (paper === 'dots') {
    ctx.fillStyle = dotColor;
    for (let y = step; y < height; y += step) {
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (paper === 'grid') {
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = step; y < height; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
  } else if (paper === 'ruled') {
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = 40; y < height; y += 36) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
    // Subtle left margin rule like Scrble Ink notebook paper
    ctx.strokeStyle = darkMode ? 'rgba(239, 68, 68, 0.22)' : 'rgba(239, 68, 68, 0.25)';
    ctx.beginPath();
    ctx.moveTo(96.5, 0);
    ctx.lineTo(96.5, height);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Fast scanline flood-fill for enclosed drawn regions (supports Paint Bucket / Tô màu).
 */
function runScanlineFloodFill(
  ctx: CanvasRenderingContext2D,
  seedX: number,
  seedY: number,
  fillHex: string,
  tolerance = 42
) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const sx = Math.round(seedX);
  const sy = Math.round(seedY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return;

  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const startIdx = (sy * width + sx) * 4;
  const sr = data[startIdx];
  const sg = data[startIdx + 1];
  const sb = data[startIdx + 2];
  const sa = data[startIdx + 3];

  const [fr, fg, fb, fa] = hexToRgba(fillHex, 255);
  if (
    Math.abs(sr - fr) <= 6 &&
    Math.abs(sg - fg) <= 6 &&
    Math.abs(sb - fb) <= 6 &&
    Math.abs(sa - fa) <= 6
  ) {
    return;
  }

  const visited = new Uint8Array(width * height);
  const matchesTarget = (pixelOffset: number) => {
    const i = pixelOffset * 4;
    return (
      Math.abs(data[i] - sr) <= tolerance &&
      Math.abs(data[i + 1] - sg) <= tolerance &&
      Math.abs(data[i + 2] - sb) <= tolerance &&
      Math.abs(data[i + 3] - sa) <= tolerance
    );
  };

  const stack: number[] = [sx, sy];
  let filledPixels = 0;
  const maxPixels = width * height;

  while (stack.length > 0 && filledPixels < maxPixels) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    let rowOffset = y * width;

    while (x >= 0 && !visited[rowOffset + x] && matchesTarget(rowOffset + x)) {
      x--;
    }
    x++;

    let spanAbove = false;
    let spanBelow = false;

    while (x < width && !visited[rowOffset + x] && matchesTarget(rowOffset + x)) {
      const idx = (rowOffset + x) * 4;
      visited[rowOffset + x] = 1;
      data[idx] = fr;
      data[idx + 1] = fg;
      data[idx + 2] = fb;
      data[idx + 3] = fa;
      filledPixels++;

      if (y > 0) {
        const upOffset = (y - 1) * width + x;
        const upMatch = !visited[upOffset] && matchesTarget(upOffset);
        if (!spanAbove && upMatch) {
          stack.push(x, y - 1);
          spanAbove = true;
        } else if (spanAbove && !upMatch) {
          spanAbove = false;
        }
      }

      if (y < height - 1) {
        const downOffset = (y + 1) * width + x;
        const downMatch = !visited[downOffset] && matchesTarget(downOffset);
        if (!spanBelow && downMatch) {
          stack.push(x, y + 1);
          spanBelow = true;
        } else if (spanBelow && !downMatch) {
          spanBelow = false;
        }
      }
      x++;
    }
  }

  ctx.putImageData(img, 0, 0);
}

function drawStrokeOnCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  darkMode: boolean
) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  const color = resolveColor(stroke.color, darkMode);

  if (stroke.tool === 'fill') {
    runScanlineFloodFill(ctx, pts[0].x, pts[0].y, color);
    return;
  }

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = stroke.opacity ?? 0.34;
    ctx.lineWidth = Math.max(12, stroke.size * 3.2);
  } else if (stroke.tool === 'pencil') {
    ctx.globalAlpha = stroke.opacity ?? 0.78;
    ctx.lineWidth = Math.max(1, stroke.size * 0.85);
  } else {
    ctx.globalAlpha = stroke.opacity ?? 1;
    ctx.lineWidth = stroke.size;
  }

  if (stroke.tool === 'line' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'arrow' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const headLen = Math.max(12, stroke.size * 3.2);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(
      b.x - headLen * Math.cos(angle - Math.PI / 6),
      b.y - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(
      b.x - headLen * Math.cos(angle + Math.PI / 6),
      b.y - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'rect' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    if (stroke.filled) {
      ctx.save();
      ctx.globalAlpha = (stroke.opacity ?? 1) * 0.28;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'ellipse' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const rx = Math.abs(b.x - a.x) / 2;
    const ry = Math.abs(b.y - a.y) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
    if (stroke.filled) {
      ctx.save();
      ctx.globalAlpha = (stroke.opacity ?? 1) * 0.28;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Freehand ink: Pen / Pencil / Highlighter / Precision Eraser
  if (pts.length === 1) {
    const r = Math.max(1, ctx.lineWidth / 2);
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Variable pressure ink rendering for Pen when stylus pressure varies
  const hasPressureVariation =
    stroke.tool === 'pen' &&
    stroke.color !== 'board-bg' &&
    pts.some((p) => typeof p.p === 'number' && Math.abs(p.p - 0.5) > 0.08);

  if (hasPressureVariation) {
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const pressure = Math.max(0.15, Math.min(1, p1.p ?? 0.5));
      ctx.lineWidth = Math.max(1, stroke.size * (0.45 + pressure * 0.95));
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Ultra-smooth quadratic Bezier midpoint curve
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  const nx = x1 + t * dx;
  const ny = y1 + t * dy;
  return (px - nx) ** 2 + (py - ny) ** 2;
}

function hitTestStroke(stroke: WhiteboardStroke, x: number, y: number, radius: number): boolean {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;
  const hitR = radius + (stroke.tool === 'highlighter' ? stroke.size * 1.6 : stroke.size * 0.7);
  const hitRSq = hitR * hitR;

  if (stroke.tool === 'fill') {
    return (x - pts[0].x) ** 2 + (y - pts[0].y) ** 2 <= Math.max(22, radius * 2) ** 2;
  }

  if ((stroke.tool === 'rect' || stroke.tool === 'ellipse') && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const minX = Math.min(a.x, b.x) - hitR;
    const maxX = Math.max(a.x, b.x) + hitR;
    const minY = Math.min(a.y, b.y) - hitR;
    const maxY = Math.max(a.y, b.y) + hitR;
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
    if (stroke.filled) return true;
    // Check perimeter proximity
    const left = Math.min(a.x, b.x);
    const right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    return (
      Math.abs(x - left) <= hitR ||
      Math.abs(x - right) <= hitR ||
      Math.abs(y - top) <= hitR ||
      Math.abs(y - bottom) <= hitR
    );
  }

  if (pts.length === 1) {
    return (x - pts[0].x) ** 2 + (y - pts[0].y) ** 2 <= hitRSq;
  }

  for (let i = 1; i < pts.length; i++) {
    if (pointToSegmentDistSq(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= hitRSq) {
      return true;
    }
  }
  return false;
}

export interface WhiteboardEditorProps {
  note: NoteDTO;
  darkMode: boolean;
  readOnly?: boolean;
  onChangeTitle?: (title: string) => void;
  onSaveBlocks?: (blocks: NoteBlock[]) => void;
  onAddTag?: (tag: string) => void;
  onRemoveTag?: (tag: string) => void;
}

export function WhiteboardEditor({
  note,
  darkMode,
  readOnly = false,
  onChangeTitle,
  onSaveBlocks,
  onAddTag,
  onRemoveTag,
}: WhiteboardEditorProps) {
  const initialScene = useMemo(() => parseWhiteboardScene(note.blocks), [note.blocks]);

  const [strokes, setStrokes] = useState<WhiteboardStroke[]>(initialScene.strokes);
  const [paper, setPaper] = useState<WhiteboardPaperPattern>(initialScene.paper);
  const [undoStack, setUndoStack] = useState<WhiteboardStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<WhiteboardStroke[][]>([]);

  const [tool, setTool] = useState<ActiveUiTool>('pen');
  const [color, setColor] = useState<string>('adaptive');
  const [size, setSize] = useState<number>(5);
  const [shapeFilled, setShapeFilled] = useState<boolean>(false);
  const [stylusOnly, setStylusOnly] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [newTag, setNewTag] = useState('');
  const [mobileSheet, setMobileSheet] = useState<'none' | 'color' | 'shapes' | 'settings'>('none');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeStrokeRef = useRef<WhiteboardStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const erasedInDragRef = useRef<boolean>(false);
  const strokesRef = useRef<WhiteboardStroke[]>(strokes);
  strokesRef.current = strokes;

  // Multi-touch pinch-zoom & 2-finger pan tracking (iPad / Tablet / Phone)
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);

  // Sync local state when switching to another note
  const noteIdRef = useRef<string>(note.id);
  useEffect(() => {
    if (noteIdRef.current !== note.id) {
      noteIdRef.current = note.id;
      const next = parseWhiteboardScene(note.blocks);
      setStrokes(next.strokes);
      setPaper(next.paper);
      setUndoStack([]);
      setRedoStack([]);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [note.id, note.blocks]);

  const persistScene = useCallback(
    (nextStrokes: WhiteboardStroke[], nextPaper: WhiteboardPaperPattern) => {
      if (readOnly || !onSaveBlocks) return;
      const existingBlock = note.blocks.find((b) => b.type === 'whiteboard');
      const blockId = existingBlock?.id || `wb_${note.id.slice(0, 8)}`;
      const payload: WhiteboardSceneData = {
        version: 1,
        paper: nextPaper,
        strokes: nextStrokes,
      };
      onSaveBlocks([
        {
          id: blockId,
          type: 'whiteboard',
          content: JSON.stringify(payload),
        },
      ]);
    },
    [note.blocks, note.id, onSaveBlocks, readOnly]
  );

  const commitStrokes = useCallback(
    (nextStrokes: WhiteboardStroke[], nextPaper: WhiteboardPaperPattern = paper) => {
      setUndoStack((prev) => [...prev.slice(-49), strokesRef.current]);
      setRedoStack([]);
      setStrokes(nextStrokes);
      persistScene(nextStrokes, nextPaper);
    },
    [paper, persistScene]
  );

  // Rebuild offscreen base canvas whenever committed strokes, darkMode, or paper changes
  const redrawBaseAndMain = useCallback(() => {
    const main = canvasRef.current;
    if (!main) return;
    if (!baseCanvasRef.current) {
      const off = document.createElement('canvas');
      off.width = BOARD_WIDTH;
      off.height = BOARD_HEIGHT;
      baseCanvasRef.current = off;
    }
    const base = baseCanvasRef.current;
    const bctx = base.getContext('2d', { willReadFrequently: true });
    const mctx = main.getContext('2d');
    if (!bctx || !mctx) return;

    drawPaperPattern(bctx, BOARD_WIDTH, BOARD_HEIGHT, paper, darkMode);
    for (const s of strokes) {
      drawStrokeOnCanvas(bctx, s, darkMode);
    }

    mctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    mctx.drawImage(base, 0, 0);
    if (activeStrokeRef.current) {
      drawStrokeOnCanvas(mctx, activeStrokeRef.current, darkMode);
    }
  }, [darkMode, paper, strokes]);

  useEffect(() => {
    redrawBaseAndMain();
  }, [redrawBaseAndMain]);

  // Fast live preview during pointer move (blits cached baseCanvas + active stroke only)
  const renderLiveStroke = useCallback(() => {
    const main = canvasRef.current;
    const base = baseCanvasRef.current;
    if (!main || !base) return;
    const mctx = main.getContext('2d');
    if (!mctx) return;
    mctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    mctx.drawImage(base, 0, 0);
    if (activeStrokeRef.current) {
      drawStrokeOnCanvas(mctx, activeStrokeRef.current, darkMode);
    }
  }, [darkMode]);

  const handleUndo = useCallback(() => {
    if (readOnly) return;
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r, strokesRef.current]);
      setStrokes(previous);
      persistScene(previous, paper);
      return prev.slice(0, -1);
    });
  }, [paper, persistScene, readOnly]);

  const handleRedo = useCallback(() => {
    if (readOnly) return;
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, strokesRef.current]);
      setStrokes(next);
      persistScene(next, paper);
      return prev.slice(0, -1);
    });
  }, [paper, persistScene, readOnly]);

  // Keyboard shortcuts (Ctrl+Z / Ctrl+Y)
  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (document.activeElement?.tagName === 'INPUT') return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (document.activeElement?.tagName === 'INPUT') return;
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo, readOnly]);

  const clientToBoardPoint = (clientX: number, clientY: number, pressure?: number): WhiteboardPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, p: pressure };
    const rect = canvas.getBoundingClientRect();
    const scaleX = BOARD_WIDTH / Math.max(1, rect.width);
    const scaleY = BOARD_HEIGHT / Math.max(1, rect.height);
    return {
      x: Math.round((clientX - rect.left) * scaleX * 10) / 10,
      y: Math.round((clientY - rect.top) * scaleY * 10) / 10,
      p: typeof pressure === 'number' && pressure > 0 ? Math.round(pressure * 100) / 100 : undefined,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;

    // Track touch pointers for 2-finger pinch-zoom & pan on iPad/Phone
    if (e.pointerType === 'touch') {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2) {
        // Cancel any in-progress single-finger stroke when 2nd finger lands
        activeStrokeRef.current = null;
        activePointerIdRef.current = null;
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStateRef.current = {
          dist: Math.max(1, dist),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
          zoom,
          panX: pan.x,
          panY: pan.y,
        };
        renderLiveStroke();
        return;
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    // Middle-click, Pan tool, or Palm-Rejection mode with finger => Pan board
    const shouldPan =
      tool === 'pan' ||
      e.button === 1 ||
      (stylusOnly && e.pointerType === 'touch');

    if (shouldPan) {
      activePointerIdRef.current = e.pointerId;
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }

    const pt = clientToBoardPoint(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure : undefined);

    // Paint Bucket / Flood Fill
    if (tool === 'fill') {
      const fillStroke: WhiteboardStroke = {
        id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        tool: 'fill',
        color,
        size: 1,
        points: [pt],
      };
      commitStrokes([...strokesRef.current, fillStroke]);
      return;
    }

    // Stroke Eraser (tap or drag across whole strokes to delete them like Scrble Ink)
    if (tool === 'eraser') {
      activePointerIdRef.current = e.pointerId;
      erasedInDragRef.current = false;
      const radius = Math.max(12, size * 2.2);
      const remaining = strokesRef.current.filter((s) => !hitTestStroke(s, pt.x, pt.y, radius));
      if (remaining.length !== strokesRef.current.length) {
        erasedInDragRef.current = true;
        commitStrokes(remaining);
      }
      return;
    }

    activePointerIdRef.current = e.pointerId;
    const isPixelEraser = tool === 'pixel-eraser';
    const newStroke: WhiteboardStroke = {
      id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tool: isPixelEraser ? 'pen' : tool,
      color: isPixelEraser ? 'board-bg' : color,
      size: isPixelEraser ? Math.max(12, size * 2.6) : size,
      opacity: tool === 'highlighter' ? 0.34 : tool === 'pencil' ? 0.78 : 1,
      filled: (tool === 'rect' || tool === 'ellipse') && shapeFilled,
      points: [pt],
    };
    activeStrokeRef.current = newStroke;
    renderLiveStroke();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;

    // 2-finger pinch-zoom & pan on touchscreens
    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2 && pinchStateRef.current) {
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const nextZoom = Math.max(
          0.4,
          Math.min(2.5, pinchStateRef.current.zoom * (dist / pinchStateRef.current.dist))
        );
        setZoom(Math.round(nextZoom * 100) / 100);
        setPan({
          x: pinchStateRef.current.panX + (midX - pinchStateRef.current.midX),
          y: pinchStateRef.current.panY + (midY - pinchStateRef.current.midY),
        });
        return;
      }
    }

    if (activePointerIdRef.current !== e.pointerId) return;

    if (panStartRef.current) {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
      });
      return;
    }

    const pt = clientToBoardPoint(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure : undefined);

    if (tool === 'eraser') {
      const radius = Math.max(12, size * 2.2);
      const remaining = strokesRef.current.filter((s) => !hitTestStroke(s, pt.x, pt.y, radius));
      if (remaining.length !== strokesRef.current.length) {
        if (!erasedInDragRef.current) {
          erasedInDragRef.current = true;
          commitStrokes(remaining);
        } else {
          setStrokes(remaining);
          persistScene(remaining, paper);
        }
      }
      return;
    }

    const current = activeStrokeRef.current;
    if (!current) return;

    // Shape tools keep only start & end point
    if (
      current.tool === 'line' ||
      current.tool === 'arrow' ||
      current.tool === 'rect' ||
      current.tool === 'ellipse'
    ) {
      current.points = [current.points[0], pt];
      renderLiveStroke();
      return;
    }

    // Decimate points closer than 1.5px for ultra-smooth compact JSON storage
    const prev = current.points[current.points.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.5) {
      return;
    }
    current.points.push(pt);
    renderLiveStroke();
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      touchPointersRef.current.delete(e.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchStateRef.current = null;
      }
    }

    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;

    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }

    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (finished && finished.points.length > 0) {
      commitStrokes([...strokesRef.current, finished]);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((z) => Math.max(0.4, Math.min(2.5, Math.round((z + delta) * 100) / 100)));
    }
  };

  const handleExportPng = () => {
    const base = baseCanvasRef.current;
    if (!base) return;
    const url = base.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(note.title || 'whiteboard').replace(/\s+/g, '_')}.png`;
    a.click();
  };

  const handlePaperChange = (nextPaper: WhiteboardPaperPattern) => {
    setPaper(nextPaper);
    persistScene(strokesRef.current, nextPaper);
  };

  const handleClearBoard = () => {
    if (strokes.length === 0) return;
    setConfirmClearOpen(true);
  };

  const confirmClearBoard = () => {
    setConfirmClearOpen(false);
    commitStrokes([]);
  };

  useEffect(() => {
    if (!confirmClearOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmClearOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [confirmClearOpen]);

  const toolButtons: { id: ActiveUiTool; label: string; icon: React.ReactNode }[] = [
    { id: 'pen', label: 'Bút mực', icon: <Pen className="w-4 h-4" /> },
    { id: 'pencil', label: 'Bút chì', icon: <Pencil className="w-4 h-4" /> },
    { id: 'highlighter', label: 'Dạ quang', icon: <Highlighter className="w-4 h-4" /> },
    { id: 'fill', label: 'Tô màu', icon: <PaintBucket className="w-4 h-4" /> },
    { id: 'line', label: 'Đường thẳng', icon: <Minus className="w-4 h-4" /> },
    { id: 'arrow', label: 'Mũi tên', icon: <ArrowUpRight className="w-4 h-4" /> },
    { id: 'rect', label: 'Hình chữ nhật', icon: <Square className="w-4 h-4" /> },
    { id: 'ellipse', label: 'Hình tròn', icon: <Circle className="w-4 h-4" /> },
    { id: 'eraser', label: 'Tẩy nét', icon: <Eraser className="w-4 h-4" /> },
    { id: 'pixel-eraser', label: 'Tẩy chi tiết', icon: <Eraser className="w-4 h-4 opacity-70" /> },
    { id: 'pan', label: 'Di chuyển bảng', icon: <Hand className="w-4 h-4" /> },
  ];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[var(--bg-primary)] select-none">
      {/* Note Header: Compact Title on Phone; Full Title + Tags on iPad/Laptop */}
      {!readOnly && (
        <div className="shrink-0 px-3 md:px-4 py-1.5 md:py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[160px]">
            <span className="hidden md:inline-block px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-semibold shrink-0">
              Bảng viết vẽ
            </span>
            <input
              type="text"
              value={note.title}
              onChange={(e) => onChangeTitle?.(e.target.value)}
              placeholder="Tiêu đề bảng trắng..."
              className="flex-1 min-w-0 bg-transparent text-sm md:text-base font-bold outline-none text-[var(--text-primary)]"
            />
          </div>

          <div className="hidden md:flex items-center flex-wrap gap-1.5">
            {note.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              >
                #{tag}
                {onRemoveTag && (
                  <button
                    type="button"
                    onClick={() => onRemoveTag(tag)}
                    className="hover:text-red-500 ml-0.5"
                    title="Gỡ thẻ"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {onAddTag && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newTag.trim().replace(/^#/, '').toLowerCase();
                  if (clean) {
                    onAddTag(clean);
                    setNewTag('');
                  }
                }}
              >
                <input
                  type="text"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  placeholder="+ #thẻ"
                  className="w-20 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-elevated)] outline-none text-[var(--text-primary)]"
                />
              </form>
            )}
          </div>
        </div>
      )}

      {/* Compact Phone Top Strip (< 768px): keeps ~85% screen open for drawing */}
      {!readOnly && (
        <div className="relative flex md:hidden shrink-0 px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Hoàn tác"
              className="p-1.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] disabled:opacity-35"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Làm lại"
              className="p-1.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] disabled:opacity-35"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMobileSheet((s) => (s === 'color' ? 'none' : 'color'))}
              title="Màu & Độ dày nét"
              className="px-2 py-1 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] flex items-center gap-1.5 text-xs"
            >
              <span
                className="w-4 h-4 rounded-full border border-[var(--border-subtle)]"
                style={{ backgroundColor: resolveColor(color, darkMode) }}
              />
              <span className="font-mono text-[11px] text-[var(--text-muted)]">{size}px</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileSheet((s) => (s === 'settings' ? 'none' : 'settings'))}
              title="Cài đặt bảng (Giấy, Bút, Zoom, PNG, Xóa)"
              className={`p-1.5 rounded-lg border transition ${
                mobileSheet === 'settings'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>

          {/* Phone Color & Size Popover */}
          {mobileSheet === 'color' && (
            <div className="absolute left-2.5 right-2.5 top-11 z-40 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl p-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {COLOR_PALETTE.map((c) => {
                  const swatch = darkMode ? c.darkHex : c.lightHex;
                  const active = color === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setColor(c.id);
                        if (tool === 'eraser' || tool === 'pixel-eraser' || tool === 'pan') {
                          setTool('pen');
                        }
                        setMobileSheet('none');
                      }}
                      className={`w-7 h-7 rounded-full border ${
                        active ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-primary)]' : 'border-[var(--border-subtle)]'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  );
                })}
                <label
                  className="w-7 h-7 rounded-full cursor-pointer border border-[var(--border-subtle)]"
                  style={{
                    background:
                      'conic-gradient(#ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7, #ef4444)',
                  }}
                >
                  <input
                    type="color"
                    value={color === 'adaptive' ? (darkMode ? '#ffffff' : '#18181b') : color}
                    onChange={(e) => {
                      setColor(e.target.value);
                      if (tool === 'eraser' || tool === 'pixel-eraser' || tool === 'pan') {
                        setTool('pen');
                      }
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                {SIZE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setSize(p.value)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                      Math.abs(size - p.value) < 0.6
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <input
                  type="range"
                  min={1}
                  max={28}
                  step={0.5}
                  value={size}
                  onChange={(e) => setSize(Number(e.target.value))}
                  className="flex-1 accent-indigo-500"
                />
              </div>
            </div>
          )}

          {/* Phone Settings Popover (Paper, Stylus Mode, Zoom, Export PNG, Clear) */}
          {mobileSheet === 'settings' && (
            <div className="absolute right-2.5 top-11 z-40 w-64 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl p-3 space-y-3 text-xs">
              <div>
                <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">Kiểu nền giấy</div>
                <div className="grid grid-cols-2 gap-1">
                  {PAPER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handlePaperChange(opt.id)}
                      className={`px-2 py-1.5 rounded-lg text-xs ${
                        paper === opt.id
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setStylusOnly((v) => !v)}
                className={`w-full px-2.5 py-2 rounded-lg border text-left font-medium ${
                  stylusOnly
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                }`}
              >
                {stylusOnly ? 'Chế độ: Chỉ bút cảm ứng' : 'Chế độ: Tay & Bút cảm ứng'}
              </button>

              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.15) * 100) / 100))}
                  className="p-1.5 rounded-lg bg-[var(--bg-elevated)]"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="px-2 py-1 rounded-lg bg-[var(--bg-elevated)] font-mono"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
                  className="p-1.5 rounded-lg bg-[var(--bg-elevated)]"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => {
                    handleExportPng();
                    setMobileSheet('none');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white font-medium flex items-center justify-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Xuất PNG
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheet('none');
                    handleClearBoard();
                  }}
                  disabled={strokes.length === 0}
                  className="px-2.5 py-1.5 rounded-lg bg-red-500/15 text-red-500 font-medium flex items-center justify-center gap-1 disabled:opacity-35"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Xóa bảng
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Full Scrble Ink Toolbar (iPad & Laptop >= 768px) */}
      {!readOnly && (
        <div className="hidden md:flex shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-wrap items-center gap-2">
          {/* Drawing Tools */}
          <div className="flex items-center gap-1 bg-[var(--bg-primary)] p-1 rounded-xl border border-[var(--border-subtle)] overflow-x-auto max-w-full">
            {toolButtons.map((t) => {
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTool(t.id)}
                  title={t.label}
                  className={`min-h-[32px] px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 shrink-0 transition ${
                    active
                      ? 'bg-[var(--accent)] text-white shadow-sm'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.icon}
                  <span className="hidden xl:inline">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Shape Fill Toggle */}
          {(tool === 'rect' || tool === 'ellipse') && (
            <button
              type="button"
              onClick={() => setShapeFilled((v) => !v)}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                shapeFilled
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
              }`}
            >
              {shapeFilled ? 'Tô đặc: Bật' : 'Tô đặc: Tắt'}
            </button>
          )}

          {/* Colors */}
          <div className="flex items-center gap-1.5 bg-[var(--bg-primary)] px-2 py-1 rounded-xl border border-[var(--border-subtle)]">
            {COLOR_PALETTE.map((c) => {
              const swatch = darkMode ? c.darkHex : c.lightHex;
              const active = color === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setColor(c.id);
                    if (tool === 'eraser' || tool === 'pixel-eraser' || tool === 'pan') {
                      setTool('pen');
                    }
                  }}
                  title={c.label}
                  className={`w-6 h-6 rounded-full border transition-transform ${
                    active
                      ? 'scale-110 ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-primary)]'
                      : 'border-[var(--border-subtle)] hover:scale-105'
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              );
            })}
            <label
              title="Chọn màu tùy chỉnh"
              className="w-6 h-6 rounded-full cursor-pointer border border-[var(--border-subtle)] shrink-0"
              style={{
                background:
                  'conic-gradient(#ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7, #ef4444)',
              }}
            >
              <input
                type="color"
                value={color === 'adaptive' ? (darkMode ? '#ffffff' : '#18181b') : color}
                onChange={(e) => {
                  setColor(e.target.value);
                  if (tool === 'eraser' || tool === 'pixel-eraser' || tool === 'pan') {
                    setTool('pen');
                  }
                }}
                className="sr-only"
              />
            </label>
          </div>

          {/* Stroke Thickness */}
          <div className="flex items-center gap-1 bg-[var(--bg-primary)] px-2 py-1 rounded-xl border border-[var(--border-subtle)]">
            {SIZE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setSize(p.value)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition ${
                  Math.abs(size - p.value) < 0.6
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                {p.label}
              </button>
            ))}
            <input
              type="range"
              min={1}
              max={28}
              step={0.5}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="w-16 accent-indigo-500 cursor-pointer"
              title={`Độ dày nét: ${size}px`}
            />
          </div>

          {/* Paper Pattern */}
          <div className="flex items-center gap-1 bg-[var(--bg-primary)] px-2 py-1 rounded-xl border border-[var(--border-subtle)]">
            <Grid className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            {PAPER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handlePaperChange(opt.id)}
                className={`px-2 py-0.5 rounded-md text-[11px] transition ${
                  paper === opt.id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Touch / Stylus Palm Rejection Toggle */}
          <button
            type="button"
            onClick={() => setStylusOnly((v) => !v)}
            title="Chuyển giữa viết bằng Tay + Bút cảm ứng hoặc Chỉ bút cảm ứng (chống tì tay trên iPad/Tablet)"
            className={`min-h-[32px] px-2.5 py-1 rounded-xl text-xs font-medium border transition ${
              stylusOnly
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {stylusOnly ? 'Chỉ bút cảm ứng' : 'Tay & Bút'}
          </button>

          {/* Undo / Redo / Zoom / Export / Clear */}
          <div className="flex items-center gap-1 ml-auto bg-[var(--bg-primary)] p-1 rounded-xl border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Hoàn tác (Ctrl+Z)"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] disabled:opacity-35"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Làm lại (Ctrl+Y)"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] disabled:opacity-35"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <span className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.15) * 100) / 100))}
              title="Thu nhỏ"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)]"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="Đặt lại góc nhìn 100%"
              className="px-1.5 py-0.5 rounded text-[11px] font-mono text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
              title="Phóng to"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)]"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={handleExportPng}
              title="Xuất bảng trắng ra ảnh PNG"
              className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-xs flex items-center gap-1 text-[var(--accent)] font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PNG</span>
            </button>
            <button
              type="button"
              onClick={handleClearBoard}
              disabled={strokes.length === 0}
              title="Xóa toàn bộ bảng"
              className="p-1.5 rounded-lg hover:bg-red-500/15 text-red-500 disabled:opacity-35"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Interactive Digital Ink Canvas Viewport */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        className={`relative flex-1 overflow-hidden ${
          darkMode ? 'bg-[#09090b]' : 'bg-zinc-200/70'
        }`}
      >
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
          <canvas
            ref={canvasRef}
            width={BOARD_WIDTH}
            height={BOARD_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
            style={{
              touchAction: 'none',
              width: `${BOARD_WIDTH}px`,
              height: `${BOARD_HEIGHT}px`,
              cursor:
                readOnly
                  ? 'default'
                  : tool === 'pan'
                    ? 'grab'
                    : tool === 'fill'
                      ? 'cell'
                      : 'crosshair',
            }}
            className={`rounded-2xl shadow-2xl border ${
              darkMode ? 'border-zinc-800' : 'border-zinc-300'
            }`}
          />
        </div>

        {/* Floating Bottom Compact Tool Pill on Phone (< 768px) */}
        {!readOnly && (
          <div className="md:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2">
            {mobileSheet === 'shapes' && (
              <div className="flex items-center gap-1 px-2 py-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 backdrop-blur-md shadow-2xl">
                {(
                  [
                    { id: 'line', icon: <Minus className="w-4 h-4" />, label: 'Đường' },
                    { id: 'arrow', icon: <ArrowUpRight className="w-4 h-4" />, label: 'Mũi tên' },
                    { id: 'rect', icon: <Square className="w-4 h-4" />, label: 'Vuông' },
                    { id: 'ellipse', icon: <Circle className="w-4 h-4" />, label: 'Tròn' },
                  ] as const
                ).map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => {
                      setTool(sh.id);
                      setMobileSheet('none');
                    }}
                    title={sh.label}
                    className={`p-2 rounded-xl ${
                      tool === sh.id ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {sh.icon}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShapeFilled((v) => !v)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium ${
                    shapeFilled ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {shapeFilled ? 'Đặc' : 'Viền'}
                </button>
              </div>
            )}

            <div className="flex items-center gap-1 px-2 py-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 backdrop-blur-md shadow-2xl">
              {(
                [
                  { id: 'pen', icon: <Pen className="w-4 h-4" />, label: 'Bút mực' },
                  { id: 'pencil', icon: <Pencil className="w-4 h-4" />, label: 'Bút chì' },
                  { id: 'highlighter', icon: <Highlighter className="w-4 h-4" />, label: 'Dạ quang' },
                  { id: 'fill', icon: <PaintBucket className="w-4 h-4" />, label: 'Tô màu' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTool(item.id);
                    setMobileSheet('none');
                  }}
                  title={item.label}
                  className={`p-2 rounded-xl transition ${
                    tool === item.id
                      ? 'bg-[var(--accent)] text-white shadow'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {item.icon}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setMobileSheet((s) => (s === 'shapes' ? 'none' : 'shapes'))}
                title="Hình khối"
                className={`p-2 rounded-xl transition ${
                  tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse'
                    ? 'bg-[var(--accent)] text-white shadow'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Square className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setTool((prev) => (prev === 'eraser' ? 'pixel-eraser' : 'eraser'));
                  setMobileSheet('none');
                }}
                title="Tẩy (chạm lần 2 đổi Tẩy nét / Tẩy chi tiết)"
                className={`p-2 rounded-xl transition ${
                  tool === 'eraser' || tool === 'pixel-eraser'
                    ? 'bg-[var(--accent)] text-white shadow'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Eraser className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setTool('pan');
                  setMobileSheet('none');
                }}
                title="Di chuyển bảng"
                className={`p-2 rounded-xl transition ${
                  tool === 'pan'
                    ? 'bg-[var(--accent)] text-white shadow'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Hand className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Helpful bottom status pill (iPad & Laptop only — keeps Phone canvas spotless) */}
        {!readOnly && (
          <div className="hidden md:flex pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/55 text-white text-[11px] backdrop-blur-sm items-center gap-2">
            <span>{darkMode ? 'Bảng tối' : 'Bảng trắng'}</span>
            <span>·</span>
            <span>{strokes.length} nét</span>
            <span className="hidden lg:inline">· Hỗ trợ tay không, bút cảm ứng (áp lực) & 2 ngón phóng to/di chuyển</span>
          </div>
        )}

        {!readOnly && (pan.x !== 0 || pan.y !== 0 || zoom !== 1) && (
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="absolute bottom-20 md:bottom-3 right-3 px-2.5 py-1.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs flex items-center gap-1 shadow-md hover:bg-[var(--bg-elevated)]"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Về giữa bảng
          </button>
        )}
      </div>

      {/* Minimal Custom Clear-Board Confirmation Modal */}
      {confirmClearOpen && (
        <div
          onClick={() => setConfirmClearOpen(false)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-folder-in w-full max-w-[320px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-500/12 text-red-500 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Xóa toàn bộ bảng?
                </h3>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Mọi nét vẽ sẽ được làm sạch. Bạn vẫn có thể bấm Hoàn tác (Ctrl+Z).
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={confirmClearBoard}
                className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-red-500 text-white hover:bg-red-600 transition shadow-sm"
              >
                Xóa bảng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
