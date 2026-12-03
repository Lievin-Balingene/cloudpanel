from __future__ import annotations

from django.core.cache import cache
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.core.permissions import IsAdministrator
from apps.core.services import live_cpu_memory
from apps.dashboard.services import (
    capture_snapshot,
    control_service,
    full_server_status,
    history,
    overview_for,
    visitors_for,
)

_OVERVIEW_TTL = 30
_CLIENT_OVERVIEW_TTL = 90
_SERVER_TTL = 20


class DashboardOverviewView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request: Request) -> Response:
        user = request.user
        key = f"vzone:dash:ov:{user.pk}:{user.role}"
        data = cache.get(key)
        if not isinstance(data, dict):
            data = overview_for(user)
            ttl = _CLIENT_OVERVIEW_TTL if getattr(user, "role", None) == User.Role.CLIENT else _OVERVIEW_TTL
            cache.set(key, data, ttl)
        if isinstance(data.get("metrics"), dict):
            live = live_cpu_memory()
            metrics = dict(data["metrics"])
            metrics["cpu"] = {
                "percent": live["cpu"]["percent"],
                "count": live["cpu"]["count"],
            }
            metrics["memory"] = {
                "total": live["memory"]["total"],
                "available": live["memory"]["available"],
                "percent": live["memory"]["percent"],
                "used": live["memory"]["used"],
            }
            metrics["load_average"] = live["load_average"]
            metrics["collected_at"] = live["collected_at"]
            data = {**data, "metrics": metrics}
        return Response({"success": True, "data": data})


class DashboardLiveView(APIView):
    """CPU / RAM / load. La mesure est partagée quelques secondes entre les onglets."""

    permission_classes = [IsAuthenticated]

    def get(self, request: Request) -> Response:
        if getattr(request.user, "role", None) == User.Role.CLIENT:
            return Response({"success": True, "data": None})
        return Response({"success": True, "data": live_cpu_memory()})


class DashboardHistoryView(APIView):
    permission_classes = [IsAuthenticated, IsAdministrator]

    def get(self, request: Request) -> Response:
        hours = int(request.query_params.get("hours", 24))
        hours = max(1, min(hours, 168))
        return Response({"success": True, "data": history(hours=hours)})


class MetricsVisitorsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request: Request) -> Response:
        try:
            hours = int(request.query_params.get("hours", 24))
        except (TypeError, ValueError):
            hours = 24
        return Response(
            {"success": True, "data": visitors_for(request.user, hours=hours)}
        )


class DashboardServerStatusView(APIView):
    """Monitoring serveur live complet (WHM)."""

    permission_classes = [IsAuthenticated, IsAdministrator]

    def get(self, request: Request) -> Response:
        key = "vzone:dash:server"
        data = cache.get(key)
        if not isinstance(data, dict):
            data = full_server_status()
            cache.set(key, data, _SERVER_TTL)
        live = live_cpu_memory()
        cpu = dict(data.get("cpu") or {})
        cpu["percent"] = live["cpu"]["percent"]
        if live["cpu"].get("per_cpu"):
            cpu["per_cpu"] = live["cpu"]["per_cpu"]
        load = live.get("load_average") or []
        cpu["load"] = {
            "1": load[0] if len(load) > 0 else None,
            "5": load[1] if len(load) > 1 else None,
            "15": load[2] if len(load) > 2 else None,
        }
        mem = dict(data.get("memory") or {})
        mem.update(
            {
                "total": live["memory"]["total"],
                "available": live["memory"]["available"],
                "used": live["memory"]["used"],
                "free": live["memory"]["free"],
                "percent": live["memory"]["percent"],
                "cached": live["memory"]["cached"],
                "buffers": live["memory"]["buffers"],
            }
        )
        swap = dict(data.get("swap") or {})
        swap.update(live.get("swap") or {})
        data = {**data, "cpu": cpu, "memory": mem, "swap": swap, "collected_at": live["collected_at"]}
        return Response({"success": True, "data": data})


class DashboardServiceControlView(APIView):
    """Start / stop / restart d'un service système (WHM)."""

    permission_classes = [IsAuthenticated, IsAdministrator]

    def post(self, request: Request) -> Response:
        name = str(request.data.get("name") or "").strip()
        action = str(request.data.get("action") or "").strip()
        data = control_service(name=name, action=action)
        return Response({"success": True, "data": data})


class DashboardCaptureView(APIView):
    """Capture manuelle (WHM) — utile sans Celery en dev."""

    permission_classes = [IsAuthenticated, IsAdministrator]

    def post(self, request: Request) -> Response:
        snap = capture_snapshot()
        return Response(
            {
                "success": True,
                "data": {
                    "collected_at": snap.collected_at.isoformat(),
                    "cpu_percent": snap.cpu_percent,
                    "ram_percent": snap.ram_percent,
                    "disk_percent": snap.disk_percent,
                },
            }
        )