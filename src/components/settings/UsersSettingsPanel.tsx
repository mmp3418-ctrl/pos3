"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronUp, KeyRound, Pencil, RotateCw, UserPlus } from "lucide-react";

import {
  SettingsFeedback,
  SettingsField,
  SettingsSection,
  SettingsToggle,
} from "@/components/settings/SettingsSection";
import { SetupField } from "@/components/setup/SetupField";
import { Icon } from "@/components/ui/Icon";
import {
  DEFAULT_CASHIER_PERMISSIONS,
  PASSWORD_HINT,
  PERMISSION_KEYS,
  PERMISSION_LABELS,
  validateFullName,
  validatePassword,
  validateUsername,
  type PosPermissions,
} from "@/lib/auth/pos-user";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { type StoreUserRow } from "@/lib/data/pos-users";
import { createPosUserLocalFirst, updatePosUserLocalFirst } from "@/lib/offline/user-local";
import { hasErrors, type FieldErrors } from "@/lib/setup/validation";
import { createClient } from "@/lib/supabase/client";
import { ensureOnline, isOnline } from "@/lib/offline/connectivity";
import { readMirroredPosUsers, syncPosUsers } from "@/lib/sync/pos-users-sync";
import { useDomainSync } from "@/providers/AppSyncProvider";
import type { UserRole } from "@/types/database";

type Feedback = { error?: string; success?: string };
type NewUser = { fullName: string; username: string; password: string };

const EMPTY_USER: NewUser = { fullName: "", username: "", password: "" };

function RoleSelect({
  value,
  disabled,
  onChange,
}: {
  value: UserRole;
  disabled?: boolean;
  onChange: (role: UserRole) => void;
}) {
  return (
    <SettingsField label="الدور" hint={disabled ? "لا يمكن تغيير دور حسابك الحالي." : undefined}>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as UserRole)}
        className="app-field"
      >
        <option value="cashier">كاشير</option>
        <option value="admin">مدير</option>
      </select>
    </SettingsField>
  );
}

function PermissionsField({
  role,
  value,
  onChange,
}: {
  role: UserRole;
  value: PosPermissions;
  onChange: (value: PosPermissions) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium">الصلاحيات</legend>
      {role === "admin" ? (
        <p className="text-muted">المدير يملك صلاحية الوصول إلى جميع الأقسام.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-4 md:grid-cols-3">
            {PERMISSION_KEYS.map((key) => (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={value[key]}
                  onChange={(event) => onChange({ ...value, [key]: event.target.checked })}
                />
                {PERMISSION_LABELS[key]}
              </label>
            ))}
          </div>
          <p className="mt-2 text-muted">المشتريات والتقارير وإدارة المستخدمين متاحة للمدير فقط.</p>
        </>
      )}
    </fieldset>
  );
}

function useMutationLock() {
  const locked = useRef(false);
  const [pending, setPending] = useState<string | null>(null);

  async function run(name: string, task: () => Promise<void>) {
    if (locked.current) {
      return;
    }
    locked.current = true;
    setPending(name);
    try {
      await task();
    } finally {
      locked.current = false;
      setPending(null);
    }
  }

  return { pending, run };
}

