'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { GraphResponseDTO } from '@note/shared-types';

interface SimNode {
  id: string;
  title: string;
  linkCount: number;
  isEncrypted: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface GraphViewProps {
  graph: GraphResponseDTO;
  activeNoteId: string | null;
  mode: 'local' | 'global';
  onModeChange: (mode: 'local' | 'global') => void;
  onSelectNote: (noteId: string) => void;
}

export const GraphView = React.memo(function GraphView({
  graph,
  activeNoteId,
  mode,
  onModeChange,
  onSelectNote,
}: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const dragNodeRef = useRef<SimNode | null>(null);
  const movedRef = useRef(false);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth || 300;
    const height = canvas.clientHeight || 280;

    const existingMap = new Map(nodesRef.current.map((n) => [n.id, n]));
    nodesRef.current = graph.nodes.map((n, idx) => {
      const prev = existingMap.get(n.id);
      if (prev) {
        return { ...prev, title: n.title, linkCount: n.linkCount, isEncrypted: n.isEncrypted };
      }
      const angle = (idx / Math.max(1, graph.nodes.length)) * Math.PI * 2;
      const radius = Math.min(width, height) * 0.28;
      return {
        id: n.id,
        title: n.title,
        linkCount: n.linkCount,
        isEncrypted: n.isEncrypted,
        x: width / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });
  }, [graph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let running = false;
    let settledFrames = 0;

    const tick = () => {
      running = true;
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 300;
      const height = canvas.clientHeight || 280;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const nodes = nodesRef.current;
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));

      // Force simulation step
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        a.vx += (width / 2 - a.x) * 0.008;
        a.vy += (height / 2 - a.y) * 0.008;

        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy;
          const dist = Math.sqrt(distSq);
          const repulse = 1200 / Math.max(distSq, 200);
          const fx = (dx / dist) * repulse;
          const fy = (dy / dist) * repulse;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const edge of graph.edges) {
        const src = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!src || !dst) continue;
        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const desired = mode === 'local' ? 80 : 95;
        const force = (dist - desired) * 0.02;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        src.vx += fx;
        src.vy += fy;
        dst.vx -= fx;
        dst.vy -= fy;
      }

      let kineticEnergy = 0;
      for (const n of nodes) {
        if (dragNodeRef.current?.id === n.id) continue;
        n.vx *= 0.82;
        n.vy *= 0.82;
        kineticEnergy += Math.abs(n.vx) + Math.abs(n.vy);
        n.x = Math.max(24, Math.min(width - 24, n.x + n.vx));
        n.y = Math.max(24, Math.min(height - 24, n.y + n.vy));
      }

      const isDark = document.documentElement.classList.contains('dark');

      // Draw edges
      for (const edge of graph.edges) {
        const src = nodeMap.get(edge.source);
        const dst = nodeMap.get(edge.target);
        if (!src || !dst) continue;
        const highlighted =
          hoveredId === src.id ||
          hoveredId === dst.id ||
          activeNoteId === src.id ||
          activeNoteId === dst.id;
        ctx.beginPath();
        ctx.moveTo(src.x, src.y);
        ctx.lineTo(dst.x, dst.y);
        ctx.strokeStyle = highlighted
          ? 'rgba(99, 102, 241, 0.75)'
          : isDark
            ? 'rgba(161, 161, 170, 0.22)'
            : 'rgba(100, 116, 139, 0.25)';
        ctx.lineWidth = highlighted ? 1.8 : 1;
        ctx.stroke();
      }

      // Draw nodes & labels
      for (const n of nodes) {
        const isActive = n.id === activeNoteId;
        const isHovered = n.id === hoveredId;
        const radius = Math.min(12, 5 + n.linkCount * 1.3);

        ctx.beginPath();
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = n.isEncrypted
          ? '#f59e0b'
          : isActive
            ? '#6366f1'
            : isHovered
              ? '#818cf8'
              : isDark
                ? '#a1a1aa'
                : '#475569';
        ctx.fill();

        if (isActive || isHovered) {
          ctx.strokeStyle = '#6366f1';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }

        const label = n.title.length > 22 ? `${n.title.slice(0, 20)}...` : n.title;
        ctx.font = `${isActive || isHovered ? '600' : '400'} 11px Inter, sans-serif`;
        ctx.fillStyle = isDark ? '#e4e4e7' : '#1f2328';
        ctx.textAlign = 'center';
        ctx.fillText(label, n.x, n.y + radius + 13);
      }

      ctx.restore();

      // Idle sleep: stop 60fps rAF loop once graph physics settles to save CPU & battery
      if (!dragNodeRef.current && kineticEnergy < 0.12) {
        settledFrames += 1;
      } else {
        settledFrames = 0;
      }

      if (settledFrames < 18) {
        animId = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const wake = () => {
      settledFrames = 0;
      if (!running) {
        animId = requestAnimationFrame(tick);
      }
    };
    wakeRef.current = wake;
    wake();
    return () => {
      wakeRef.current = null;
      cancelAnimationFrame(animId);
    };
  }, [graph, activeNoteId, hoveredId, mode]);

  const findNodeAt = (clientX: number, clientY: number): SimNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return (
      nodesRef.current.find((n) => {
        const dx = n.x - x;
        const dy = n.y - y;
        return dx * dx + dy * dy <= 16 * 16;
      }) ?? null
    );
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)]">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Biểu đồ Tri thức ({graph.nodes.length} nodes)
        </span>
        <div className="inline-flex rounded-md bg-[var(--bg-elevated)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onModeChange('local')}
            className={`px-2 py-0.5 rounded transition ${
              mode === 'local'
                ? 'bg-[var(--bg-primary)] text-[var(--accent)] font-medium shadow-sm'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Local
          </button>
          <button
            type="button"
            onClick={() => onModeChange('global')}
            className={`px-2 py-0.5 rounded transition ${
              mode === 'global'
                ? 'bg-[var(--bg-primary)] text-[var(--accent)] font-medium shadow-sm'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Global
          </button>
        </div>
      </div>

      <div className="relative flex-1 min-h-[260px]">
        <canvas
          ref={canvasRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            const node = findNodeAt(e.clientX, e.clientY);
            dragNodeRef.current = node;
            movedRef.current = false;
            if (node) wakeRef.current?.();
          }}
          onMouseMove={(e) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            if (dragNodeRef.current) {
              const rect = canvas.getBoundingClientRect();
              dragNodeRef.current.x = e.clientX - rect.left;
              dragNodeRef.current.y = e.clientY - rect.top;
              movedRef.current = true;
              wakeRef.current?.();
              return;
            }
            const hit = findNodeAt(e.clientX, e.clientY);
            setHoveredId(hit?.id ?? null);
          }}
          onMouseUp={(e) => {
            const dragged = dragNodeRef.current;
            dragNodeRef.current = null;
            if (dragged && !movedRef.current) {
              onSelectNote(dragged.id);
            }
          }}
          onMouseLeave={() => {
            dragNodeRef.current = null;
            setHoveredId(null);
          }}
        />
        <div className="absolute bottom-2 left-3 text-[11px] text-[var(--text-muted)] pointer-events-none">
          Kéo node để di chuyển · Bấm node để mở ghi chú
        </div>
      </div>
    </div>
  );
});
