'use client';

import React, { useEffect, useId, useState } from 'react';
import DOMPurify from 'dompurify';

/**
 * Lazy-loaded Mermaid renderer using securityLevel: 'strict' (blocks XSS scripts/links).
 */
export default function MermaidRenderer({ code }: { code: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const trimmed = code.trim();
    if (!trimmed) {
      setSvg('');
      setError(null);
      return;
    }

    (async () => {
      try {
        const mermaidMod = await import('mermaid');
        const mermaid = mermaidMod.default;
        const isDark = document.documentElement.classList.contains('dark');
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: isDark ? 'dark' : 'default',
        });
        const { svg: rendered } = await mermaid.render(`mmd_${uid}_${Date.now()}`, trimmed);
        const sanitizedSvg = DOMPurify.sanitize(rendered, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        if (!cancelled) {
          setSvg(sanitizedSvg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSvg('');
          setError(err instanceof Error ? err.message : 'Cú pháp Mermaid chưa hợp lệ');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, uid]);

  if (!code.trim()) {
    return (
      <div className="text-xs italic text-[var(--text-muted)] py-4 text-center">
        Nhập cú pháp Mermaid (VD: flowchart LR; A --&gt; B)
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-2.5 rounded-lg bg-red-500/10 text-red-500 text-xs font-mono">
        {error}
      </div>
    );
  }

  return (
    <div
      className="py-2 flex justify-center overflow-x-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