function UserEditor({
  user,
  actorId,
  onSaved,
}: {
  user: StoreUserRow;
  actorId: string;
  onSaved: () => Promise<void>;
}) {
  const isSelf = user.id === actorId;
  const [fullName, setFullName] = useState(user.full_name ?? "");
  const [role, setRole] = useState<UserRole>(user.role);
  const [permissions, setPermissions] = useState<PosPermissions>(
    user.role === "admin" ? DEFAULT_CASHIER_PERMISSIONS : user.permissions,
  );
  // Follow edits made on other devices unless this form has unsaved input.
  const remoteKey = JSON.stringify([user.full_name, user.role, user.permissions]);
  const [base, setBase] = useState({ key: remoteKey, user });
  if (base.key !== remoteKey) {
    const before = base.user;
    const beforePermissions = before.role === "admin" ? DEFAULT_CASHIER_PERMISSIONS : before.permissions;
    const untouched =
      fullName === (before.full_name ?? "") &&
      role === before.role &&
      JSON.stringify(permissions) === JSON.stringify(beforePermissions);
    const saved =
      fullName.trim() === (user.full_name ?? "") &&
      role === user.role &&
      (role === "admin" || JSON.stringify(permissions) === JSON.stringify(user.permissions));
    setBase({ key: remoteKey, user });
    if (untouched || saved) {
      setFullName(user.full_name ?? "");
      setRole(user.role);
      setPermissions(user.role === "admin" ? DEFAULT_CASHIER_PERMISSIONS : user.permissions);
    }
  }
  const [nameError, setNameError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>({});
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordFeedback, setPasswordFeedback] = useState<Feedback>({});
  const { pending, run } = useMutationLock();

  async function apply(
    changes: Omit<Parameters<typeof updatePosUserLocalFirst>[1], "actorId" | "userId">,
    success: string,
    report: (feedback: Feedback) => void,
  ): Promise<boolean> {
    report({});
    const result = await updatePosUserLocalFirst(createClient(), { actorId, userId: user.id, ...changes });
    if (!result.ok) {
      report({ error: result.error });
      return false;
    }
    report({ success: result.pending ? "حُفظت بيانات المستخدم على الجهاز وستُرسل عند الاتصال." : success });
    await onSaved();
    return true;
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validateFullName(fullName);
    setNameError(invalid);
    if (!invalid) {
      void run("save", async () => {
        await apply({ fullName, role, permissions }, "تم حفظ بيانات المستخدم.", setFeedback);
      });
    }
  }

  function toggle(isActive: boolean) {
    void run("toggle", async () => {
      await apply({ isActive }, isActive ? "تم تفعيل الحساب." : "تم تعطيل الحساب.", setFeedback);
    });
  }

  function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validatePassword(password);
    setPasswordError(invalid);
    setPasswordFeedback({});
    if (!invalid) {
      void run("password", async () => {
        if (await apply({ newPassword: password }, "تم تغيير كلمة المرور.", setPasswordFeedback)) {
          setPassword("");
        }
      });
    }
  }

  return (
    <div className="space-y-6 border-t border-border bg-surface-raised/50 px-5 py-6 sm:px-6">
      <form className="space-y-6" onSubmit={save} noValidate>
        <div className="grid gap-5 md:grid-cols-2">
          <SetupField
            label="الاسم الكامل"
            autoComplete="off"
            value={fullName}
            error={nameError ?? undefined}
            onChange={(event) => setFullName(event.target.value)}
          />
          <RoleSelect value={role} disabled={isSelf} onChange={setRole} />
        </div>
        <PermissionsField role={role} value={permissions} onChange={setPermissions} />
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={pending !== null} className="btn-primary">
            <Icon icon={Check} />
            {pending === "save" ? "جارٍ الحفظ..." : "حفظ المستخدم"}
          </button>
          <SettingsFeedback {...feedback} />
        </div>
      </form>

      <div className="border-t border-border pt-4">
        <SettingsToggle
          label={
            isSelf
              ? "الحساب نشط (لا يمكن تعطيل حسابك الحالي)"
              : pending === "toggle"
                ? "جارٍ تحديث حالة الحساب..."
                : "الحساب نشط"
          }
          checked={user.is_active}
          disabled={isSelf || pending !== null}
          onChange={toggle}
        />
      </div>

      <form className="space-y-4 border-t border-border pt-5" onSubmit={resetPassword} noValidate>
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <div className="min-w-0 flex-1 md:max-w-sm">
            <SetupField
              label="كلمة مرور جديدة"
              type="password"
              dir="ltr"
              autoComplete="new-password"
              hint={PASSWORD_HINT}
              value={password}
              error={passwordError ?? undefined}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <button type="submit" disabled={pending !== null} className="btn-secondary md:mt-7">
            <Icon icon={KeyRound} />
            {pending === "password" ? "جارٍ التغيير..." : "إعادة تعيين كلمة المرور"}
          </button>
        </div>
        <SettingsFeedback {...passwordFeedback} />
      </form>
    </div>
  );
}

function AddUserForm({ onAdded }: { onAdded: () => Promise<void> }) {
  const [values, setValues] = useState<NewUser>(EMPTY_USER);
  const [role, setRole] = useState<UserRole>("cashier");
  const [permissions, setPermissions] = useState<PosPermissions>(DEFAULT_CASHIER_PERMISSIONS);
  const [errors, setErrors] = useState<FieldErrors<keyof NewUser>>({});
  const [feedback, setFeedback] = useState<Feedback>({});
  const { pending, run } = useMutationLock();

  function field(key: keyof NewUser) {
    return {
      value: values[key],
      error: errors[key],
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        setValues((current) => ({ ...current, [key]: event.target.value }));
        setErrors((current) => ({ ...current, [key]: undefined }));
      },
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checks = {
      fullName: validateFullName(values.fullName),
      username: validateUsername(values.username),
      password: validatePassword(values.password),
    };
    const found = Object.fromEntries(Object.entries(checks).filter(([, message]) => message));
    setErrors(found);
    setFeedback({});
    if (hasErrors(found)) {
      return;
    }

    void run("add", async () => {
      const result = await createPosUserLocalFirst(createClient(), { ...values, role, permissions });
      if (!result.ok) {
        setFeedback({ error: result.error });
        return;
      }
      setValues(EMPTY_USER);
      setRole("cashier");
      setPermissions(DEFAULT_CASHIER_PERMISSIONS);
      setFeedback({ success: result.pending ? "حُفظ المستخدم على الجهاز وسيُرسل عند الاتصال." : "تمت إضافة المستخدم." });
      await onAdded();
    });
  }

  return (
    <SettingsSection title="إضافة مستخدم">
      <form className="space-y-6" onSubmit={submit} noValidate>
        <div className="grid gap-5 md:grid-cols-2">
          <SetupField label="الاسم الكامل" autoComplete="off" {...field("fullName")} />
          <SetupField
            label="اسم المستخدم"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            {...field("username")}
          />
          <SetupField
            label="كلمة المرور"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            hint={PASSWORD_HINT}
            {...field("password")}
          />
          <RoleSelect value={role} onChange={setRole} />
        </div>
        <PermissionsField role={role} value={permissions} onChange={setPermissions} />
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={pending !== null} className="btn-primary">
            <Icon icon={UserPlus} />
            {pending ? "جارٍ الإضافة..." : "إضافة المستخدم"}
          </button>
          <SettingsFeedback {...feedback} />
        </div>
      </form>
    </SettingsSection>
  );
}

