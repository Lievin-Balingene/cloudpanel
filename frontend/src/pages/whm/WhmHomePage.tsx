import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRightLeft,
  Bell,
  Check,
  Copy,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Mail,
  MemoryStick,
  Package,
  Server,
  Shield,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { apiRequest } from "@/lib/api";
import type { DashboardOverview } from "@/types";
import { formatBytes } from "@/lib/format";
import { useLiveHostMetrics } from "@/lib/liveMetrics";
import { usePanelI18n, usePanelTweaks } from "@/lib/panelTweaks";
import { useState } from "react";

type HubLink = { to: string; label: string };
type HubSection = { title: string; icon: LucideIcon; links: HubLink[] };

const hubs: HubSection[] = [
  {
    title: "Account Information",
    icon: Users,
    links: [
      { to: "/whm/accounts", label: "List Accounts" },
      { to: "/whm/domains", label: "Domains" },
      { to: "/whm/resources", label: "Monitoring serveur" },
    ],
  },
  {
    title: "Account Functions",
    icon: UserPlus,
    links: [
      { to: "/whm/accounts/create", label: "Create a New Account" },
      { to: "/whm/accounts", label: "Modify / Suspend" },
      { to: "/whm/resellers", label: "Reseller Privileges" },
      { to: "/whm/transfer", label: "Transfer Tool" },
    ],
  },
  {
    title: "Packages",
    icon: Package,
    links: [
      { to: "/whm/packages/create", label: "Add a Package" },
      { to: "/whm/packages", label: "List Packages" },
      { to: "/whm/pulse", label: "Limites des comptes" },
      { to: "/whm/local", label: "Contexte local" },
    ],
  },
  {
    title: "DNS Functions",
    icon: Globe,
    links: [{ to: "/whm/dns", label: "DNS Zone Manager" }],
  },
  {
    title: "Server Configuration",
    icon: Server,
    links: [
      { to: "/whm/server-setup", label: "Basic Setup" },
      { to: "/whm/tweak-settings", label: "Tweak Settings" },
      { to: "/whm/panel-update", label: "Update Preferences" },
      { to: "/whm/cron", label: "Cron Jobs" },
      { to: "/whm/repairs", label: "Réparations" },
    ],
  },
  {
    title: "IP Functions",
    icon: Globe,
    links: [
      { to: "/whm/ip-functions", label: "IP Usage / Change / Deny" },
    ],
  },
  {
    title: "AI Operations",
    icon: Activity,
    links: [
      { to: "/whm/ai-ops", label: "AI Assistant / Command Approval" },
    ],
  },
  {
    title: "Service Configuration",
    icon: Mail,
    links: [
      { to: "/whm/email", label: "Email" },
      { to: "/whm/databases", label: "Databases" },
      { to: "/whm/ftp", label: "FTP" },
      { to: "/whm/ols", label: "OpenLiteSpeed" },
    ],
  },
  {
    title: "Software",
    icon: Database,
    links: [
      { to: "/whm/php", label: "MultiPHP" },
      { to: "/whm/wordpress", label: "WordPress" },
      { to: "/whm/python", label: "Python" },
      { to: "/whm/node", label: "Node.js" },
      { to: "/whm/git", label: "Git" },
      { to: "/whm/docker", label: "Docker" },
    ],
  },
  {
    title: "Security Center",
    icon: Shield,
    links: [
      { to: "/whm/security", label: "Security Policy" },
      { to: "/whm/smtp-restrictions", label: "SMTP Restrictions" },
      { to: "/whm/firewall", label: "Firewall & Fail2Ban" },
      { to: "/whm/account-security", label: "Two-Factor Auth" },
      { to: "/whm/api", label: "Générer une clé API" },
      { to: "/whm/domains", label: "SSL / TLS" },
    ],
  },
  {
    title: "Backup & Transfers",
    icon: HardDrive,
    links: [
      { to: "/whm/backups", label: "Backup / Restore" },
      { to: "/whm/transfer", label: "Transfer Tool" },
    ],
  },
  {
    title: "Server Status",
    icon: Activity,
    links: [
      { to: "/whm/resources", label: "Monitoring serveur" },
      { to: "/whm/monitoring", label: "Alertes" },
      { to: "/whm/terminal", label: "Terminal" },
    ],
  },
];

