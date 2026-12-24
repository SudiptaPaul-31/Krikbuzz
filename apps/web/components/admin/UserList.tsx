'use client';
// Admin user moderation (AUTHENTICATION.md §8.3, API §4.11 version 1.1): search accounts by email
// or name, page through them newest first, delete a fan. Admins and yourself can't be deleted;
// the server enforces that, and the buttons simply aren't offered.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { signOut, type Session } from '@/lib/session';
import { Icon } from '../ui/Icon';

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string;
}

const PAGE = 20;
const inputClass =
  'h-12 w-full rounded-control border border-hairline bg-surface-2 px-3 text-ink focus:border-accent focus:outline-none';
const secondary =
  'type-title h-12 rounded-control border border-hairline px-5 text-ink hover:bg-surface-2 active:scale-[0.98] disabled:text-muted';

const joined = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function UserList({ session }: { session: Session }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      setBusy(true);
      const params = new URLSearchParams({ limit: String(PAGE) });
      if (search) params.set('query', search);
      if (after) params.set('cursor', after);
      const r = await api<{ users: AdminUser[]; nextCursor: string | null }>(
        `/api/admin/users?${params.toString()}`,
        { token: session.token },
      );
      setBusy(false);
      if (r.ok) {
        setUsers((prev) => (after && prev ? [...prev, ...r.data.users] : r.data.users));
        setCursor(r.data.nextCursor);
      } else if (r.status === 401) signOut();
      else setMessage(r.message);
    },
    [search, session.token],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setSearch(query.trim());
  };

  const remove = async (u: AdminUser) => {
    if (!window.confirm(`Delete ${u.name} (${u.email})? This cannot be undone.`)) return;
    setBusy(true);
    const r = await api<null>(`/api/admin/users/${u.id}`, {
      method: 'DELETE',
      token: session.token,
    });
    setBusy(false);
    if (r.ok || r.status === 404) {
      setUsers((prev) => prev?.filter((x) => x.id !== u.id) ?? null);
      setMessage(`Deleted ${u.name}.`);
    } else if (r.status === 401) signOut();
    else setMessage(r.message);
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="admin-users">
      <h2 id="admin-users" className="type-title flex items-center gap-2">
        <Icon name="users" className="text-muted" />
        Users
      </h2>
      <form role="search" onSubmit={submit} className="flex gap-2">
        <label htmlFor="user-search" className="sr-only">
          Search by email or name
        </label>
        <input
          id="user-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Email or name starts with…"
          className={inputClass}
        />
        <button type="submit" className={secondary} disabled={busy}>
          Search
        </button>
      </form>
      <p className="type-small text-muted" aria-live="polite">
        {message}
      </p>
      {users === null ? (
        <p className="type-small text-muted">Loading users…</p>
      ) : users.length === 0 ? (
        <p className="type-small text-muted">No users match.</p>
      ) : (
        <ul aria-label="Users" className="flex flex-col divide-y divide-hairline">
          {users.map((u) => (
            <li key={u.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate">
                  {u.name}
                  {u.role === 'admin' ? (
                    <span className="type-small text-muted"> · admin</span>
                  ) : null}
                </p>
                <p className="type-small truncate text-muted">
                  {u.email} · joined {joined(u.createdAt)}
                </p>
              </div>
              {u.role === 'fan' && u.id !== session.user.id ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(u)}
                  aria-label={`Delete ${u.name}`}
                  className="type-small h-11 shrink-0 rounded-control border border-wicket px-3 text-ink hover:bg-surface-2 disabled:text-muted"
                >
                  Delete
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {cursor ? (
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => void load(cursor)}
        >
          Load more
        </button>
      ) : null}
    </section>
  );
}
