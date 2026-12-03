"""Services de santé et métriques système."""
from __future__ import annotations

import platform
import shutil
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import psutil
from django.conf import settings
from django.db import connection
from django.utils import timezone

from vzone import __version__

_CPU_LOCK = threading.Lock()
_CPU_IDLE = 0
_CPU_TOTAL = 0
_CPU_PER: list[tuple[int, int]] = []
_CPU_PCT = 0.0
_CPU_PER_PCT: list[float] = []
_CPU_PRIMED = False
_LIVE_CACHE: dict[str, Any] | None = None
_LIVE_AT = 0.0


def _read_proc_stat() -> tuple[tuple[int, int], list[tuple[int, int]]] | None:
    path = Path("/proc/stat")
    if not path.is_file():
        return None
    total: tuple[int, int] | None = None
    per: list[tuple[int, int]] = []
    try:
        with path.open(encoding="utf-8") as fh:
            for line in fh:
                if not line.startswith("cpu"):
                    break
                parts = line.split()
                nums = [int(x) for x in parts[1:8]]
                idle = nums[3] + nums[4]
                tot = sum(nums)
                if parts[0] == "cpu":
                    total = (idle, tot)
                else:
                    per.append((idle, tot))
    except (OSError, ValueError):
        return None
    if total is None:
        return None
    return total, per


def _delta_pct(prev: tuple[int, int], cur: tuple[int, int], fallback: float) -> float:
    didle = cur[0] - prev[0]
    dtotal = cur[1] - prev[1]
    if dtotal <= 0:
        return fallback
    return max(0.0, min(100.0, (1.0 - (didle / dtotal)) * 100.0))


def instant_cpu() -> tuple[float, list[float]]:
    """CPU réel depuis le dernier échantillon (sans bloquer Daphne)."""
    global _CPU_IDLE, _CPU_TOTAL, _CPU_PER, _CPU_PCT, _CPU_PER_PCT, _CPU_PRIMED
    sample = _read_proc_stat()
    with _CPU_LOCK:
        if sample is None:
            pct = float(psutil.cpu_percent(interval=None) or 0)
            per = [float(x) for x in (psutil.cpu_percent(interval=None, percpu=True) or [])]
            return round(pct, 1), [round(x, 1) for x in per]
        (idle, total), per = sample
        if _CPU_PRIMED and _CPU_TOTAL > 0:
            _CPU_PCT = _delta_pct((_CPU_IDLE, _CPU_TOTAL), (idle, total), _CPU_PCT)
            next_per: list[float] = []
            for i, cur in enumerate(per):
                prev = _CPU_PER[i] if i < len(_CPU_PER) else cur
                fb = _CPU_PER_PCT[i] if i < len(_CPU_PER_PCT) else 0.0
                next_per.append(_delta_pct(prev, cur, fb))
            _CPU_PER_PCT = next_per
        else:
            import time as _time

            _CPU_IDLE, _CPU_TOTAL, _CPU_PER = idle, total, per
            _time.sleep(0.04)
            sample2 = _read_proc_stat()
            if sample2:
                (idle2, total2), per2 = sample2
                _CPU_PCT = _delta_pct((idle, total), (idle2, total2), 0.0)
                _CPU_PER_PCT = [
                    _delta_pct(per[i] if i < len(per) else p, p, 0.0) for i, p in enumerate(per2)
                ]
                idle, total, per = idle2, total2, per2
            _CPU_PRIMED = True
        _CPU_IDLE, _CPU_TOTAL, _CPU_PER = idle, total, per
        return round(_CPU_PCT, 1), [round(x, 1) for x in _CPU_PER_PCT]


