'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DiagramEdge,
  DiagramNode,
  DiagramNodeShape,
  DiagramSceneData,
  NoteBlock,
  NoteDTO,
} from '@note/shared-types';
import {
  ArrowRight,
  Circle,
  Cloud,
  Copy,
  Database,
  Diamond,
  Download,
  Grid,
  Hand,
  MousePointer2,
  Plus,
  Redo2,
  RotateCcw,
  Shapes,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

const CANVAS_W = 2400;
const CANVAS_H = 1600;
const GRID_STEP = 20;

const SHAPE_LIBRARY: {
  shape: DiagramNodeShape;
  label: string;
  defaultW: number;
  defaultH: number;
  defaultText: string;
  fill: string;
  stroke: string;
}[] = [
  { shape: 'rounded', label: 'Bắt đầu / Kết thúc', defaultW: 150, defaultH: 56, defaultText: 'Bắt đầu', fill: 'indigo', stroke: '#6366F1' },
  { shape: 'rect', label: 'Xử lý (Process)', defaultW: 160, defaultH: 64, defaultText: 'Bước xử lý', fill: 'slate', stroke: '#64748B' },
  { shape: 'diamond', label: 'Điều kiện (If)', defaultW: 136, defaultH: 96, defaultText: 'Hợp lệ?', fill: 'amber', stroke: '#F59E0B' },
  { shape: 'ellipse', label: 'Trạng thái / Elip', defaultW: 128, defaultH: 72, defaultText: 'Trạng thái', fill: 'emerald', stroke: '#10B981' },
  { shape: 'database', label: 'Cơ sở dữ liệu', defaultW: 130, defaultH: 88, defaultText: 'PostgreSQL', fill: 'sky', stroke: '#0EA5E9' },
  { shape: 'parallelogram', label: 'Dữ liệu (I/O)', defaultW: 160, defaultH: 60, defaultText: 'Nhập dữ liệu', fill: 'purple', stroke: '#A855F7' },
  { shape: 'cloud', label: 'Dịch vụ Cloud', defaultW: 160, defaultH: 86, defaultText: 'Cloud / API', fill: 'cyan', stroke: '#06B6D4' },
  { shape: 'text', label: 'Nhãn văn bản', defaultW: 140, defaultH: 38, defaultText: 'Ghi chú...', fill: 'transparent', stroke: 'transparent' },
];

const FILL_PRESETS: { id: string; label: string; dark: string; light: string; stroke: string }[] = [
  { id: 'slate', label: 'Xám trung tính', dark: '#1E2028', light: '#F8FAFC', stroke: '#64748B' },
  { id: 'indigo', label: 'Chàm Indigo', dark: '#23244A', light: '#EEF2FF', stroke: '#6366F1' },
  { id: 'sky', label: 'Xanh dương', dark: '#132A3E', light: '#E0F2FE', stroke: '#0EA5E9' },
  { id: 'emerald', label: 'Xanh lá', dark: '#122E26', light: '#ECFDF5', stroke: '#10B981' },
  { id: 'amber', label: 'Vàng cam', dark: '#302412', light: '#FEF3C7', stroke: '#F59E0B' },
  { id: 'rose', label: 'Đỏ hồng', dark: '#351821', light: '#FFE4E6', stroke: '#F43F5E' },
  { id: 'purple', label: 'Tím', dark: '#291B3A', light: '#F3E8FF', stroke: '#A855F7' },
  { id: 'cyan', label: 'Ngọc', dark: '#122C34', light: '#ECFEFF', stroke: '#06B6D4' },
  { id: 'transparent', label: 'Trong suốt', dark: 'transparent', light: 'transparent', stroke: 'transparent' },
];

const EDGE_COLORS = ['#818CF8', '#64748B', '#10B981', '#F59E0B', '#EF4444', '#0EA5E9'];

export function parseDiagramScene(blocks: NoteBlock[]): DiagramSceneData {
  const block = blocks.find((b) => b.type === 'diagram');
  if (block?.content) {
    try {
      const parsed = JSON.parse(block.content) as Partial<DiagramSceneData>;
      if (parsed && Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
        return {
          version: 1,
          showGrid: parsed.showGrid !== false,
          snapToGrid: parsed.snapToGrid !== false,
          nodes: parsed.nodes,
          edges: parsed.edges,
        };
      }
    } catch {
      // Fallback to default starter diagram
    }
  }
  return {
    version: 1,
    showGrid: true,
    snapToGrid: true,
    nodes: [],
    edges: [],
  };
}

export function createStarterFlowchartScene(): DiagramSceneData {
  return {
    version: 1,
    showGrid: true,
    snapToGrid: true,
    nodes: [
      { id: 'n_start', shape: 'rounded', x: 340, y: 120, width: 150, height: 52, label: 'Bắt đầu', fill: 'indigo', stroke: '#6366F1' },
      { id: 'n_proc', shape: 'rect', x: 335, y: 240, width: 160, height: 64, label: 'Xử lý yêu cầu', fill: 'slate', stroke: '#64748B' },
      { id: 'n_dec', shape: 'diamond', x: 345, y: 370, width: 140, height: 96, label: 'Thành công?', fill: 'amber', stroke: '#F59E0B' },
      { id: 'n_ok', shape: 'database', x: 140, y: 520, width: 140, height: 84, label: 'Lưu Database', fill: 'emerald', stroke: '#10B981' },
      { id: 'n_err', shape: 'rounded', x: 540, y: 536, width: 150, height: 52, label: 'Báo lỗi', fill: 'rose', stroke: '#F43F5E' },
    ],
    edges: [
      { id: 'e_1', sourceId: 'n_start', targetId: 'n_proc', style: 'solid', curved: false },
      { id: 'e_2', sourceId: 'n_proc', targetId: 'n_dec', style: 'solid', curved: false },
      { id: 'e_3', sourceId: 'n_dec', targetId: 'n_ok', label: 'Có', style: 'solid', curved: true, color: '#10B981' },
      { id: 'e_4', sourceId: 'n_dec', targetId: 'n_err', label: 'Không', style: 'dashed', curved: true, color: '#F43F5E' },
    ],
  };
}

function createArchitectureTemplate(): DiagramSceneData {
  return {
    version: 1,
    showGrid: true,
    snapToGrid: true,
    nodes: [
      { id: 'a_web', shape: 'rounded', x: 140, y: 220, width: 160, height: 64, label: 'Web App (Next.js)', fill: 'indigo', stroke: '#6366F1' },
      { id: 'a_api', shape: 'rect', x: 400, y: 220, width: 170, height: 64, label: 'API + WebSocket', fill: 'sky', stroke: '#0EA5E9' },
      { id: 'a_db', shape: 'database', x: 680, y: 120, width: 150, height: 88, label: 'PostgreSQL', fill: 'emerald', stroke: '#10B981' },
      { id: 'a_cache', shape: 'cloud', x: 680, y: 310, width: 156, height: 84, label: 'Redis / AI API', fill: 'purple', stroke: '#A855F7' },
    ],
    edges: [
      { id: 'ae_1', sourceId: 'a_web', targetId: 'a_api', label: 'HTTPS / WSS', style: 'solid', curved: false },
      { id: 'ae_2', sourceId: 'a_api', targetId: 'a_db', label: 'Prisma SQL', style: 'solid', curved: true, color: '#10B981' },
      { id: 'ae_3', sourceId: 'a_api', targetId: 'a_cache', label: 'Cache / RAG', style: 'dashed', curved: true, color: '#A855F7' },
    ],
  };
}

function resolveFillColor(fillId: string, darkMode: boolean): string {
  const preset = FILL_PRESETS.find((f) => f.id === fillId);
  if (preset) return darkMode ? preset.dark : preset.light;
  return fillId;
}

function snapValue(v: number, enabled: boolean): number {
  return enabled ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v);
}

