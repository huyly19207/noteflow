'use client';

import React, { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Lazy-loaded safe KaTeX display-mode renderer (CSS & JS loaded only when a math block is rendered).
 */
export default function KatexRenderer({ formula }: { formula: string }) {
  const html = useMemo(() => {
    const clean = formula.trim();
    if (!clean) return '';
    try {
      return katex.renderToString(clean, {
        displayMode: true,
        throwOnError: false,
        trust: false,
        strict: false,
      });
    } catch {
      return '';
    }
  }, [formula]);

  if (!html) {
    return (
      <div className="text-xs italic text-[var(--text-muted)] py-2 text-center">
        Nhập công thức LaTeX (VD: E = mc^2) để xem hiển thị KaTeX
      </div>
    );
  }

  return (
    <div
      className="py-2 overflow-x-auto text-center"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
