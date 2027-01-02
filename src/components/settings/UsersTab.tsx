"use client";

import { KeyRound, Pencil } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { useShell } from "@/components/shell/ShellContext";
import { Icon } from "@/components/ui/Icon";
import { validateNewPassword } from "@/lib/auth-rules";
import {
  defaultPermissions,
  PAGE_KEYS,
  PAGE_LABELS,
  ROLE_LABELS,
  type CafeRole,
  type PageKey,
  type PagePermissions,
} from "@/lib/pages";
import { syncFailureText } from "@/lib/sync-logic";
import { ensureLocalUsers, fetchUsers, readUsers, saveUser, subscribeUsers, type CafeUser } from "@/lib/users";

const field = "min-h-11 rounded-xl border border-line bg-white px-3 text-ink disabled:opacity-60";

export function UsersTab({ username, onNotice }: { username: string; onNotice: (message: string) => void }) {
  const { search } = useShell();
  const [users, setUsers] = useState<CafeUser[]>(() => readUsers());
  const [pending, setPending] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [userId, setUserId] = useState<string | undefined>();
  const [userName, setUserName] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<CafeRole>("cashier");
  const [active, setActive] = useState(true);
  const [permissions, setPermissions] = useState<PagePermissions>(() => defaultPermissions("cashier"));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [userError, setUserError] = useState<string | null>(null);

  useEffect(() => {
    void ensureLocalUsers().then(() => setUsers(readUsers()));
    void fetchUsers().then(setUsers);
    return subscribeUsers(() => setUsers(readUsers()));
  }, []);

  function fillUser(user: CafeUser | null) {
    setUserId(user?.id);
    setUserName(user?.username ?? "");
    setFullName(user?.full_name ?? "");
    setRole(user?.role ?? "cashier");
    setActive(user?.active ?? true);
    setPermissions(user?.permissions ?? defaultPermissions("cashier"));
    setPassword("");
    setConfirm("");
    setUserError(null);
  }

  async function handleUserSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!userName.trim()) {
      setUserError("اسم المستخدم مطلوب.");
      return;
    }
    if (!userId || password) {
      const validation = validateNewPassword(password || "x", confirm || "y");
      if (!userId && validation) {
        setUserError(password ? validation : "كلمة المرور مطلوبة للمستخدم الجديد.");
        return;
      }
      if (userId && password && validation) {
        setUserError(validation);
        return;
      }
    }
    setPending(true);
    setUserError(null);
    try {
      const result = await saveUser({
        id: userId,
        username: userName,
        full_name: fullName,
        role,
        active,
        permissions,
        password: password || undefined,
      });
      if (!result.ok) {
        setUserError(result.error);
        return;
      }
      setUsers(result.users);
      fillUser(null);
      onNotice(result.synced ? "تم حفظ المستخدم." : syncFailureText(result.error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto lg:grid-cols-2 lg:content-stretch lg:overflow-hidden">
      <form onSubmit={handleUserSubmit} className="rounded-2xl lg:overflow-auto border border-line bg-card p-5">
        <h2 className="text-base font-semibold">{userId ? "تعديل مستخدم" : "إضافة مستخدم"}</h2>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-2 text-sm">
            <span className="font-medium">اسم المستخدم</span>
            <input value={userName} onChange={(event) => setUserName(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">الاسم الكامل</span>
            <input value={fullName} onChange={(event) => setFullName(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">الدور</span>
            <select
              value={role}
              onChange={(event) => {
                const next = event.target.value as CafeRole;
                setRole(next);
                setPermissions(defaultPermissions(next));
              }}
              className={field}
            >
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
            الحساب نشط
          </label>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">صلاحيات الصفحات</legend>
            {PAGE_KEYS.map((key: PageKey) => (
              <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={permissions[key]}
                  onChange={(event) => setPermissions((current) => ({ ...current, [key]: event.target.checked }))}
                />
                {PAGE_LABELS[key]}
              </label>
            ))}
          </fieldset>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">{userId ? "إعادة تعيين كلمة المرور (اختياري)" : "كلمة المرور"}</span>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
          </label>
          <label className="grid gap-2 text-sm">
            <span className="font-medium">تأكيد كلمة المرور</span>
            <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} className={field} />
          </label>
        </div>
        {userError ? <p role="alert" className="mt-3 text-sm font-medium">{userError}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
            حفظ المستخدم
          </button>
          {userId ? (
            <button type="button" onClick={() => fillUser(null)} className="min-h-11 rounded-xl border border-line px-4 text-sm font-medium">
              إلغاء التعديل
            </button>
          ) : null}
          <button type="button" onClick={() => setPasswordOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-4 text-sm font-medium">
            <Icon icon={KeyRound} />
            تغيير كلمة مروري
          </button>
        </div>
      </form>
      <section className="rounded-2xl lg:overflow-auto border border-line bg-card">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">المستخدمون</h2>
        </div>
        <ul className="divide-y divide-zinc-100">
          {users
            .filter((user) => {
              const needle = search.trim().toLowerCase();
              return (
                !needle ||
                user.username.toLowerCase().includes(needle) ||
                user.full_name.toLowerCase().includes(needle)
              );
            })
            .map((user) => (
            <li key={user.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div>
                <p className="font-medium">{user.full_name}</p>
                <p className="text-sm text-muted">
                  {user.username} — {ROLE_LABELS[user.role]} — {user.active ? "نشط" : "موقوف"}
                </p>
              </div>
              <button type="button" onClick={() => fillUser(user)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-3 text-sm font-medium">
                <Icon icon={Pencil} />
                تعديل
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
      {passwordOpen ? <ChangePasswordDialog username={username} onClose={() => setPasswordOpen(false)} /> : null}
    </>
  );
}