/**
 * Computes optimal anchor points on the boundary of source & target nodes for clean draw.io connectors.
 */
function getEdgeAnchors(src: DiagramNode, dst: DiagramNode): { x1: number; y1: number; x2: number; y2: number } {
  const scx = src.x + src.width / 2;
  const scy = src.y + src.height / 2;
  const dcx = dst.x + dst.width / 2;
  const dcy = dst.y + dst.height / 2;
  const dx = dcx - scx;
  const dy = dcy - scy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { x1: src.x + src.width, y1: scy, x2: dst.x, y2: dcy }
      : { x1: src.x, y1: scy, x2: dst.x + dst.width, y2: dcy };
  }
  return dy >= 0
    ? { x1: scx, y1: src.y + src.height, x2: dcx, y2: dst.y }
    : { x1: scx, y1: src.y, x2: dcx, y2: dst.y + dst.height };
}

function buildEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curved: boolean
): { d: string; midX: number; midY: number } {
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  if (!curved) {
    return { d: `M ${x1} ${y1} L ${x2} ${y2}`, midX, midY };
  }
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  if (dx >= dy) {
    return {
      d: `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`,
      midX,
      midY,
    };
  }
  return {
    d: `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`,
    midX,
    midY,
  };
}

function renderNodeSvgShape(node: DiagramNode, fill: string, stroke: string, strokeWidth: number) {
  const { width: w, height: h, shape } = node;
  if (shape === 'text') {
    return <rect x={0} y={0} width={w} height={h} rx={6} fill="transparent" stroke="transparent" />;
  }
  if (shape === 'rounded') {
    return <rect x={0} y={0} width={w} height={h} rx={Math.min(26, h / 2)} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
  }
  if (shape === 'rect') {
    return <rect x={0} y={0} width={w} height={h} rx={8} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
  }
  if (shape === 'ellipse') {
    return <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />;
  }
  if (shape === 'diamond') {
    const pts = `${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`;
    return <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />;
  }
  if (shape === 'parallelogram') {
    const skew = Math.min(22, w * 0.16);
    const pts = `${skew},0 ${w},0 ${w - skew},${h} 0,${h}`;
    return <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />;
  }
  if (shape === 'database') {
    const ry = Math.min(13, h * 0.18);
    const bodyPath = `M 0 ${ry} L 0 ${h - ry} A ${w / 2} ${ry} 0 0 0 ${w} ${h - ry} L ${w} ${ry}`;
    return (
      <g>
        <path d={`${bodyPath} A ${w / 2} ${ry} 0 0 0 0 ${ry} Z`} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <ellipse cx={w / 2} cy={ry} rx={w / 2} ry={ry} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </g>
    );
  }
  // Cloud shape
  const d = `M ${w * 0.25} ${h * 0.82} C ${w * 0.06} ${h * 0.82}, ${w * 0.03} ${h * 0.52}, ${w * 0.18} ${h * 0.44} C ${w * 0.16} ${h * 0.2}, ${w * 0.4} ${h * 0.06}, ${w * 0.56} ${h * 0.18} C ${w * 0.7} ${h * 0.08}, ${w * 0.92} ${h * 0.22}, ${w * 0.88} ${h * 0.46} C ${w * 0.99} ${h * 0.54}, ${w * 0.95} ${h * 0.82}, ${w * 0.78} ${h * 0.82} Z`;
  return <path d={d} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />;
}

export interface DiagramEditorProps {
  note: NoteDTO;
  darkMode: boolean;
  readOnly?: boolean;
  onChangeTitle?: (title: string) => void;
  onSaveBlocks?: (blocks: NoteBlock[]) => void;
  onAddTag?: (tag: string) => void;
  onRemoveTag?: (tag: string) => void;
}