function formatLastLogin(value: string | null): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return "لم يسجّل الدخول بعد";
  }
  return `آخر دخول ${date.toLocaleDateString("ar-LY-u-nu-latn", { dateStyle: "medium" })}`;
}

export function UsersSettingsPanel({ actorId }: { actorId: string }) {
  const [users, setUsers] = useState<StoreUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    if (!isOnline()) {
      const saved = await readMirroredPosUsers();
      if (saved.length > 0) {
        setUsers((current) => current ?? saved);
      }
    }
    const result = await syncPosUsers(createClient());
    if (result.ok) {
      setUsers(result.users);
      setError(null);
      return;
    }
    const mirrored = await readMirroredPosUsers();
    setUsers((current) => current ?? (mirrored.length > 0 ? mirrored : null));
    setError(result.error);
  }, []);

  async function refreshNow() {
    setRefreshing(true);
    try {
      await ensureOnline();
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    function onFocus() {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  const afterChange = useCallback(async () => {
    await refresh();
    await afterSuccessfulMutation("update_settings");
  }, [refresh]);

  useDomainSync(["profiles"], refresh);

  return (
    <div className="space-y-6">
      <SettingsSection
        title="المستخدمون والصلاحيات"
        flush
        action={
          <button type="button" disabled={refreshing} onClick={() => void refreshNow()} className="btn-secondary">
            <Icon icon={RotateCw} />
            {refreshing ? "جارٍ التحديث..." : "تحديث القائمة"}
          </button>
        }
      >
        {error ? (
          <div className="space-y-2 px-5 py-6 sm:px-6">
            <SettingsFeedback error={error} />
            {users ? <p className="text-muted">تُعرض آخر قائمة محفوظة على هذا الجهاز.</p> : null}
          </div>
        ) : null}
        {users === null ? (
          error ? null : (
            <p role="status" className="px-6 py-12 text-center text-muted">
              جارٍ تحميل المستخدمين...
            </p>
          )
        ) : users.length === 0 ? (
          <p className="px-6 py-12 text-center text-muted">لا يوجد مستخدمون بعد.</p>
        ) : (
          <ul className="divide-y divide-border">
            {users.map((user) => {
              const isEditing = editingId === user.id;
              const granted = PERMISSION_KEYS.filter((key) => user.permissions[key]).length;
              return (
                <li key={user.id}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4 sm:px-6">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-medium break-words">
                        {user.full_name || user.username}
                        {user.id === actorId ? <span className="ms-2 font-normal text-muted">(أنت)</span> : null}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-muted">
                        <bdi>{user.username}</bdi>
                        <span>{user.role === "admin" ? "مدير" : "كاشير"}</span>
                        <span className={user.is_active ? undefined : "font-medium text-foreground"}>
                          {user.is_active ? "نشط" : "معطّل"}
                        </span>
                        {user.role === "cashier" ? (
                          <span className="tabular-nums">
                            الصلاحيات {granted} من {PERMISSION_KEYS.length}
                          </span>
                        ) : null}
                        <span>{formatLastLogin(user.last_login_at)}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-expanded={isEditing}
                      aria-label={`${isEditing ? "إخفاء" : "تعديل"} ${user.username}`}
                      onClick={() => setEditingId(isEditing ? null : user.id)}
                      className="btn-ghost"
                    >
                      <Icon icon={isEditing ? ChevronUp : Pencil} size="sm" />
                      {isEditing ? "إخفاء" : "تعديل"}
                    </button>
                  </div>
                  {isEditing ? <UserEditor user={user} actorId={actorId} onSaved={afterChange} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsSection>

      <AddUserForm onAdded={afterChange} />
    </div>
  );
}
