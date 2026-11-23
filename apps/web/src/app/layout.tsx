import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'NoteFlow — Collaborative Second Brain (Notion + Obsidian)',
  description:
    'Nền tảng ghi chú đa nền tảng kết hợp Block Editor, Knowledge Graph, Offline-first CRDT, E2EE Vault và Trợ lý AI RAG.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <body className="antialiased selection:bg-indigo-500/20">{children}</body>
    </html>
  );
}
