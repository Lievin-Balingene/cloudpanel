import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Focus, RefreshCw } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { apiRequest } from "@/lib/api";

interface TerminalAccess {
  allowed: boolean;
  reason: string;
  home_directory: string;
  username: string;
  mode?: "root" | "jail";
  ws_ticket?: string;
  ws_ticket_expires_in?: number;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    return true;
  }
}

/** Extrait tout le buffer scrollback + viewport du terminal xterm. */
function readTerminalBuffer(term: Terminal): string {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i += 1) {
    const line = buffer.getLine(i);
    if (!line) continue;
    lines.push(line.translateToString(true));
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return lines.join("\n");
}

export function WebTerminalManager({
  title,
  variant = "client",
}: {
  title: string;
  /** WHM admin = root ; client/revendeur = jail */
  variant?: "whm" | "client";
}) {
  const [session, setSession] = useState(0);
  const {
    data: access,
    isLoading,
    isError,
    error: queryError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["terminal-access", variant, session],
    queryFn: () => apiRequest<TerminalAccess>("/core/terminal/access/"),
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });

  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("Initialisation…");
  const [copied, setCopied] = useState(false);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const terminalHostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const intentionalCloseRef = useRef(false);

  const isRoot = variant === "whm" || access?.mode === "root";

  const wsUrl = useMemo(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${window.location.host}/ws/terminal/`;
  }, []);

  const reconnect = useCallback(() => {
    intentionalCloseRef.current = true;
    try {
      wsRef.current?.close();
    } catch {
      // noop
    }
    setSession((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!access?.allowed || !access.ws_ticket || !terminalHostRef.current) return;

    const host = terminalHostRef.current;
    host.innerHTML = "";

    const term = new Terminal({
      convertEol: true,
      cursorBlink: true,
      cursorStyle: "block",
      disableStdin: false,
      allowProposedApi: true,
      fontFamily: "Consolas, 'Courier New', ui-monospace, monospace",
      fontSize: 14,
      lineHeight: 1.2,
      scrollback: 5000,
      theme: {
        background: "#111111",
        foreground: "#f0f0f0",
        cursor: "#f0f0f0",
        selectionBackground: "#444444",
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);
    fitAddon.fit();
    term.focus();
    terminalRef.current = term;
    fitAddonRef.current = fitAddon;
    setStatus("Connexion…");
    intentionalCloseRef.current = false;

    const qs = `?ticket=${encodeURIComponent(access.ws_ticket)}`;
    const ws = new WebSocket(`${wsUrl}${qs}`);
    wsRef.current = ws;
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let dataDisposable: { dispose: () => void } | null = null;
    let pingTimer: number | null = null;

    const sendResize = () => {
      if (disposed || ws.readyState !== WebSocket.OPEN) return;
      try {
        fitAddon.fit();
      } catch {
        // ignore fit races during unmount
      }
      ws.send(
        JSON.stringify({
          type: "resize",
          cols: term.cols,
          rows: term.rows,
        }),
      );
    };

    dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    });

    ws.onopen = () => {
      if (disposed) return;
      setConnected(true);
      setStatus(isRoot ? "Connecté — root (WHM)" : "Connecté — jail client");
      term.clear();
      if (isRoot) {
        term.writeln("\x1b[1;33m[Vzone Panel WHM Terminal — shell root]\x1b[0m\r\n");
      } else {
        term.writeln(
          `\x1b[1;36m[Vzone Panel Terminal jailé — ${access?.username || "user"}]\x1b[0m\r\n`,
        );
      }
      sendResize();
      window.setTimeout(() => {
        sendResize();
        term.focus();
      }, 50);
      pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 25_000);
    };

    ws.onmessage = (evt) => {
      if (disposed) return;
      const data = String(evt.data || "");
      if (!data) return;
      term.write(data);
    };

    ws.onclose = (evt) => {
      if (disposed) return;
      setConnected(false);
      setStatus("Déconnecté");
      if (intentionalCloseRef.current) return;
      const why =
        evt.code === 4401
          ? "auth refusée (ticket) — cliquez Reconnecter"
          : evt.code === 4403
            ? isRoot
              ? "terminal admin désactivé (VZONE_TERMINAL_ALLOW_ADMIN)"
              : "accès SSH non autorisé (package)"
            : evt.code === 4500
              ? "shell indisponible (sudo / compte OS)"
              : evt.code === 1006
                ? "connexion coupée (API redémarrée ou réseau) — Reconnecter"
                : `code ${evt.code}`;
      term.writeln(`\r\n\x1b[1;31m[session fermée — ${why}]\x1b[0m`);
    };

    ws.onerror = () => {
      if (disposed) return;
      setConnected(false);
      setStatus("Erreur de connexion");
      term.writeln("\r\n\x1b[1;31m[erreur WebSocket — vérifiez le réseau / Origin]\x1b[0m");
    };

    resizeObserver = new ResizeObserver(() => sendResize());
    resizeObserver.observe(host);
    window.addEventListener("resize", sendResize);

    return () => {
      disposed = true;
      intentionalCloseRef.current = true;
      if (pingTimer != null) window.clearInterval(pingTimer);
      window.removeEventListener("resize", sendResize);
      if (resizeObserver) resizeObserver.disconnect();
      if (dataDisposable) dataDisposable.dispose();
      try {
        ws.close();
      } catch {
        // noop
      }
      wsRef.current = null;
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      setConnected(false);
    };
  }, [access?.allowed, access?.ws_ticket, access?.username, wsUrl, isRoot, session]);

  function focusTerminal() {
    terminalRef.current?.focus();
  }

  async function copyAll() {
    const term = terminalRef.current;
    if (!term) return;
    const text = readTerminalBuffer(term);
    if (!text.trim()) {
      setStatus("Rien à copier (terminal vide)");
      return;
    }
    await copyText(text);
    setCopied(true);
    setStatus(`Copié · ${text.split("\n").length} ligne(s)`);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const displayUser = isRoot ? "root" : access?.username || "compte";
  const subtitle = isRoot
    ? "Shell root interactif (WHM) — saisie clavier directe."
    : `Prompt vzone@${displayUser} — saisie clavier directe (jail du compte).`;

  return (
    <div className="space-y-3 animate-fade-up">
      <div className="vz-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cp-border bg-cp-header px-4 py-2 text-white">
          <div>
            <h1 className="text-sm font-semibold uppercase tracking-wide">{title}</h1>
            <p className="text-[11px] text-white/80">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-white/90">
            {access?.username || isRoot ? (
              <>
                {isRoot ? "root" : `vzone@${access?.username}`}
                <span className="mx-1 opacity-50">·</span>
                {connected ? "en ligne" : "hors ligne"}
              </>
            ) : null}
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded border border-white/30 px-2 py-0.5 text-[11px] hover:bg-white/10"
              onClick={() => reconnect()}
              disabled={isFetching}
              title="Nouveau ticket + reconnexion"
            >
              <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
              Reconnecter
            </button>
          </div>
        </div>

        {isLoading && (
          <p className="px-4 py-3 text-sm text-cp-muted">
            {isRoot ? "Ouverture du terminal root…" : "Vérification des droits SSH…"}
          </p>
        )}

        {isError && (
          <div className="m-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-cp-danger">
            Impossible de joindre l’API terminal :{" "}
            {queryError instanceof Error ? queryError.message : "erreur réseau"}.{" "}
            <button type="button" className="underline" onClick={() => void refetch()}>
              Réessayer
            </button>
          </div>
        )}

        {!isLoading && !isError && access && !access.allowed && (
          <div className="m-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Accès refusé :{" "}
            {access.reason ||
              (isRoot
                ? "Terminal admin désactivé (VZONE_TERMINAL_ALLOW_ADMIN)."
                : "Votre package n'autorise pas SSH.")}
          </div>
        )}

        {access?.allowed && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cp-border bg-cp-canvas px-3 py-1.5 text-xs text-cp-muted">
              <span>
                Home: <strong className="text-cp-text">{access.home_directory}</strong>
                <span className="mx-1">·</span>
                {status}
              </span>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  className="vz-btn-ghost !px-2 !py-1 text-xs"
                  onClick={() => void copyAll()}
                  title="Copier tout le contenu du terminal"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? "Copié" : "Tout copier"}
                </button>
                <button
                  type="button"
                  className="vz-btn-ghost !px-2 !py-1 text-xs"
                  onClick={focusTerminal}
                >
                  <Focus className="h-3.5 w-3.5" />
                  Focus
                </button>
              </div>
            </div>
            <div
              ref={terminalHostRef}
              className="vzone-xterm-host h-[68vh] w-full cursor-text bg-[#111111] p-2 outline-none"
              onClick={focusTerminal}
              onMouseDown={focusTerminal}
              role="application"
              aria-label={isRoot ? "Terminal WHM root" : "Terminal SSH jailé"}
              tabIndex={0}
            />
          </>
        )}
      </div>
    </div>
  );
}
