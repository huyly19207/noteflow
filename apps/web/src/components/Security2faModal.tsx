'use client';

import React, { useState } from 'react';
import type { UserDTO } from '@note/shared-types';
import { ShieldCheck, ShieldOff, X } from 'lucide-react';
import { api } from '@/lib/api';

interface Security2faModalProps {
  user: UserDTO;
  onClose: () => void;
  onUpdated: (totpEnabled: boolean) => void;
}

export function Security2faModal({ user, onClose, onUpdated }: Security2faModalProps) {
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStartSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.setup2fa();
      setSecret(res.secret);
      setOtpauthUri(res.otpauthUri);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không khởi tạo được 2FA');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.verify2fa(code.trim());
      onUpdated(true);
      if (res.backupCodes && res.backupCodes.length > 0) {
        setBackupCodes(res.backupCodes);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mã xác thực 6 số không đúng');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.disable2fa(code.trim());
      onUpdated(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mã xác thực 6 số không đúng');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            Bảo mật 2 lớp (2FA TOTP — RFC 6238)
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[var(--bg-elevated)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {backupCodes ? (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-500 leading-relaxed">
                <strong>Lưu ngay 10 mã dự phòng 2FA (chỉ hiển thị 1 lần duy nhất)!</strong> Mỗi mã chỉ dùng được 1 lần nếu bạn mất điện thoại chứa Authenticator.
              </div>
              <div className="grid grid-cols-2 gap-1.5 p-3 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] font-mono text-xs">
                {backupCodes.map((bc) => (
                  <div key={bc} className="px-2 py-1 rounded bg-[var(--bg-primary)] text-center select-all">
                    {bc}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(backupCodes.join('\n'));
                    setCopiedBackup(true);
                  }}
                  className="flex-1 py-2 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] font-medium"
                >
                  {copiedBackup ? 'Đã sao chép 10 mã' : 'Sao chép tất cả'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2 rounded-lg bg-emerald-600 text-white font-medium hover:opacity-90"
                >
                  Tôi đã lưu an toàn
                </button>
              </div>
            </div>
          ) : user.totpEnabled ? (
            <form onSubmit={(e) => void handleDisable(e)} className="space-y-3">
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-500">
                Tài khoản đang bật bảo vệ 2FA (Google/Microsoft Authenticator). Secret được mã hóa AES-256-GCM trong CSDL.
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Nhập mã 6 số hiện tại để tắt 2FA..."
                className="w-full px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] font-mono outline-none focus:border-red-500"
              />
              {error && <p className="text-red-500">{error}</p>}
              <button
                type="submit"
                disabled={busy || code.trim().length !== 6}
                className="w-full py-2 rounded-lg bg-red-500 text-white font-medium hover:opacity-90 disabled:opacity-40 flex items-center justify-center gap-1.5"
              >
                <ShieldOff className="w-4 h-4" /> Tắt bảo mật 2FA
              </button>
            </form>
          ) : !secret ? (
            <div className="space-y-3">
              <p className="text-[var(--text-muted)] leading-relaxed">
                Kích hoạt 2FA TOTP để yêu cầu mã 6 số từ Google Authenticator / Microsoft Authenticator mỗi lần đăng nhập.
              </p>
              {error && <p className="text-red-500">{error}</p>}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartSetup()}
                className="w-full py-2 rounded-lg bg-[var(--accent)] text-white font-medium hover:opacity-90"
              >
                Khởi tạo khóa bí mật 2FA
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleVerifyEnable(e)} className="space-y-3">
              <div className="p-3 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] space-y-1.5">
                <div className="font-semibold">1. Thêm khóa Base32 này vào ứng dụng Authenticator:</div>
                <code className="block p-2 rounded bg-[var(--bg-primary)] font-mono text-xs select-all break-all">
                  {secret}
                </code>
                {otpauthUri && (
                  <div className="text-[10px] text-[var(--text-muted)] break-all">
                    URI: {otpauthUri}
                  </div>
                )}
              </div>
              <div>
                <div className="font-semibold mb-1">2. Nhập mã 6 số để xác nhận kích hoạt:</div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
              {error && <p className="text-red-500">{error}</p>}
              <button
                type="submit"
                disabled={busy || code.trim().length !== 6}
                className="w-full py-2 rounded-lg bg-emerald-600 text-white font-medium hover:opacity-90 disabled:opacity-40"
              >
                Xác nhận & Bật 2FA
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
