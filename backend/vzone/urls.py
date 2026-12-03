"""URL racine de l'API V-zone Panel."""
from __future__ import annotations

from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import (
    SpectacularAPIView,
    SpectacularRedocView,
    SpectacularSwaggerView,
)

from apps.core.permissions import IsAdministrator
from apps.core.views import HealthCheckView, VersionView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/health/", HealthCheckView.as_view(), name="health"),
    path("api/v1/version/", VersionView.as_view(), name="version"),
    path("api/v1/core/", include("apps.core.urls")),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/packages/", include("apps.packages.urls")),
    path("api/v1/dns/", include("apps.dns.urls")),
    path("api/v1/dashboard/", include("apps.dashboard.urls")),
    path("api/v1/domains/", include("apps.domains.urls")),
    path("api/v1/files/", include("apps.files.urls")),
    path("api/v1/ftp/", include("apps.ftp.urls")),
    path("api/v1/cron/", include("apps.cron.urls")),
    path("api/v1/email/", include("apps.email.urls")),
    path("api/v1/databases/", include("apps.databases.urls")),
    path("api/v1/python/", include("apps.python_apps.urls")),
    path("api/v1/node/", include("apps.node_apps.urls")),
    path("api/v1/php/", include("apps.php.urls")),
    path("api/v1/git/", include("apps.git_deploy.urls")),
    path("api/v1/docker/", include("apps.docker_mgmt.urls")),
    path("api/v1/backups/", include("apps.backups.urls")),
    path("api/v1/monitoring/", include("apps.monitoring.urls")),
    path("api/v1/firewall/", include("apps.firewall.urls")),
    path("api/v1/security/", include("apps.security.urls")),
    path("api/v1/wordpress/", include("apps.wordpress.urls")),
    path("api/v1/kubernetes/", include("apps.kubernetes.urls")),
    path("api/v1/server-setup/", include("apps.server_setup.urls")),
    path("api/v1/transfer/", include("apps.transfer.urls")),
    path("api/v1/ai/", include("apps.ai_assistant.urls")),
    path("api/v1/local-context/", include("apps.local_context.urls")),
    path("api/v1/api-tokens/", include("apps.panel_api.urls")),
    path("api/", include("apps.panel_api.public_urls")),
    path(
        "api/schema/",
        SpectacularAPIView.as_view(permission_classes=[IsAdministrator]),
        name="schema",
    ),
    path(
        "api/docs/",
        SpectacularSwaggerView.as_view(url_name="schema", permission_classes=[IsAdministrator]),
        name="swagger-ui",
    ),
    path(
        "api/redoc/",
        SpectacularRedocView.as_view(url_name="schema", permission_classes=[IsAdministrator]),
        name="redoc",
    ),
]