export function DiagramEditor({
  note,
  darkMode,
  readOnly = false,
  onChangeTitle,
  onSaveBlocks,
  onAddTag,
  onRemoveTag,
}: DiagramEditorProps) {
  const initialScene = useMemo(() => parseDiagramScene(note.blocks), [note.blocks]);

  const [nodes, setNodes] = useState<DiagramNode[]>(initialScene.nodes);
  const [edges, setEdges] = useState<DiagramEdge[]>(initialScene.edges);
  const [showGrid, setShowGrid] = useState<boolean>(initialScene.showGrid);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(initialScene.snapToGrid);

  const [undoStack, setUndoStack] = useState<{ nodes: DiagramNode[]; edges: DiagramEdge[] }[]>([]);
  const [redoStack, setRedoStack] = useState<{ nodes: DiagramNode[]; edges: DiagramEdge[] }[]>([]);

  const [mode, setMode] = useState<'select' | 'connect' | 'pan'>('select');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [draftArrowEnd, setDraftArrowEnd] = useState<{ x: number; y: number } | null>(null);

  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [newTag, setNewTag] = useState('');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  const dragStateRef = useRef<
    | { kind: 'move'; nodeId: string; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | { kind: 'resize'; nodeId: string; startX: number; startY: number; origW: number; origH: number; moved: boolean }
    | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
    | { kind: 'port'; sourceId: string }
    | null
  >(null);

  // Sync when switching notes
  const noteIdRef = useRef(note.id);
  useEffect(() => {
    if (noteIdRef.current !== note.id) {
      noteIdRef.current = note.id;
      const next = parseDiagramScene(note.blocks);
      setNodes(next.nodes);
      setEdges(next.edges);
      setShowGrid(next.showGrid);
      setSnapToGrid(next.snapToGrid);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setEditingNodeId(null);
      setConnectSourceId(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [note.id, note.blocks]);

  const persistScene = useCallback(
    (
      nextNodes: DiagramNode[],
      nextEdges: DiagramEdge[],
      nextShowGrid = showGrid,
      nextSnap = snapToGrid
    ) => {
      if (readOnly || !onSaveBlocks) return;
      const existing = note.blocks.find((b) => b.type === 'diagram');
      const blockId = existing?.id || `dia_${note.id.slice(0, 8)}`;
      const payload: DiagramSceneData = {
        version: 1,
        showGrid: nextShowGrid,
        snapToGrid: nextSnap,
        nodes: nextNodes,
        edges: nextEdges,
      };
      onSaveBlocks([
        {
          id: blockId,
          type: 'diagram',
          content: JSON.stringify(payload),
        },
      ]);
    },
    [note.blocks, note.id, onSaveBlocks, readOnly, showGrid, snapToGrid]
  );

  const commitChange = useCallback(
    (nextNodes: DiagramNode[], nextEdges: DiagramEdge[]) => {
      setUndoStack((prev) => [
        ...prev.slice(-49),
        { nodes: nodesRef.current, edges: edgesRef.current },
      ]);
      setRedoStack([]);
      setNodes(nextNodes);
      setEdges(nextEdges);
      persistScene(nextNodes, nextEdges);
    },
    [persistScene]
  );

  const handleUndo = useCallback(() => {
    if (readOnly) return;
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, { nodes: nodesRef.current, edges: edgesRef.current }]);
      setNodes(last.nodes);
      setEdges(last.edges);
      persistScene(last.nodes, last.edges);
      return prev.slice(0, -1);
    });
  }, [persistScene, readOnly]);

  const handleRedo = useCallback(() => {
    if (readOnly) return;
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, { nodes: nodesRef.current, edges: edgesRef.current }]);
      setNodes(next.nodes);
      setEdges(next.edges);
      persistScene(next.nodes, next.edges);
      return prev.slice(0, -1);
    });
  }, [persistScene, readOnly]);

  const deleteSelection = useCallback(() => {
    if (readOnly) return;
    if (selectedNodeId) {
      const nextNodes = nodesRef.current.filter((n) => n.id !== selectedNodeId);
      const nextEdges = edgesRef.current.filter(
        (e) => e.sourceId !== selectedNodeId && e.targetId !== selectedNodeId
      );
      setSelectedNodeId(null);
      setEditingNodeId(null);
      commitChange(nextNodes, nextEdges);
    } else if (selectedEdgeId) {
      const nextEdges = edgesRef.current.filter((e) => e.id !== selectedEdgeId);
      setSelectedEdgeId(null);
      commitChange(nodesRef.current, nextEdges);
    }
  }, [commitChange, readOnly, selectedEdgeId, selectedNodeId]);

  const duplicateSelectedNode = useCallback(() => {
    if (readOnly || !selectedNodeId) return;
    const orig = nodesRef.current.find((n) => n.id === selectedNodeId);
    if (!orig) return;
    const copy: DiagramNode = {
      ...orig,
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      x: orig.x + 30,
      y: orig.y + 30,
    };
    setSelectedNodeId(copy.id);
    commitChange([...nodesRef.current, copy], edgesRef.current);
  }, [commitChange, readOnly, selectedNodeId]);

  // Keyboard shortcuts
  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmClearOpen && e.key === 'Escape') {
        setConfirmClearOpen(false);
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedNodeId) {
        e.preventDefault();
        duplicateSelectedNode();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId || selectedEdgeId) {
          e.preventDefault();
          deleteSelection();
        }
      } else if (e.key === 'Escape') {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setConnectSourceId(null);
        setDraftArrowEnd(null);
        setEditingNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmClearOpen,
    deleteSelection,
    duplicateSelectedNode,
    handleRedo,
    handleUndo,
    readOnly,
    selectedEdgeId,
    selectedNodeId,
  ]);

  const clientToCanvas = (clientX: number, clientY: number) => {
    const vp = viewportRef.current;
    if (!vp) return { x: 200, y: 200 };
    const rect = vp.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const addShapeToCanvas = (shapeSpec: (typeof SHAPE_LIBRARY)[number]) => {
    if (readOnly) return;
    const vp = viewportRef.current;
    const offset = (nodesRef.current.length % 6) * 24;
    let cx = 360 + offset;
    let cy = 200 + offset;
    if (vp) {
      const rect = vp.getBoundingClientRect();
      cx = (rect.width / 2 - pan.x) / zoom - shapeSpec.defaultW / 2 + offset - 40;
      cy = (rect.height / 2 - pan.y) / zoom - shapeSpec.defaultH / 2 + offset - 40;
    }
    const newNode: DiagramNode = {
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      shape: shapeSpec.shape,
      x: Math.max(20, snapValue(cx, snapToGrid)),
      y: Math.max(20, snapValue(cy, snapToGrid)),
      width: shapeSpec.defaultW,
      height: shapeSpec.defaultH,
      label: shapeSpec.defaultText,
      fill: shapeSpec.fill,
      stroke: shapeSpec.stroke,
    };
    setSelectedNodeId(newNode.id);
    setSelectedEdgeId(null);
    setMode('select');
    setMobilePaletteOpen(false);
    commitChange([...nodesRef.current, newNode], edgesRef.current);
  };

  const createEdgeBetween = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const exists = edgesRef.current.some(
      (e) => e.sourceId === sourceId && e.targetId === targetId
    );
    if (exists) return;
    const newEdge: DiagramEdge = {
      id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      sourceId,
      targetId,
      style: 'solid',
      curved: false,
      color: '#818CF8',
    };
    setSelectedEdgeId(newEdge.id);
    setSelectedNodeId(null);
    commitChange(nodesRef.current, [...edgesRef.current, newEdge]);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.target !== svgRef.current && (e.target as Element).getAttribute('data-bg') !== 'true') {
      return;
    }
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setConnectSourceId(null);
    setDraftArrowEnd(null);

    if (!readOnly || mode === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
    }
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: DiagramNode) => {
    e.stopPropagation();
    if (readOnly) return;

    if (mode === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        setSelectedNodeId(node.id);
      } else if (connectSourceId === node.id) {
        setConnectSourceId(null);
      } else {
        createEdgeBetween(connectSourceId, node.id);
        setConnectSourceId(null);
      }
      return;
    }

    if (mode === 'pan') {
      svgRef.current?.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
      return;
    }

    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    svgRef.current?.setPointerCapture(e.pointerId);
    const pt = clientToCanvas(e.clientX, e.clientY);
    dragStateRef.current = {
      kind: 'move',
      nodeId: node.id,
      startX: pt.x,
      startY: pt.y,
      origX: node.x,
      origY: node.y,
      moved: false,
    };
  };

  const handleResizePointerDown = (e: React.PointerEvent, node: DiagramNode) => {
    e.stopPropagation();
    if (readOnly) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    const pt = clientToCanvas(e.clientX, e.clientY);
    dragStateRef.current = {
      kind: 'resize',
      nodeId: node.id,
      startX: pt.x,
      startY: pt.y,
      origW: node.width,
      origH: node.height,
      moved: false,
    };
  };

  const handlePortPointerDown = (e: React.PointerEvent, node: DiagramNode) => {
    e.stopPropagation();
    if (readOnly) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    const pt = clientToCanvas(e.clientX, e.clientY);
    setConnectSourceId(node.id);
    setDraftArrowEnd(pt);
    dragStateRef.current = { kind: 'port', sourceId: node.id };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;

    if (drag.kind === 'pan') {
      setPan({
        x: drag.origPanX + (e.clientX - drag.startX),
        y: drag.origPanY + (e.clientY - drag.startY),
      });
      return;
    }

    const pt = clientToCanvas(e.clientX, e.clientY);

    if (drag.kind === 'port') {
      setDraftArrowEnd(pt);
      return;
    }

    if (drag.kind === 'move') {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      if (Math.hypot(dx, dy) > 2) drag.moved = true;
      const nx = Math.max(0, snapValue(drag.origX + dx, snapToGrid));
      const ny = Math.max(0, snapValue(drag.origY + dy, snapToGrid));
      setNodes((prev) =>
        prev.map((n) => (n.id === drag.nodeId ? { ...n, x: nx, y: ny } : n))
      );
      return;
    }

    if (drag.kind === 'resize') {
      const dw = pt.x - drag.startX;
      const dh = pt.y - drag.startY;
      if (Math.hypot(dw, dh) > 2) drag.moved = true;
      const nw = Math.max(70, snapValue(drag.origW + dw, snapToGrid));
      const nh = Math.max(36, snapValue(drag.origH + dh, snapToGrid));
      setNodes((prev) =>
        prev.map((n) => (n.id === drag.nodeId ? { ...n, width: nw, height: nh } : n))
      );
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (!drag) return;

    if (drag.kind === 'port') {
      const pt = clientToCanvas(e.clientX, e.clientY);
      const target = nodesRef.current.find(
        (n) =>
          n.id !== drag.sourceId &&
          pt.x >= n.x - 10 &&
          pt.x <= n.x + n.width + 10 &&
          pt.y >= n.y - 10 &&
          pt.y <= n.y + n.height + 10
      );
      if (target) {
        createEdgeBetween(drag.sourceId, target.id);
      }
      setConnectSourceId(null);
      setDraftArrowEnd(null);
      return;
    }

    if ((drag.kind === 'move' || drag.kind === 'resize') && drag.moved) {
      persistScene(nodesRef.current, edgesRef.current);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((z) => Math.max(0.4, Math.min(2.2, Math.round((z + delta) * 100) / 100)));
    }
  };

  const updateSelectedNode = (patch: Partial<DiagramNode>) => {
    if (!selectedNodeId) return;
    const next = nodesRef.current.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n));
    commitChange(next, edgesRef.current);
  };

  const updateSelectedEdge = (patch: Partial<DiagramEdge>) => {
    if (!selectedEdgeId) return;
    const next = edgesRef.current.map((e) => (e.id === selectedEdgeId ? { ...e, ...patch } : e));
    commitChange(nodesRef.current, next);
  };

  const buildStandaloneSvgMarkup = (): string => {
    const pad = 48;
    const allX = nodes.flatMap((n) => [n.x, n.x + n.width]);
    const allY = nodes.flatMap((n) => [n.y, n.y + n.height]);
    const minX = allX.length ? Math.min(...allX) - pad : 0;
    const minY = allY.length ? Math.min(...allY) - pad : 0;
    const maxX = allX.length ? Math.max(...allX) + pad : 800;
    const maxY = allY.length ? Math.max(...allY) + pad : 500;
    const w = Math.max(300, Math.round(maxX - minX));
    const h = Math.max(200, Math.round(maxY - minY));
    const bg = darkMode ? '#0F1014' : '#FFFFFF';
    const textCol = darkMode ? '#F4F4F5' : '#18181B';
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const edgesMarkup = edges
      .map((edge) => {
        const src = nodes.find((n) => n.id === edge.sourceId);
        const dst = nodes.find((n) => n.id === edge.targetId);
        if (!src || !dst) return '';
        const a = getEdgeAnchors(src, dst);
        const { d, midX, midY } = buildEdgePath(a.x1, a.y1, a.x2, a.y2, Boolean(edge.curved));
        const col = edge.color || '#818CF8';
        const dash = edge.style === 'dashed' ? ' stroke-dasharray="6 4"' : '';
        const lbl = edge.label
          ? `<rect x="${midX - 34}" y="${midY - 12}" width="68" height="22" rx="6" fill="${bg}" stroke="${col}" stroke-width="1"/><text x="${midX}" y="${midY + 3}" text-anchor="middle" font-size="11" font-family="Inter, sans-serif" fill="${textCol}">${esc(edge.label)}</text>`
          : '';
        return `<path d="${d}" fill="none" stroke="${col}" stroke-width="2"${dash} marker-end="url(#arrow-export)"/>${lbl}`;
      })
      .join('');

    const nodesMarkup = nodes
      .map((node) => {
        const fill = resolveFillColor(node.fill, darkMode);
        const stroke = node.stroke || '#64748B';
        const { width: nw, height: nh, shape } = node;
        let shapeEl = `<rect x="0" y="0" width="${nw}" height="${nh}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        if (shape === 'text') {
          shapeEl = '';
        } else if (shape === 'rounded') {
          shapeEl = `<rect x="0" y="0" width="${nw}" height="${nh}" rx="${Math.min(26, nh / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        } else if (shape === 'ellipse') {
          shapeEl = `<ellipse cx="${nw / 2}" cy="${nh / 2}" rx="${nw / 2}" ry="${nh / 2}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        } else if (shape === 'diamond') {
          shapeEl = `<polygon points="${nw / 2},0 ${nw},${nh / 2} ${nw / 2},${nh} 0,${nh / 2}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        } else if (shape === 'parallelogram') {
          const sk = Math.min(22, nw * 0.16);
          shapeEl = `<polygon points="${sk},0 ${nw},0 ${nw - sk},${nh} 0,${nh}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        } else if (shape === 'database') {
          const ry = Math.min(13, nh * 0.18);
          shapeEl = `<path d="M 0 ${ry} L 0 ${nh - ry} A ${nw / 2} ${ry} 0 0 0 ${nw} ${nh - ry} L ${nw} ${ry} A ${nw / 2} ${ry} 0 0 0 0 ${ry} Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/><ellipse cx="${nw / 2}" cy="${ry}" rx="${nw / 2}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        } else if (shape === 'cloud') {
          shapeEl = `<path d="M ${nw * 0.25} ${nh * 0.82} C ${nw * 0.06} ${nh * 0.82}, ${nw * 0.03} ${nh * 0.52}, ${nw * 0.18} ${nh * 0.44} C ${nw * 0.16} ${nh * 0.2}, ${nw * 0.4} ${nh * 0.06}, ${nw * 0.56} ${nh * 0.18} C ${nw * 0.7} ${nh * 0.08}, ${nw * 0.92} ${nh * 0.22}, ${nw * 0.88} ${nh * 0.46} C ${nw * 0.99} ${nh * 0.54}, ${nw * 0.95} ${nh * 0.82}, ${nw * 0.78} ${nh * 0.82} Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
        }
        return `<g transform="translate(${node.x},${node.y})">${shapeEl}<text x="${nw / 2}" y="${nh / 2 + 4}" text-anchor="middle" font-size="${node.fontSize || 13}" font-weight="600" font-family="Inter, sans-serif" fill="${textCol}">${esc(node.label)}</text></g>`;
      })
      .join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}"><defs><marker id="arrow-export" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#818CF8"/></marker></defs><rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${bg}"/>${edgesMarkup}${nodesMarkup}</svg>`;
  };

  const handleExportSvg = () => {
    const svgText = buildStandaloneSvgMarkup();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(note.title || 'diagram').replace(/\s+/g, '_')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    const svgText = buildStandaloneSvgMarkup();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${(note.title || 'diagram').replace(/\s+/g, '_')}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null;
  const connectSourceNode = nodes.find((n) => n.id === connectSourceId) ?? null;

  const shapeIcon = (s: DiagramNodeShape) => {
    switch (s) {
      case 'rect':
      case 'rounded':
        return <Square className="w-3.5 h-3.5" />;
      case 'diamond':
        return <Diamond className="w-3.5 h-3.5" />;
      case 'ellipse':
        return <Circle className="w-3.5 h-3.5" />;
      case 'database':
        return <Database className="w-3.5 h-3.5" />;
      case 'cloud':
        return <Cloud className="w-3.5 h-3.5" />;
      case 'text':
        return <Type className="w-3.5 h-3.5" />;
      default:
        return <Shapes className="w-3.5 h-3.5" />;
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[var(--bg-primary)] select-none">
      {/* Header: Title + Tags */}
      {!readOnly && (
        <div className="shrink-0 px-3 md:px-4 py-1.5 md:py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className="hidden md:inline-block px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-500 text-[11px] font-semibold shrink-0">
              Biểu đồ draw.io
            </span>
            <input
              type="text"
              value={note.title}
              onChange={(e) => onChangeTitle?.(e.target.value)}
              placeholder="Tiêu đề biểu đồ..."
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
                  <button type="button" onClick={() => onRemoveTag(tag)} className="hover:text-red-500">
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
                  className="w-20 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-elevated)] outline-none"
                />
              </form>
            )}
          </div>
        </div>
      )}

      {/* Top Toolbar (Compact on Phone; Full on iPad & Laptop) */}
      {!readOnly && (
        <div className="shrink-0 px-2.5 md:px-3 py-1.5 md:py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {/* Phone Shape Library Button */}
            <button
              type="button"
              onClick={() => setMobilePaletteOpen((v) => !v)}
              className="md:hidden px-2.5 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Khối
            </button>

            {/* Interaction Mode Switcher */}
            <div className="flex items-center gap-0.5 bg-[var(--bg-primary)] p-1 rounded-xl border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => {
                  setMode('select');
                  setConnectSourceId(null);
                }}
                title="Chọn & Di chuyển khối"
                className={`px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition ${
                  mode === 'select'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Chọn</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('connect')}
                title="Nối mũi tên (Chọn khối A rồi chọn khối B)"
                className={`px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition ${
                  mode === 'connect'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Nối mũi tên</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('pan');
                  setConnectSourceId(null);
                }}
                title="Kéo di chuyển bảng"
                className={`px-2 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition ${
                  mode === 'pan'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Kéo</span>
              </button>
            </div>

            {/* Grid & Snap Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !snapToGrid;
                setSnapToGrid(next);
                setShowGrid(next);
                persistScene(nodesRef.current, edgesRef.current, next, next);
              }}
              title="Bật/tắt lưới & căn thẳng hàng (Snap to Grid)"
              className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border transition ${
                snapToGrid
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)]'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Hút lưới</span>
            </button>
          </div>

          {/* Right Controls: Undo / Redo / Zoom / Export / Clear */}
          <div className="flex items-center gap-1 bg-[var(--bg-primary)] p-1 rounded-xl border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Hoàn tác (Ctrl+Z)"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] disabled:opacity-35"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Làm lại (Ctrl+Y)"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] disabled:opacity-35"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <span className="hidden sm:inline-block w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.15) * 100) / 100))}
              title="Thu nhỏ"
              className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-[var(--bg-elevated)]"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="hidden sm:inline-flex px-1.5 py-0.5 rounded text-[11px] font-mono text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
              title="Phóng to"
              className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-[var(--bg-elevated)]"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
            <button
              type="button"
              onClick={handleExportSvg}
              disabled={nodes.length === 0}
              title="Xuất file SVG vector sắc nét"
              className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)] font-medium disabled:opacity-35"
            >
              SVG
            </button>
            <button
              type="button"
              onClick={handleExportPng}
              disabled={nodes.length === 0}
              title="Xuất ảnh PNG độ phân giải cao"
              className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] text-xs flex items-center gap-1 text-[var(--accent)] font-medium disabled:opacity-35"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PNG</span>
            </button>
            <button
              type="button"
              onClick={() => nodes.length > 0 && setConfirmClearOpen(true)}
              disabled={nodes.length === 0}
              title="Xóa toàn bộ biểu đồ"
              className="p-1.5 rounded-lg hover:bg-red-500/15 text-red-500 disabled:opacity-35"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Contextual Properties Strip when a Node or Edge is Selected */}
      {!readOnly && (selectedNode || selectedEdge) && (
        <div className="shrink-0 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex flex-wrap items-center gap-2 text-xs">
          {selectedNode && (
            <>
              <input
                type="text"
                value={selectedNode.label}
                onChange={(e) => updateSelectedNode({ label: e.target.value })}
                placeholder="Nhãn khối..."
                className="w-36 sm:w-44 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-xs outline-none focus:border-[var(--accent)]"
              />
              <select
                value={selectedNode.shape}
                onChange={(e) => updateSelectedNode({ shape: e.target.value as DiagramNodeShape })}
                className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-xs outline-none"
              >
                {SHAPE_LIBRARY.map((s) => (
                  <option key={s.shape} value={s.shape}>
                    {s.label}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1">
                {FILL_PRESETS.slice(0, 8).map((fp) => (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => updateSelectedNode({ fill: fp.id, stroke: fp.stroke })}
                    title={fp.label}
                    className={`w-5 h-5 rounded-full border transition ${
                      selectedNode.fill === fp.id
                        ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-primary)]'
                        : 'border-[var(--border-subtle)]'
                    }`}
                    style={{ backgroundColor: fp.stroke }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 ml-auto">
                <button
                  type="button"
                  onClick={duplicateSelectedNode}
                  title="Nhân đôi khối (Ctrl+D)"
                  className="px-2 py-1 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-sidebar)] flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" /> <span className="hidden sm:inline">Nhân đôi</span>
                </button>
                <button
                  type="button"
                  onClick={deleteSelection}
                  title="Xóa khối (Del)"
                  className="px-2 py-1 rounded-lg bg-red-500/15 text-red-500 hover:bg-red-500/25 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Xóa
                </button>
              </div>
            </>
          )}

          {selectedEdge && (
            <>
              <span className="font-semibold text-[var(--text-muted)]">Mũi tên:</span>
              <input
                type="text"
                value={selectedEdge.label || ''}
                onChange={(e) => updateSelectedEdge({ label: e.target.value })}
                placeholder="Nhãn mũi tên (vd: Có / HTTPS)..."
                className="w-40 sm:w-48 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() =>
                  updateSelectedEdge({ style: selectedEdge.style === 'dashed' ? 'solid' : 'dashed' })
                }
                className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)]"
              >
                {selectedEdge.style === 'dashed' ? 'Nét đứt' : 'Nét liền'}
              </button>
              <button
                type="button"
                onClick={() => updateSelectedEdge({ curved: !selectedEdge.curved })}
                className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)]"
              >
                {selectedEdge.curved ? 'Đường cong' : 'Đường thẳng'}
              </button>
              <div className="flex items-center gap-1">
                {EDGE_COLORS.map((ec) => (
                  <button
                    key={ec}
                    type="button"
                    onClick={() => updateSelectedEdge({ color: ec })}
                    className={`w-4 h-4 rounded-full border ${
                      (selectedEdge.color || '#818CF8') === ec ? 'ring-2 ring-[var(--accent)]' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: ec }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={deleteSelection}
                className="ml-auto px-2 py-1 rounded-lg bg-red-500/15 text-red-500 hover:bg-red-500/25 flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Xóa mũi tên
              </button>
            </>
          )}
        </div>
      )}

      {/* Main Workspace: Left Shape Library (draw.io style) + Interactive SVG Canvas */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Desktop & iPad Left Shape Library */}
        {!readOnly && (
          <aside className="hidden md:flex w-44 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-col overflow-y-auto p-2.5 space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] px-1">
              Thư viện hình khối
            </div>
            <div className="space-y-1">
              {SHAPE_LIBRARY.map((item) => (
                <button
                  key={item.shape}
                  type="button"
                  onClick={() => addShapeToCanvas(item)}
                  className="w-full px-2 py-1.5 rounded-lg text-xs text-left hover:bg-[var(--bg-elevated)] flex items-center gap-2 transition text-[var(--text-primary)]"
                >
                  <span style={{ color: item.stroke === 'transparent' ? undefined : item.stroke }}>
                    {shapeIcon(item.shape)}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] px-1">
                Mẫu nhanh
              </div>
              <button
                type="button"
                onClick={() => {
                  const tpl = createStarterFlowchartScene();
                  commitChange(tpl.nodes, tpl.edges);
                }}
                className="w-full px-2 py-1.5 rounded-lg text-[11px] text-left bg-[var(--bg-primary)] border border-[var(--border-subtle)] hover:border-[var(--accent)] transition"
              >
                Flowchart quy trình
              </button>
              <button
                type="button"
                onClick={() => {
                  const tpl = createArchitectureTemplate();
                  commitChange(tpl.nodes, tpl.edges);
                }}
                className="w-full px-2 py-1.5 rounded-lg text-[11px] text-left bg-[var(--bg-primary)] border border-[var(--border-subtle)] hover:border-[var(--accent)] transition"
              >
                Kiến trúc Web/API/DB
              </button>
            </div>
          </aside>
        )}

        {/* Phone Slide-Up Shape Picker */}
        {!readOnly && mobilePaletteOpen && (
          <div className="md:hidden absolute left-2 right-2 top-2 z-30 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Thêm hình khối</span>
              <button
                type="button"
                onClick={() => setMobilePaletteOpen(false)}
                className="text-[var(--text-muted)] px-1"
              >
                Đóng
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SHAPE_LIBRARY.map((item) => (
                <button
                  key={item.shape}
                  type="button"
                  onClick={() => addShapeToCanvas(item)}
                  className="px-2.5 py-2 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs flex items-center gap-2 text-left"
                >
                  <span style={{ color: item.stroke === 'transparent' ? undefined : item.stroke }}>
                    {shapeIcon(item.shape)}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => {
                  const tpl = createStarterFlowchartScene();
                  commitChange(tpl.nodes, tpl.edges);
                  setMobilePaletteOpen(false);
                }}
                className="px-2 py-1.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium"
              >
                Mẫu Flowchart
              </button>
              <button
                type="button"
                onClick={() => {
                  const tpl = createArchitectureTemplate();
                  commitChange(tpl.nodes, tpl.edges);
                  setMobilePaletteOpen(false);
                }}
                className="px-2 py-1.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-medium"
              >
                Mẫu Kiến trúc
              </button>
            </div>
          </div>
        )}

        {/* Interactive SVG Canvas Viewport */}
        <div
          ref={viewportRef}
          onWheel={handleWheel}
          className={`relative flex-1 overflow-hidden ${darkMode ? 'bg-[#0F1014]' : 'bg-white'}`}
        >
          <svg
            ref={svgRef}
            className="w-full h-full"
            style={{
              touchAction: 'none',
              cursor: mode === 'pan' ? 'grab' : mode === 'connect' ? 'crosshair' : 'default',
            }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
          >
            <defs>
              <pattern
                id={`grid-${note.id}`}
                width={GRID_STEP * zoom}
                height={GRID_STEP * zoom}
                patternUnits="userSpaceOnUse"
                x={pan.x % (GRID_STEP * zoom)}
                y={pan.y % (GRID_STEP * zoom)}
              >
                <circle
                  cx={1}
                  cy={1}
                  r={1}
                  fill={darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.16)'}
                />
              </pattern>
              {EDGE_COLORS.map((col) => (
                <marker
                  key={col}
                  id={`arrow-${col.replace('#', '')}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={col} />
                </marker>
              ))}
            </defs>

            {showGrid && (
              <rect
                data-bg="true"
                x={0}
                y={0}
                width="100%"
                height="100%"
                fill={`url(#grid-${note.id})`}
              />
            )}

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {/* Edges (Connectors) */}
              {edges.map((edge) => {
                const src = nodes.find((n) => n.id === edge.sourceId);
                const dst = nodes.find((n) => n.id === edge.targetId);
                if (!src || !dst) return null;
                const anchors = getEdgeAnchors(src, dst);
                const { d, midX, midY } = buildEdgePath(
                  anchors.x1,
                  anchors.y1,
                  anchors.x2,
                  anchors.y2,
                  Boolean(edge.curved)
                );
                const col = edge.color || '#818CF8';
                const markerId = EDGE_COLORS.includes(col)
                  ? `url(#arrow-${col.replace('#', '')})`
                  : `url(#arrow-818CF8)`;
                const isSel = selectedEdgeId === edge.id;

                return (
                  <g
                    key={edge.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (readOnly) return;
                      setSelectedEdgeId(edge.id);
                      setSelectedNodeId(null);
                    }}
                    className="cursor-pointer"
                  >
                    {/* Wide invisible hit target for easy click/tap */}
                    <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
                    <path
                      d={d}
                      fill="none"
                      stroke={isSel ? '#38BDF8' : col}
                      strokeWidth={isSel ? 3 : 2}
                      strokeDasharray={edge.style === 'dashed' ? '6 4' : undefined}
                      markerEnd={markerId}
                    />
                    {edge.label && (
                      <g transform={`translate(${midX}, ${midY})`}>
                        <rect
                          x={-Math.max(24, edge.label.length * 4.2)}
                          y={-11}
                          width={Math.max(48, edge.label.length * 8.4)}
                          height={22}
                          rx={6}
                          fill={darkMode ? '#18181B' : '#FFFFFF'}
                          stroke={isSel ? '#38BDF8' : col}
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize={11}
                          fill={darkMode ? '#E4E4E7' : '#18181B'}
                          fontWeight={500}
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Live Preview Arrow while dragging from a connection port */}
              {connectSourceNode && draftArrowEnd && (
                <line
                  x1={connectSourceNode.x + connectSourceNode.width / 2}
                  y1={connectSourceNode.y + connectSourceNode.height / 2}
                  x2={draftArrowEnd.x}
                  y2={draftArrowEnd.y}
                  stroke="#38BDF8"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  markerEnd="url(#arrow-0EA5E9)"
                />
              )}

              {/* Nodes */}
              {nodes.map((node) => {
                const isSel = selectedNodeId === node.id;
                const isConnectSrc = connectSourceId === node.id;
                const fill = resolveFillColor(node.fill, darkMode);
                const stroke = isConnectSrc ? '#38BDF8' : isSel ? '#818CF8' : node.stroke;

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onPointerDown={(e) => handleNodePointerDown(e, node)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (readOnly) return;
                      setSelectedNodeId(node.id);
                      setEditingNodeId(node.id);
                    }}
                    className={readOnly ? 'cursor-default' : 'cursor-move'}
                  >
                    {renderNodeSvgShape(node, fill, stroke, isSel || isConnectSrc ? 2.5 : 1.8)}

                    {editingNodeId === node.id ? (
                      <foreignObject x={6} y={6} width={Math.max(40, node.width - 12)} height={Math.max(24, node.height - 12)}>
                        <input
                          autoFocus
                          type="text"
                          value={node.label}
                          onChange={(e) =>
                            setNodes((prev) =>
                              prev.map((n) => (n.id === node.id ? { ...n, label: e.target.value } : n))
                            )
                          }
                          onBlur={() => {
                            setEditingNodeId(null);
                            persistScene(nodesRef.current, edgesRef.current);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'Escape') {
                              setEditingNodeId(null);
                              persistScene(nodesRef.current, edgesRef.current);
                            }
                          }}
                          className="w-full h-full bg-transparent text-center text-xs font-semibold outline-none text-[var(--text-primary)]"
                        />
                      </foreignObject>
                    ) : (
                      <text
                        x={node.width / 2}
                        y={node.height / 2 + 4}
                        textAnchor="middle"
                        fontSize={node.fontSize || 13}
                        fontWeight={600}
                        fill={darkMode ? '#F4F4F5' : '#18181B'}
                        pointerEvents="none"
                      >
                        {node.label}
                      </text>
                    )}

                    {/* Selection Resize Handle + 4 Drag-to-Connect Ports */}
                    {isSel && !readOnly && (
                      <>
                        {/* Connection ports (drag any blue dot to another block to draw arrow) */}
                        {[
                          { cx: node.width / 2, cy: 0 },
                          { cx: node.width, cy: node.height / 2 },
                          { cx: node.width / 2, cy: node.height },
                          { cx: 0, cy: node.height / 2 },
                        ].map((p, idx) => (
                          <circle
                            key={idx}
                            cx={p.cx}
                            cy={p.cy}
                            r={5.5}
                            fill="#38BDF8"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                            className="cursor-crosshair"
                            onPointerDown={(e) => handlePortPointerDown(e, node)}
                          />
                        ))}

                        {/* Bottom-right Resize Handle */}
                        <rect
                          x={node.width - 5}
                          y={node.height - 5}
                          width={10}
                          height={10}
                          rx={2}
                          fill="#818CF8"
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                          className="cursor-nwse-resize"
                          onPointerDown={(e) => handleResizePointerDown(e, node)}
                        />
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Empty Canvas Quick-Start Overlay */}
          {!readOnly && nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
              <div className="pointer-events-auto max-w-sm text-center p-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/90 backdrop-blur-sm space-y-3 shadow-lg">
                <div className="text-sm font-semibold">Biểu đồ trống (kiểu draw.io)</div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Chọn hình khối bên trái để thả vào bảng, kéo các chấm xanh để nối mũi tên, hoặc chọn nhanh 1 mẫu bên dưới:
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const tpl = createStarterFlowchartScene();
                      commitChange(tpl.nodes, tpl.edges);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90"
                  >
                    + Mẫu Flowchart
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const tpl = createArchitectureTemplate();
                      commitChange(tpl.nodes, tpl.edges);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs font-medium hover:border-[var(--accent)]"
                  >
                    + Mẫu Kiến trúc
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Subtle Desktop Hint */}
          {!readOnly && (
            <div className="hidden md:flex pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/55 text-white text-[11px] backdrop-blur-sm items-center gap-2">
              <span>{nodes.length} khối · {edges.length} mũi tên</span>
              <span>·</span>
              <span>Nhấp đúp để sửa chữ · Kéo chấm xanh để nối mũi tên</span>
            </div>
          )}

          {!readOnly && (pan.x !== 0 || pan.y !== 0 || zoom !== 1) && (
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="absolute bottom-3 right-3 px-2.5 py-1.5 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs flex items-center gap-1 shadow-md hover:bg-[var(--bg-elevated)]"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Về 100%
            </button>
          )}
        </div>
      </div>

      {/* Clean Custom Clear-Diagram Confirmation Modal */}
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
                  Xóa toàn bộ biểu đồ?
                </h3>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Tất cả khối và mũi tên sẽ bị xóa. Bạn vẫn có thể bấm Hoàn tác (Ctrl+Z).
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
                onClick={() => {
                  setConfirmClearOpen(false);
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                  commitChange([], []);
                }}
                className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-red-500 text-white hover:bg-red-600 transition shadow-sm"
              >
                Xóa biểu đồ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
