'use client';

import React, { useEffect, useState } from 'react';
import type { WorkspaceDTO, WorkspaceMemberDTO, WorkspaceRole } from '@note/shared-types';
import { Trash2, UserPlus, Users, X } from 'lucide-react';
import { api } from '@/lib/api';

interface TeamMembersModalProps {
  workspace: WorkspaceDTO;
  currentUserId: string;
  onClose: () => void;
  onShowToast: (msg: string) => void;
}

export function TeamMembersModal({
  workspace,
  currentUserId,
  onClose,
  onShowToast,
}: TeamMembersModalProps) {
  const [members, setMembers] = useState<WorkspaceMemberDTO[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canManage = workspace.role === 'OWNER' || workspace.role === 'ADMIN';
  const isOwner = workspace.role === 'OWNER';

  const load = async () => {
    try {
      const res = await api.getWorkspaceMembers(workspace.id);
      setMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách thành viên');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setError(null);
    try {
      await api.inviteWorkspaceMember(workspace.id, inviteEmail.trim(), inviteRole);
      setInviteEmail('');
      await load();
      onShowToast('Đã thêm thành viên vào Workspace');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mời thành viên');
    }
  };

  const handleChangeRole = async (userId: string, role: WorkspaceRole) => {
    setError(null);
    try {
      await api.updateWorkspaceMemberRole(workspace.id, userId, role);
      await load();
      onShowToast('Đã cập nhật vai trò thành viên');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đổi vai trò');
    }
  };

  const handleRemove = async (userId: string) => {
    setError(null);
    try {
      await api.removeWorkspaceMember(workspace.id, userId);
      await load();
      onShowToast('Đã xóa thành viên khỏi Workspace');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa thành viên');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Users className="w-4 h-4 text-[var(--accent)]" />
            Thành viên RBAC — {workspace.name}
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[var(--bg-elevated)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {canManage && (
            <form onSubmit={(e) => void handleInvite(e)} className="flex flex-wrap gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Email tài khoản đã đăng ký..."
                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] outline-none focus:border-[var(--accent)]"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'MEMBER' | 'ADMIN')}
                className="px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] outline-none"
              >
                <option value="MEMBER">MEMBER</option>
                <option value="ADMIN">ADMIN</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white font-medium hover:opacity-90"
              >
                <UserPlus className="w-3.5 h-3.5" /> Mời
              </button>
            </form>
          )}

          {error && <p className="text-red-500">{error}</p>}

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {loading ? (
              <p className="text-center text-[var(--text-muted)] py-4">Đang tải thành viên...</p>
            ) : (
              members.map((m) => (
                <div
                  key={m.userId}
                  className="p-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {m.fullName} {m.userId === currentUserId ? '(Bạn)' : ''}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{m.email}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isOwner && m.userId !== currentUserId ? (
                      <select
                        value={m.role}
                        onChange={(e) => void handleChangeRole(m.userId, e.target.value as WorkspaceRole)}
                        className="px-2 py-1 rounded bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[11px]"
                      >
                        <option value="MEMBER">MEMBER</option>
                        <option value="ADMIN">ADMIN</option>
                        <option value="OWNER">OWNER</option>
                      </select>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold text-[10px]">
                        {m.role}
                      </span>
                    )}
                    {canManage && m.userId !== currentUserId && m.role !== 'OWNER' && (
                      <button
                        type="button"
                        onClick={() => void handleRemove(m.userId)}
                        className="p-1 rounded hover:bg-[var(--bg-elevated)] text-red-500"
                        title="Xóa thành viên"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
