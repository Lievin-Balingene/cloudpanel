"""Services d'assignation et synchronisation des quotas."""
from __future__ import annotations

from django.db import transaction

from apps.accounts.models import ResourceQuota, User
from apps.core.exceptions import QuotaExceeded, VZoneAPIException
from apps.packages.models import HostingPackage, PackageAssignment


def get_default_package(package_type: str) -> HostingPackage | None:
    return (
        HostingPackage.objects.filter(
            package_type=package_type,
            is_active=True,
            is_default=True,
            owner__isnull=True,
        ).first()
        or HostingPackage.objects.filter(
            package_type=package_type,
            is_active=True,
            owner__isnull=True,
        )
        .order_by("sort_order", "name")
        .first()
    )


@transaction.atomic
def apply_package_to_user(
    user: User,
    package: HostingPackage,
    *,
    assigned_by: User | None = None,
    notes: str = "",
) -> PackageAssignment:
    """Assigne un package et synchronise ResourceQuota."""
    if not package.is_active:
        raise VZoneAPIException(
            detail="Ce package est désactivé.",
            code="package_inactive",
            status_code=400,
        )

    if user.role == User.Role.CLIENT and package.package_type != HostingPackage.PackageType.CLIENT:
        raise VZoneAPIException(
            detail="Un compte client nécessite un package de type client.",
            code="package_type_mismatch",
            status_code=400,
        )
    if user.role == User.Role.RESELLER and package.package_type != HostingPackage.PackageType.RESELLER:
        raise VZoneAPIException(
            detail="Un revendeur nécessite un package de type revendeur.",
            code="package_type_mismatch",
            status_code=400,
        )

    if assigned_by and assigned_by.role == User.Role.RESELLER:
        _assert_reseller_can_assign(assigned_by, package, user)

    quota, _ = ResourceQuota.objects.get_or_create(user=user)
    for key, value in package.quota_payload().items():
        setattr(quota, key, value)
    quota.save()

    assignment, _ = PackageAssignment.objects.update_or_create(
        user=user,
        defaults={
            "package": package,
            "assigned_by": assigned_by,
            "notes": notes,
        },
    )
    if user.role == User.Role.RESELLER:
        from apps.accounts.models import ResellerPrivileges
        from apps.accounts.reseller_services import (
            ensure_reseller_privileges,
            sync_privileges_from_package,
        )

        if not ResellerPrivileges.objects.filter(user=user).exists():
            ensure_reseller_privileges(
                user,
                can_create_packages=package.can_create_packages,
                updated_by=assigned_by,
            )
        else:
            sync_privileges_from_package(
                user, can_create_packages=package.can_create_packages
            )
    # V-zone Pulse : appliquer cgroups / systemd slice (best-effort)
    try:
        from apps.packages.pulse import apply_pulse_for_user

        apply_pulse_for_user(user)
    except Exception:  # noqa: BLE001
        pass
    return assignment


def sync_package_to_assigned_accounts(package: HostingPackage, *, limit: int = 500) -> int:
    """Le package est le plafond : recopie quotas + Pulse sur tous les comptes du plan."""
    payload = package.quota_payload()
    count = 0
    assignments = package.assignments.select_related("user").all()[:limit]
    from apps.packages.pulse import apply_pulse_for_user

    for assignment in assignments:
        user = assignment.user
        quota, _ = ResourceQuota.objects.get_or_create(user=user)
        for key, value in payload.items():
            setattr(quota, key, value)
        quota.save()
        try:
            apply_pulse_for_user(user)
        except Exception:  # noqa: BLE001
            pass
        count += 1
    return count


