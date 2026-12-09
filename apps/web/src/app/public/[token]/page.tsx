import React from 'react';
import { PublicNoteClient } from './PublicNoteClient';

/**
 * Required for Next.js `output: 'export'` (Tauri Desktop static build)
 * while still supporting arbitrary tokens dynamically in standard Web mode.
 */
export function generateStaticParams() {
  return [{ token: 'preview' }];
}

export default async function PublicNotePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <PublicNoteClient initialToken={token} />;
}