const quick = [
  { to: "/whm/api", label: "Générer une clé API", icon: KeyRound },
  { to: "/whm/accounts", label: "List Accounts", icon: Users },
  { to: "/whm/accounts/create", label: "Create Account", icon: UserPlus },
  { to: "/whm/packages", label: "Packages", icon: Package },
  { to: "/whm/dns", label: "DNS", icon: Globe },
  { to: "/whm/ip-functions", label: "IP Functions", icon: Server },
  { to: "/whm/ai-ops", label: "AI Ops", icon: Activity },
  { to: "/whm/tweak-settings", label: "Tweaks", icon: KeyRound },
  { to: "/whm/resources", label: "Monitoring", icon: Activity },
  { to: "/whm/monitoring", label: "Alertes", icon: Bell },
  { to: "/whm/security", label: "Security", icon: KeyRound },
  { to: "/whm/transfer", label: "Transfers", icon: ArrowRightLeft },
  { to: "/whm/backups", label: "Backups", icon: HardDrive },
];

function tone(percent: number | undefined): "ok" | "warn" | "bad" | "idle" {
  if (percent == null || Number.isNaN(percent)) return "idle";
  if (percent >= 90) return "bad";
  if (percent >= 70) return "warn";
  return "ok";
}

const toneDot: Record<string, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-400",
  bad: "bg-rose-500",
  idle: "bg-slate-300",
};

const toneBar: Record<string, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-400",
  bad: "bg-rose-500",
  idle: "bg-slate-300",
};

function loadTrend(load: number[] | null | undefined): { label: string; up: boolean | null } {
  if (!load || load.length < 2) return { label: "En attente…", up: null };
  const [a, b] = load;
  if (typeof a !== "number" || typeof b !== "number") return { label: "—", up: null };
  if (a > b + 0.3) return { label: "Charge en hausse", up: true };
  if (a < b - 0.3) return { label: "Charge en baisse", up: false };
  return { label: "Charge stable", up: null };
}