def _assert_reseller_can_assign(
    reseller: User,
    package: HostingPackage,
    target: User,
) -> None:
    if target.parent_id != reseller.pk and target.pk != reseller.pk:
        raise VZoneAPIException(
            detail="Ce compte n'appartient pas à ce revendeur.",
            code="forbidden",
            status_code=403,
        )
    if package.owner_id not in (None, reseller.pk):
        raise VZoneAPIException(
            detail="Package non autorisé pour ce revendeur.",
            code="package_forbidden",
            status_code=403,
        )
    reseller_assignment = PackageAssignment.objects.filter(user=reseller).select_related("package").first()
    # Utilise la limite effective (ACL > package > tweak)
    from apps.accounts.reseller_services import resolve_reseller_account_limit

    info = resolve_reseller_account_limit(reseller)
    if not info["unlimited"]:
        current = info["used_accounts"]
        # Si on assigne à un client déjà rattaché, ne pas recompter
        already = target.pk and User.objects.filter(pk=target.pk, parent=reseller).exists()
        if not already and current >= int(info["max_accounts"] or 0):
            raise QuotaExceeded(
                detail=(
                    f"Nombre maximal de comptes atteint pour ce revendeur "
                    f"({current}/{info['max_accounts']})."
                ),
                extra=info,
            )
    # Garde l'ancien chemin package si pas d'info (rétrocompat silencieuse)
    elif reseller_assignment and reseller_assignment.package.max_accounts:
        current = User.objects.filter(parent=reseller, role=User.Role.CLIENT).count()
        if target.pk is None or not User.objects.filter(pk=target.pk, parent=reseller).exists():
            if current >= reseller_assignment.package.max_accounts:
                raise QuotaExceeded(
                    detail="Nombre maximal de comptes atteint pour ce revendeur.",
                    extra={"max_accounts": reseller_assignment.package.max_accounts},
                )


def seed_default_packages() -> list[HostingPackage]:
    """Crée des forfaits de démonstration. Réservé aux tests : l'installation n'appelle pas ceci."""
    defaults = [
        {
            "name": "Starter",
            "package_type": HostingPackage.PackageType.CLIENT,
            "is_default": True,
            "disk_mb": 5120,
            "bandwidth_mb": 51200,
            "domains": 1,
            "emails": 5,
            "databases": 2,
            "sort_order": 10,
        },
        {
            "name": "Business",
            "package_type": HostingPackage.PackageType.CLIENT,
            "disk_mb": 20480,
            "bandwidth_mb": 204800,
            "domains": 5,
            "emails": 25,
            "databases": 10,
            "python_apps": 3,
            "node_apps": 3,
            "sort_order": 20,
        },
        {
            "name": "Reseller Basic",
            "package_type": HostingPackage.PackageType.RESELLER,
            "is_default": True,
            "disk_mb": 102400,
            "bandwidth_mb": 1024000,
            "domains": 50,
            "emails": 200,
            "databases": 50,
            "ftp_accounts": 50,
            "python_apps": 10,
            "node_apps": 10,
            "max_accounts": 25,
            "can_create_packages": True,
            "allow_ssh": False,
            "allow_dns": True,
            "allow_ssl": True,
            "allow_backup": True,
            "allow_git": True,
            "unlimited_disk": False,
            "sort_order": 10,
            "description": "Pack revendeur standard — jusqu'a 25 comptes clients, packages personnalises.",
        },
        {
            "name": "Reseller Plus",
            "package_type": HostingPackage.PackageType.RESELLER,
            "disk_mb": 512000,
            "bandwidth_mb": 5120000,
            "domains": 200,
            "emails": 1000,
            "databases": 200,
            "ftp_accounts": 200,
            "python_apps": 50,
            "node_apps": 50,
            "docker_containers": 10,
            "max_accounts": 100,
            "can_create_packages": True,
            "allow_ssh": True,
            "allow_dns": True,
            "allow_ssl": True,
            "allow_backup": True,
            "allow_git": True,
            "sort_order": 20,
            "description": "Pack revendeur avance — 100 comptes, SSH, Docker limite.",
        },
    ]
    created: list[HostingPackage] = []
    for item in defaults:
        obj, was_created = HostingPackage.objects.get_or_create(
            name=item["name"],
            defaults=item,
        )
        if was_created:
            created.append(obj)
    return created
