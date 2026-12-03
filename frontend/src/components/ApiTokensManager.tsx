import { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError, apiRequest } from "@/lib/api";

type ApiFunc = { name: string; kind: "whm" | "uapi"; summary: string; params: string[] };

type TokenStatus = "active" | "suspended" | "expired" | "revoked";

type ApiTokenRow = {
  id: number;
  name: string;
  prefix: string;
  audience: "uapi" | "whm" | "both";
  scopes: string[];
  ip_allowlist: string;
  expires_at: string | null;
  last_used_at: string | null;
  last_used_ip: string | null;
  created_at: string | null;
  revoked: boolean;
  suspended: boolean;
  status: TokenStatus;
  active: boolean;
  token?: string;
};

const AUDIENCE: Record<string, string> = {
  uapi: "Compte (UAPI)",
  whm: "WHM",
  both: "WHM + compte",
};

const STATUS: Record<TokenStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  suspended: { label: "Suspendue", className: "bg-amber-50 text-amber-900 ring-amber-200" },
  expired: { label: "Expirée", className: "bg-slate-100 text-slate-600 ring-slate-200" },
  revoked: { label: "Révoquée", className: "bg-red-50 text-red-800 ring-red-200" },
};

const PRESETS = [
  { id: "never", label: "Jamais" },
  { id: "30", label: "30 jours" },
  { id: "90", label: "90 jours" },
  { id: "365", label: "1 an" },
  { id: "date", label: "Date précise" },
] as const;

function formatWhen(value: string | null) {
  if (!value) return "Jamais";
  return new Date(value).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function asList<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)) {
    return (payload as { data: T[] }).data;
  }
  return [];
}

function asToken(payload: unknown): ApiTokenRow | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as ApiTokenRow & { data?: ApiTokenRow };
  if (typeof row.id === "number") return row;
  if (row.data && typeof row.data.id === "number") return row.data;
  return null;
}

