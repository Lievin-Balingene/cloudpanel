from __future__ import annotations

from django.urls import path

from apps.dashboard.views import (
    DashboardCaptureView,
    DashboardHistoryView,
    DashboardLiveView,
    DashboardOverviewView,
    DashboardServerStatusView,
    DashboardServiceControlView,
    MetricsVisitorsView,
)

urlpatterns = [
    path("overview/", DashboardOverviewView.as_view(), name="dashboard-overview"),
    path("live/", DashboardLiveView.as_view(), name="dashboard-live"),
    path("history/", DashboardHistoryView.as_view(), name="dashboard-history"),
    path("server/", DashboardServerStatusView.as_view(), name="dashboard-server-status"),
    path(
        "services/control/",
        DashboardServiceControlView.as_view(),
        name="dashboard-service-control",
    ),
    path("metrics/visitors/", MetricsVisitorsView.as_view(), name="dashboard-metrics-visitors"),
    path("capture/", DashboardCaptureView.as_view(), name="dashboard-capture"),
]