function MetricRow({
  icon: Icon,
  label,
  percent,
  hint,
}: {
  icon: typeof Cpu;
  label: string;
  percent?: number;
  hint?: string;
}) {
  const t = tone(percent);
  const pct = typeof percent === "number" ? Math.min(100, Math.max(0, percent)) : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] text-slate-700 dark:text-ink-100">
          <span className={`h-2 w-2 shrink-0 rounded-full ${toneDot[t]}`} />
          <Icon className="h-3.5 w-3.5 text-slate-400" />
          <span className="font-medium">{label}</span>
        </div>
        <span className="tabular-nums text-[12px] font-semibold text-slate-600 dark:text-ink-200">
          {typeof percent === "number" ? `${percent.toFixed(1)}%` : "—"}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-ink-800">
        <div
          className={`h-full rounded-full transition-all duration-500 ${toneBar[t]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {hint ? <p className="text-[11px] text-slate-400">{hint}</p> : null}
    </div>
  );
}

export function WhmHomePage() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-overview"],
    queryFn: () => apiRequest<DashboardOverview>("/dashboard/overview/"),
    refetchInterval: 45_000,
  });
  const { data: live } = useLiveHostMetrics();
  const [copied, setCopied] = useState(false);
  const { tweaks } = usePanelTweaks();
  const t = usePanelI18n();
  const compact = tweaks.compact_home_buttons;

  const m = data?.metrics;
  const cpuPct = live?.cpu.percent ?? m?.cpu.percent;
  const memPct = live?.memory.percent ?? m?.memory.percent;
  const memUsed = live?.memory.used ?? m?.memory.used;
  const memTotal = live?.memory.total ?? m?.memory.total;
  const stats = data?.statistics;
  const load = live?.load_average ?? m?.load_average;
  const hostname = stats?.hostname || "—";
  const trend = loadTrend(load);

  async function copyHostname() {
    try {
      await navigator.clipboard.writeText(hostname);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }

  const quickFiltered = tweaks.show_ai_assistant
    ? quick
    : quick.filter((q) => q.to !== "/whm/ai-ops");

  return (
    <div className="animate-fade-up">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-6">
        <div className="min-w-0 space-y-4 sm:space-y-5">
          <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-gradient-to-br from-[#1e3a55] via-[#2a4a6b] to-[#345578] px-4 py-5 text-white shadow-md sm:px-5 sm:py-6 xl:hidden">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/60">
              Vzone Panel WHM
            </p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight">
              {tweaks.panel_locale === "en" ? "Admin Home" : "Accueil Admin"}
            </h1>
            <p className="mt-1 text-[13px] text-white/75">{t("homeSubtitle")}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[
                { label: "Comptes", value: data?.users_total ?? "—", to: "/whm/accounts" },
                { label: "Domaines", value: data?.domains_total ?? "—", to: "/whm/domains" },
                { label: "Packages", value: data?.packages_active ?? "—", to: "/whm/packages" },
                { label: "DNS", value: data?.dns_zones ?? "—", to: "/whm/dns" },
              ].map((card) => (
                <Link
                  key={card.label}
                  to={card.to}
                  className="rounded-xl border border-white/15 bg-white/10 px-3 py-2.5 backdrop-blur-sm transition active:bg-white/18"
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-white/60">
                    {card.label}
                  </p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums text-white">
                    {isLoading ? "…" : card.value}
                  </p>
                </Link>
              ))}
            </div>
          </div>

          <div className="hidden xl:block">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              Vzone Panel WHM
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-800 dark:text-ink-50">
              {tweaks.panel_locale === "en" ? "Vzone Panel Admin Home" : "Accueil Vzone Panel Admin"}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">{t("homeSubtitle")}</p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {quickFiltered.map((tool) => (
              <Link
                key={tool.to + tool.label}
                to={tool.to}
                className={`group flex flex-col items-start gap-2.5 rounded-2xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-50/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition active:scale-[0.98] hover:border-cp-orange/40 hover:shadow-md dark:border-ink-700 dark:from-ink-950 dark:to-ink-900 sm:flex-row sm:items-center ${
                  compact ? "p-3" : "p-3.5 sm:px-4 sm:py-4"
                }`}
              >
                <span
                  className={`flex shrink-0 items-center justify-center rounded-xl bg-orange-50 text-cp-orange dark:bg-orange-950/40 ${
                    compact ? "h-9 w-9" : "h-11 w-11"
                  }`}
                >
                  <tool.icon className={compact ? "h-4 w-4" : "h-5 w-5"} />
                </span>
                <span
                  className={`min-w-0 font-semibold leading-snug text-slate-800 group-hover:text-cp-link dark:text-ink-50 ${
                    compact ? "text-[13px]" : "text-sm sm:text-base"
                  }`}
                >
                  {tool.label}
                </span>
              </Link>
            ))}
          </div>

          <div className="hidden grid-cols-2 gap-3 sm:grid xl:grid-cols-4">
            {[
              { label: "Accounts", value: data?.users_total ?? "—", to: "/whm/accounts" },
              { label: "Domains", value: data?.domains_total ?? "—", to: "/whm/domains" },
              { label: "Packages", value: data?.packages_active ?? "—", to: "/whm/packages" },
              { label: "DNS Zones", value: data?.dns_zones ?? "—", to: "/whm/dns" },
            ].map((card) => (
              <Link
                key={card.label}
                to={card.to}
                className="rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-cp-orange/50 dark:border-ink-700 dark:bg-ink-950"
              >
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {card.label}
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-cp-orange">
                  {isLoading ? "…" : card.value}
                </p>
              </Link>
            ))}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
            {hubs.map((hub) => (
              <section
                key={hub.title}
                className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-ink-700 dark:bg-ink-950"
              >
                <div className="flex items-center gap-2 border-b border-slate-100 bg-gradient-to-r from-[#eef3f8] to-[#f7f9fc] px-3.5 py-2.5 dark:border-ink-800 dark:from-ink-900 dark:to-ink-950">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-50 text-cp-orange dark:bg-orange-950/40">
                    <hub.icon className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-semibold text-slate-800 dark:text-ink-50">{hub.title}</h2>
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-ink-800">
                  {hub.links.map((link) => (
                    <li key={hub.title + link.to + link.label}>
                      <Link
                        to={link.to}
                        className="flex min-h-11 items-center justify-between px-3.5 py-2.5 text-sm text-cp-link transition active:bg-orange-50/70 dark:active:bg-ink-900 sm:min-h-0 sm:py-2 sm:hover:bg-orange-50/60"
                      >
                        <span>{link.label}</span>
                        <span className="text-xs text-slate-400">→</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {data?.services && data.services.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-ink-700 dark:bg-ink-950">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-ink-800">
                Service Status
              </div>
              <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.services.map((svc) => (
                  <div
                    key={svc.name}
                    className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-ink-900"
                  >
                    <span className="font-medium text-slate-700 dark:text-ink-100">{svc.name}</span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold ${
                        svc.active ? "text-emerald-600" : "text-rose-600"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          svc.active ? "bg-emerald-500" : "bg-rose-500"
                        }`}
                      />
                      {svc.active ? "Running" : "Stopped"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <aside className="xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)] dark:border-ink-700 dark:bg-ink-950">
            <div className="relative overflow-hidden bg-gradient-to-br from-[#2a4a6b] via-[#345578] to-[#1e3a55] px-5 py-4 text-white">
              <div
                className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-white/10"
                aria-hidden
              />
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/70">
                Server
              </p>
              <h2 className="mt-0.5 text-xl font-semibold tracking-tight">Statistics</h2>
            </div>

            <div className="space-y-5 p-5">
              <section>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Hostname
                </p>
                <div className="mt-1.5 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-ink-900">
                  <p className="min-w-0 flex-1 break-all text-[13px] font-semibold leading-snug text-slate-800 dark:text-ink-50">
                    {isLoading ? "…" : hostname}
                  </p>
                  <button
                    type="button"
                    onClick={() => void copyHostname()}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-cp-link hover:text-cp-link dark:border-ink-600 dark:bg-ink-950"
                    title="Copier"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </section>

              <section>
                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Server Monitoring
                </p>
                <div className="space-y-3.5">
                  <MetricRow icon={Cpu} label="CPU" percent={cpuPct} />
                  <MetricRow
                    icon={MemoryStick}
                    label="Memory"
                    percent={memPct}
                    hint={
                      typeof memUsed === "number" && typeof memTotal === "number"
                        ? `${formatBytes(memUsed)} / ${formatBytes(memTotal)}`
                        : undefined
                    }
                  />
                  <MetricRow
                    icon={HardDrive}
                    label="Disk"
                    percent={m?.disk.percent}
                    hint={m ? formatBytes(m.disk.used) : undefined}
                  />
                </div>
              </section>

              <section>
                <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Load Averages
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "1 min", value: load?.[0] },
                    { label: "5 min", value: load?.[1] },
                    { label: "15 min", value: load?.[2] },
                  ].map((col) => (
                    <div
                      key={col.label}
                      className="rounded-xl border border-slate-100 bg-slate-50 px-2 py-2.5 text-center dark:border-ink-700 dark:bg-ink-900"
                    >
                      <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                        {col.label}
                      </p>
                      <p className="mt-1 font-mono text-[15px] font-semibold tabular-nums text-slate-800 dark:text-ink-50">
                        {typeof col.value === "number" ? col.value.toFixed(2) : "—"}
                      </p>
                    </div>
                  ))}
                </div>
                <p
                  className={`mt-2.5 text-xs font-medium ${
                    trend.up === true
                      ? "text-amber-600"
                      : trend.up === false
                        ? "text-emerald-600"
                        : "text-slate-500"
                  }`}
                >
                  {trend.up === true ? "↑ " : trend.up === false ? "↓ " : "→ "}
                  {trend.label}
                </p>
              </section>

              <section className="space-y-3 border-t border-slate-100 pt-4 dark:border-ink-800">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Operating System
                  </p>
                  <p className="mt-1 text-[13px] font-medium leading-snug text-slate-700 dark:text-ink-100">
                    {stats?.operating_system || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Product
                  </p>
                  <p className="mt-1 text-[13px] font-medium text-slate-700 dark:text-ink-100">
                    {stats?.product || "Vzone Panel Admin"}
                  </p>
                </div>
              </section>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
