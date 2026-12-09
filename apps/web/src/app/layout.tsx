import type { Metadata } from 'next';
import './globals.css';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://noteflow.vercel.app';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'NoteFlow — Collaborative Second Brain (Notion + Obsidian)',
    template: '%s | NoteFlow',
  },
  description:
    'Nền tảng ghi chú trực tuyến kết hợp Block Editor của Notion, Knowledge Graph của Obsidian, Offline-first Yjs CRDT, E2EE Vault và Trợ lý AI RAG.',
  keywords: [
    'NoteFlow',
    'ghi chú trực tuyến',
    'second brain',
    'Notion',
    'Obsidian',
    'Knowledge Graph',
    'E2EE Vault',
    'AI RAG',
  ],
  openGraph: {
    title: 'NoteFlow — Collaborative Second Brain',
    description:
      'Ghi chú Block Editor, liên kết tri thức Knowledge Graph, bảo mật E2EE Vault và Trợ lý AI RAG.',
    type: 'website',
    locale: 'vi_VN',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <body className="antialiased selection:bg-indigo-500/20">{children}</body>
    </html>
  );
}