function todayIso() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function ApiTokensManager({
  title,
  allowWhm,
}: {
  title: string;
  allowWhm: boolean;
}) {
  const qc = useQueryClient();
  const tokens = useQuery({
    queryKey: ["api-tokens"],
    queryFn: () => apiRequest<ApiTokenRow[]>("/api-tokens/"),
  });
  const catalog = useQuery({
    queryKey: ["api-token-catalog"],
    queryFn: () => apiRequest<ApiFunc[]>("/api-tokens/catalog/"),
  });
  const [name, setName] = useState("");
  const [audience, setAudience] = useState<"uapi" | "whm" | "both">(allowWhm ? "both" : "uapi");
  const [preset, setPreset] = useState<(typeof PRESETS)[number]["id"]>("never");
  const [date, setDate] = useState("");
  const [ips, setIps] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [allScopes, setAllScopes] = useState(true);
  const [scopeQuery, setScopeQuery] = useState("");
  const [pending, setPending] = useState<ApiTokenRow | null>(null);
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editDate, setEditDate] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [seen, setSeen] = useState<ApiTokenRow[]>([]);

  function remember(row: ApiTokenRow) {
    setSeen((current) => [row, ...current.filter((item) => item.id !== row.id)]);
  }

  const create = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        name,
        audience,
        scopes: allScopes ? ["*"] : picked,
        ip_allowlist: ips,
      };
      if (preset === "date") body.expires_at = date;
      else if (preset !== "never") body.expires_in_days = Number(preset);
      return apiRequest<ApiTokenRow>("/api-tokens/", {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
    onSuccess: (res) => {
      const row = asToken(res);
      if (!row?.token) {
        if (row?.id) {
          void apiRequest(`/api-tokens/${row.id}/?permanent=1`, { method: "DELETE" });
        }
        setError("La clé n’a pas pu être affichée. La création a été annulée. Réessayez.");
        return;
      }
      setPending(row);
      setCopied(false);
      setError(null);
    },
    onError: (err: Error) => {
      const payload = err instanceof ApiClientError ? err.payload : null;
      const row = asToken(payload && typeof payload === "object" ? (payload as { data?: unknown }).data : null);
      if (row) {
        remember(row);
        setError(
          "Ce nom est déjà utilisé. La clé est affichée à droite. Son secret ne peut plus être relu : révoquez-la, puis générez-en une nouvelle.",
        );
      } else {
        setError(err.message);
      }
      qc.invalidateQueries({ queryKey: ["api-tokens"] });
    },
  });

  const patch = useMutation({
    mutationFn: (payload: { id: number; body: Record<string, unknown> }) =>
      apiRequest(`/api-tokens/${payload.id}/`, {
        method: "PATCH",
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setEditing(null);
      setError(null);
      qc.invalidateQueries({ queryKey: ["api-tokens"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const revoke = useMutation({
    mutationFn: (id: number) => apiRequest(`/api-tokens/${id}/`, { method: "DELETE" }),
    onSuccess: () => {
      setConfirmRevoke(null);
      qc.invalidateQueries({ queryKey: ["api-tokens"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const remove = useMutation({
    mutationFn: (id: number) => apiRequest(`/api-tokens/${id}/?permanent=1`, { method: "DELETE" }),
    onSuccess: (_res, id) => {
      setConfirmDelete(null);
      setSeen((current) => current.filter((row) => row.id !== id));
      qc.setQueryData(["api-tokens"], (current) => asList<ApiTokenRow>(current).filter((row) => row.id !== id));
      qc.invalidateQueries({ queryKey: ["api-tokens"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const funcs = useMemo(() => {
    const q = scopeQuery.trim().toLowerCase();
    return asList<ApiFunc>(catalog.data).filter((fn) => {
      if (audience !== "both" && fn.kind !== audience) return false;
      if (!q) return true;
      return `${fn.name} ${fn.summary}`.toLowerCase().includes(q);
    });
  }, [catalog.data, audience, scopeQuery]);

  const rows = useMemo(() => {
    const merged = [...seen];
    for (const row of asList<ApiTokenRow>(tokens.data)) {
      if (!merged.some((item) => item.id === row.id)) merged.push(row);
    }
    return merged.filter((row) => row.id !== pending?.id);
  }, [seen, tokens.data, pending]);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://panneau.example";

  function onCreate(e: FormEvent) {
    e.preventDefault();
    if (preset === "date" && !date) {
      setError("Choisissez une date d’expiration.");
      return;
    }
    if (!allScopes && picked.length === 0) {
      setError("Choisissez au moins une fonction, ou cochez « Toutes les fonctions ».");
      return;
    }
    create.mutate();
  }

  async function copySecret() {
    if (!pending?.token) return false;
    const field = document.getElementById("api-key-secret");
    if (field instanceof HTMLTextAreaElement) {
      field.focus();
      field.select();
    }
    try {
      await navigator.clipboard.writeText(pending.token);
      setCopied(true);
      return true;
    } catch {
      try {
        const ok = document.execCommand("copy");
        setCopied(ok);
        return ok;
      } catch {
        setCopied(false);
        return false;
      }
    }
  }

  function confirmCreate() {
    if (!pending || !copied) return;
    const row = { ...pending };
    delete row.token;
    remember(row);
    setPending(null);
    setName("");
    setCopied(false);
    qc.invalidateQueries({ queryKey: ["api-tokens"] });
  }

  async function cancelCreate() {
    if (!pending || cancelling) return;
    setCancelling(true);
    try {
      await apiRequest(`/api-tokens/${pending.id}/?permanent=1`, { method: "DELETE" });
      setSeen((current) => current.filter((row) => row.id !== pending.id));
      setPending(null);
      setCopied(false);
      qc.invalidateQueries({ queryKey: ["api-tokens"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Annulation impossible.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="whm-page-head">
        <div className="whm-page-head-bar">
          <h1 className="text-sm font-semibold uppercase tracking-wide">{title}</h1>
          <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-white/80">
            Une clé appelle le panneau à votre place. À la création, une fenêtre affiche le secret : copiez-le, puis
            confirmez. Annuler supprime la clé. Vous pouvez ensuite la suspendre, la réactiver, la révoquer ou la supprimer.
          </p>
        </div>
      </div>

      {pending?.token && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div
            className="relative z-10 w-full max-w-lg rounded-t-[14px] border border-cp-border bg-white p-4 shadow-xl sm:rounded-[10px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="api-key-dialog-title"
          >
            <h2 id="api-key-dialog-title" className="text-base font-semibold text-cp-text">
              Copiez la clé « {pending.name} »
            </h2>
            <p className="mt-1 text-sm text-cp-muted">
              Elle ne sera plus affichée. Copiez-la, puis confirmez la création. Annuler supprime cette clé.
            </p>
            <textarea
              id="api-key-secret"
              className="mt-3 w-full resize-none rounded-md border border-amber-300 bg-amber-50 px-3 py-2 font-mono text-xs text-amber-950"
              readOnly
              rows={3}
              value={pending.token}
              onFocus={(event) => event.currentTarget.select()}
            />
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button type="button" className="vz-btn-ghost" disabled={cancelling} onClick={() => void cancelCreate()}>
                {cancelling ? "Annulation…" : "Annuler"}
              </button>
              <button type="button" className="vz-btn-ghost" onClick={() => void copySecret()}>
                {copied ? "Clé copiée" : "Copier la clé"}
              </button>
              <button type="button" className="vz-btn-primary" disabled={!copied || cancelling} onClick={confirmCreate}>
                Confirmer la création
              </button>
            </div>
          </div>
        </div>
      )}
      {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <form onSubmit={onCreate} className="space-y-3 rounded-lg border border-cp-line bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-cp-text">Nouvelle clé</h2>
          <label className="block text-xs font-medium text-cp-text">
            Nom
            <input
              className="vz-input mt-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={80}
              placeholder="Production, script facturation…"
            />
          </label>
          <label className="block text-xs font-medium text-cp-text">
            Portée
            <select
              className="vz-input mt-1"
              value={audience}
              onChange={(e) => setAudience(e.target.value as "uapi" | "whm" | "both")}
            >
              <option value="uapi">Compte (UAPI)</option>
              {allowWhm && <option value="whm">WHM</option>}
              {allowWhm && <option value="both">WHM + compte</option>}
            </select>
          </label>
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-cp-text">Expiration</legend>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`rounded-full px-2.5 py-1 text-[11px] ring-1 ${
                    preset === item.id
                      ? "bg-[#2a4a6b] text-white ring-[#2a4a6b]"
                      : "bg-white text-cp-text ring-cp-line hover:bg-slate-50"
                  }`}
                  onClick={() => setPreset(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {preset === "date" && (
              <input
                className="vz-input"
                type="date"
                min={todayIso()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            )}
            <p className="text-[11px] text-cp-muted">
              Une date précise reste valable jusqu’à la fin de cette journée (UTC).
            </p>
          </fieldset>
          <label className="block text-xs font-medium text-cp-text">
            IP autorisées
            <input
              className="vz-input mt-1"
              value={ips}
              onChange={(e) => setIps(e.target.value)}
              placeholder="Vide = toutes. Ex. 203.0.113.10, 10.0.0.0/24"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-cp-text">
            <input type="checkbox" checked={allScopes} onChange={(e) => setAllScopes(e.target.checked)} />
            Toutes les fonctions de cette portée
          </label>
          {!allScopes && (
            <div className="space-y-2">
              <input
                className="vz-input"
                value={scopeQuery}
                onChange={(e) => setScopeQuery(e.target.value)}
                placeholder="Filtrer les fonctions"
              />
              <div className="max-h-48 overflow-auto rounded border border-cp-line p-2 text-xs">
                {funcs.map((fn) => (
                  <label key={fn.name} className="flex gap-2 py-1">
                    <input
                      type="checkbox"
                      checked={picked.includes(fn.name)}
                      onChange={() =>
                        setPicked((cur) => (cur.includes(fn.name) ? cur.filter((x) => x !== fn.name) : [...cur, fn.name]))
                      }
                    />
                    <span>
                      <code>{fn.name}</code>
                      <span className="text-cp-muted"> — {fn.summary}</span>
                    </span>
                  </label>
                ))}
                {funcs.length === 0 && <p className="text-cp-muted">Aucune fonction.</p>}
              </div>
            </div>
          )}
          <button className="vz-btn-primary w-full" type="submit" disabled={create.isPending || pending !== null}>
            {create.isPending ? "Génération…" : "Générer la clé API"}
          </button>
        </form>

        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-cp-text">Clés</h2>
            <p className="text-[11px] text-cp-muted">{rows.length} / 25</p>
          </div>
          {tokens.isLoading && <p className="text-sm text-cp-muted">Chargement…</p>}
          {!tokens.isLoading && rows.length === 0 && (
            <div className="rounded-lg border border-dashed border-cp-line bg-white px-4 py-8 text-center text-sm text-cp-muted">
              Aucune clé pour l’instant. Le formulaire à gauche en crée une.
            </div>
          )}
          {rows.map((row) => {
            const badge = STATUS[row.status] || STATUS.revoked;
            const locked = row.status === "revoked";
            return (
              <article key={row.id} className="rounded-lg border border-cp-line bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-cp-text">{row.name}</h3>
                    <p className="mt-0.5 font-mono text-[11px] text-cp-muted">{row.prefix}…</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${badge.className}`}>
                    {badge.label}
                  </span>
                </div>
                <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-cp-muted">Portée</dt>
                    <dd>{AUDIENCE[row.audience] || row.audience}</dd>
                  </div>
                  <div>
                    <dt className="text-cp-muted">Expire</dt>
                    <dd>{formatWhen(row.expires_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-cp-muted">Dernier usage</dt>
                    <dd>
                      {row.last_used_at ? formatWhen(row.last_used_at) : "Jamais"}
                      {row.last_used_ip ? ` · ${row.last_used_ip}` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-cp-muted">Fonctions</dt>
                    <dd>{row.scopes.includes("*") ? "Toutes" : row.scopes.join(", ") || "—"}</dd>
                  </div>
                </dl>
                {!locked && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {row.status === "suspended" && (
                      <button
                        type="button"
                        className="vz-btn-sm vz-btn-primary"
                        disabled={patch.isPending}
                        onClick={() => patch.mutate({ id: row.id, body: { suspended: false } })}
                      >
                        Réactiver
                      </button>
                    )}
                    {row.status === "active" && (
                      <button
                        type="button"
                        className="vz-btn-sm vz-btn-ghost"
                        disabled={patch.isPending}
                        onClick={() => patch.mutate({ id: row.id, body: { suspended: true } })}
                      >
                        Suspendre
                      </button>
                    )}
                    <button
                      type="button"
                      className="vz-btn-sm vz-btn-ghost"
                      onClick={() => {
                        setEditing(editing === row.id ? null : row.id);
                        setEditDate(row.expires_at ? row.expires_at.slice(0, 10) : "");
                      }}
                    >
                      Expiration
                    </button>
                    {confirmRevoke === row.id ? (
                      <>
                        <button
                          type="button"
                          className="vz-btn-sm bg-red-700 text-white"
                          disabled={revoke.isPending}
                          onClick={() => revoke.mutate(row.id)}
                        >
                          Confirmer la révocation
                        </button>
                        <button type="button" className="vz-btn-sm vz-btn-ghost" onClick={() => setConfirmRevoke(null)}>
                          Annuler
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="vz-btn-sm border border-red-200 text-red-700"
                        onClick={() => {
                          setConfirmDelete(null);
                          setConfirmRevoke(row.id);
                        }}
                      >
                        Révoquer
                      </button>
                    )}
                    {confirmDelete === row.id ? (
                      <>
                        <button
                          type="button"
                          className="vz-btn-sm bg-red-700 text-white"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(row.id)}
                        >
                          Confirmer la suppression
                        </button>
                        <button type="button" className="vz-btn-sm vz-btn-ghost" onClick={() => setConfirmDelete(null)}>
                          Annuler
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="vz-btn-sm border border-red-200 text-red-700"
                        onClick={() => {
                          setConfirmRevoke(null);
                          setConfirmDelete(row.id);
                        }}
                      >
                        Supprimer
                      </button>
                    )}
                  </div>
                )}
                {locked && (
                  <div className="mt-3">
                    {confirmDelete === row.id ? (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="vz-btn-sm bg-red-700 text-white"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(row.id)}
                        >
                          Confirmer la suppression
                        </button>
                        <button type="button" className="vz-btn-sm vz-btn-ghost" onClick={() => setConfirmDelete(null)}>
                          Annuler
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="vz-btn-sm border border-red-200 text-red-700"
                        onClick={() => setConfirmDelete(row.id)}
                      >
                        Supprimer
                      </button>
                    )}
                  </div>
                )}
                {editing === row.id && !locked && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3">
                    <label className="text-[11px] text-cp-muted">
                      Valable jusqu’au
                      <input
                        className="vz-input mt-1"
                        type="date"
                        min={todayIso()}
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="vz-btn-sm vz-btn-primary"
                      disabled={!editDate || patch.isPending}
                      onClick={() => patch.mutate({ id: row.id, body: { expires_at: editDate } })}
                    >
                      Enregistrer
                    </button>
                    <button
                      type="button"
                      className="vz-btn-sm vz-btn-ghost"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: row.id, body: { expires_at: null } })}
                    >
                      Sans expiration
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>

      <details className="rounded-lg border border-cp-line bg-white p-4 text-sm">
        <summary className="cursor-pointer text-sm font-semibold">Comment appeler l’API</summary>
        <pre className="mt-3 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{`curl -H "Authorization: whm UTILISATEUR:CLE" \\
  ${origin}/api/json-api/listaccts

curl -H "Authorization: cpanel UTILISATEUR:CLE" \\
  ${origin}/api/execute/Email/list_pops`}</pre>
        <p className="mt-2 text-xs text-cp-muted">
          {funcs.length > 0 ? `${asList<ApiFunc>(catalog.data).length} fonctions.` : "Le catalogue se charge avec la page."} Une
          clé suspendue ou expirée répond 401.
        </p>
      </details>
    </div>
  );
}