def live_cpu_memory() -> dict[str, Any]:
    """CPU + RAM. Réutilise la mesure pendant 3 s pour les onglets ouverts en parallèle."""
    global _LIVE_CACHE, _LIVE_AT
    now = time.monotonic()
    if _LIVE_CACHE is not None and now - _LIVE_AT < 3.0:
        return _LIVE_CACHE
    cpu_pct, per_cpu = instant_cpu()
    mem = psutil.virtual_memory()
    swap = psutil.swap_memory()
    load: list[float] | None = None
    try:
        load = [round(float(x), 2) for x in psutil.getloadavg()]
    except (AttributeError, OSError):
        load = None
    payload = {
        "collected_at": timezone.now().isoformat(),
        "cpu": {
            "percent": cpu_pct,
            "count": psutil.cpu_count() or 0,
            "per_cpu": per_cpu,
        },
        "memory": {
            "total": mem.total,
            "available": mem.available,
            "used": mem.used,
            "free": getattr(mem, "free", 0) or 0,
            "percent": float(mem.percent),
            "cached": int(getattr(mem, "cached", 0) or 0),
            "buffers": int(getattr(mem, "buffers", 0) or 0),
        },
        "swap": {
            "total": swap.total,
            "used": swap.used,
            "percent": float(swap.percent),
        },
        "load_average": load,
    }
    _LIVE_CACHE = payload
    _LIVE_AT = now
    return payload


@dataclass(slots=True)
class HealthStatus:
    status: str
    version: str
    timestamp: str
    checks: dict[str, Any]


def check_database() -> dict[str, Any]:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        return {"ok": True}
    except Exception as exc:  # noqa: BLE001 — on expose l'état, pas le traceback
        return {"ok": False, "error": str(exc)}


def check_cache() -> dict[str, Any]:
    from django.core.cache import cache

    try:
        key = "vzone:health:ping"
        cache.set(key, "pong", 10)
        ok = cache.get(key) == "pong"
        return {"ok": ok}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


_METRICS_CACHE_KEY = "vzone:core:metrics"
_METRICS_CACHE_TTL = 5


def collect_system_metrics() -> dict[str, Any]:
    """Collecte CPU, RAM, disque, load average et température si disponible."""
    from django.core.cache import cache

    live = live_cpu_memory()
    cached = cache.get(_METRICS_CACHE_KEY)
    if isinstance(cached, dict) and "disk" in cached:
        cached = {
            **cached,
            "cpu": {"percent": live["cpu"]["percent"], "count": live["cpu"]["count"]},
            "memory": {
                "total": live["memory"]["total"],
                "available": live["memory"]["available"],
                "percent": live["memory"]["percent"],
                "used": live["memory"]["used"],
            },
            "load_average": live["load_average"],
            "collected_at": live["collected_at"],
        }
        return cached

    disk = shutil.disk_usage("/")
    temperatures: dict[str, float] = {}
    try:
        temps = psutil.sensors_temperatures()
        for name, entries in temps.items():
            if entries:
                temperatures[name] = float(entries[0].current)
    except (AttributeError, OSError):
        temperatures = {}

    payload = {
        "cpu": {
            "percent": live["cpu"]["percent"],
            "count": live["cpu"]["count"],
        },
        "memory": {
            "total": live["memory"]["total"],
            "available": live["memory"]["available"],
            "percent": live["memory"]["percent"],
            "used": live["memory"]["used"],
        },
        "disk": {
            "total": disk.total,
            "used": disk.used,
            "free": disk.free,
            "percent": round((disk.used / disk.total) * 100, 2) if disk.total else 0,
        },
        "load_average": live["load_average"],
        "temperatures": temperatures,
        "boot_time": psutil.boot_time(),
        "platform": {
            "system": platform.system(),
            "release": platform.release(),
            "machine": platform.machine(),
            "python": platform.python_version(),
        },
        "collected_at": live["collected_at"],
    }
    cache.set(_METRICS_CACHE_KEY, payload, _METRICS_CACHE_TTL)
    return payload


def build_health_status() -> HealthStatus:
    checks = {
        "database": check_database(),
        "cache": check_cache(),
    }
    healthy = all(item.get("ok") for item in checks.values())
    return HealthStatus(
        status="healthy" if healthy else "degraded",
        version=getattr(settings, "VZONE_VERSION", __version__),
        timestamp=timezone.now().isoformat(),
        checks=checks,
    )


def health_as_dict() -> dict[str, Any]:
    return asdict(build_health_status())
