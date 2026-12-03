"""Sérialiseurs d'authentification et de gestion des utilisateurs."""
from __future__ import annotations

from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from apps.accounts.models import ResourceQuota, User
from apps.core.exceptions import VZoneAPIException


class ResourceQuotaSerializer(serializers.ModelSerializer):
    class Meta:
        model = ResourceQuota
        fields = (
            "disk_mb",
            "cpu_millicores",
            "ram_mb",
            "emails",
            "databases",
            "domains",
            "ftp_accounts",
            "python_apps",
            "node_apps",
            "docker_containers",
            "unlimited_disk",
            "unlimited_cpu",
            "unlimited_ram",
        )


class UserSerializer(serializers.ModelSerializer):
    quota = ResourceQuotaSerializer(read_only=True)
    primary_domain = serializers.SerializerMethodField()
    parent_username = serializers.SerializerMethodField()
    owner_label = serializers.SerializerMethodField()
    package_name = serializers.SerializerMethodField()
    disk_used_mb = serializers.SerializerMethodField()
    disk_limit_mb = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "email",
            "username",
            "first_name",
            "last_name",
            "role",
            "is_active",
            "is_suspended",
            "must_change_password",
            "two_factor_enabled",
            "module_permissions",
            "parent",
            "parent_username",
            "owner_label",
            "system_username",
            "home_directory",
            "phone",
            "notify_channel",
            "primary_domain",
            "package_name",
            "disk_used_mb",
            "disk_limit_mb",
            "last_login",
            "last_login_ip",
            "date_joined",
            "quota",
        )
        read_only_fields = (
            "id",
            "last_login",
            "last_login_ip",
            "date_joined",
            "system_username",
            "home_directory",
            "primary_domain",
            "package_name",
            "disk_used_mb",
            "disk_limit_mb",
            "two_factor_enabled",
            "parent_username",
            "owner_label",
        )

    def get_primary_domain(self, obj: User) -> str:
        annotated = getattr(obj, "primary_domain_name", None)
        if annotated is not None:
            return annotated or ""
        try:
            from apps.domains.models import Domain

            primary = (
                Domain.objects.filter(
                    owner=obj,
                    domain_type=Domain.DomainType.PRIMARY,
                    is_active=True,
                )
                .order_by("created_at")
                .values_list("name", flat=True)
                .first()
            )
            return primary or ""
        except Exception:  # noqa: BLE001
            return ""

    def get_parent_username(self, obj: User) -> str:
        parent = getattr(obj, "parent", None)
        return parent.username if parent else ""

    def get_owner_label(self, obj: User) -> str:
        """Affichage proprietaire (revendeur) pour les listes WHM."""
        if obj.role == User.Role.RESELLER:
            return "root" if not obj.parent_id else (obj.parent.username if obj.parent else "root")
        if obj.parent_id and obj.parent:
            return obj.parent.username
        return "root"

    def get_package_name(self, obj: User) -> str:
        try:
            from django.core.exceptions import ObjectDoesNotExist

            asg = obj.package_assignment
            return asg.package.name if asg and asg.package_id else ""
        except ObjectDoesNotExist:
            return ""
        except Exception:  # noqa: BLE001
            return ""

    def get_disk_used_mb(self, obj: User) -> float | None:
        disk_map = self.context.get("disk_used_map") or {}
        if obj.pk in disk_map:
            return disk_map[obj.pk]
        return None

    def get_disk_limit_mb(self, obj: User) -> int | None:
        quota = getattr(obj, "quota", None)
        if quota and getattr(quota, "unlimited_disk", False):
            return None
        if quota and (quota.disk_mb or 0) > 0:
            return int(quota.disk_mb)
        return None


class UserUpdateSerializer(serializers.ModelSerializer):
    """Modification compte (username figé — lié au home cPanel)."""

    password = serializers.CharField(
        write_only=True, required=False, allow_blank=True, min_length=10
    )
    quota = ResourceQuotaSerializer(required=False)

    class Meta:
        model = User
        fields = (
            "email",
            "username",
            "password",
            "first_name",
            "last_name",
            "role",
            "is_active",
            "is_suspended",
            "must_change_password",
            "module_permissions",
            "parent",
            "quota",
        )
        read_only_fields = ("username",)

    def validate_password(self, value: str) -> str:
        if not value:
            return value
        validate_password(value)
        try:
            from apps.security.services import validate_password_against_policy

            validate_password_against_policy(value)
        except ImportError:
            pass
        except VZoneAPIException as exc:
            raise serializers.ValidationError(str(exc.detail)) from exc
        return value

    def validate_role(self, value: str) -> str:
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        if actor is None or not actor.is_authenticated:
            raise serializers.ValidationError("Authentification requise.")
        if value == User.Role.RESELLER and getattr(actor, "role", None) != User.Role.ADMINISTRATOR:
            raise serializers.ValidationError(
                "Seul un administrateur (root) peut assigner le rôle revendeur."
            )
        if actor.role == User.Role.RESELLER and value != User.Role.CLIENT:
            raise serializers.ValidationError(
                "Un revendeur ne peut assigner que le rôle client."
            )
        return value

    def update(self, instance: User, validated_data: dict) -> User:
        quota_data = validated_data.pop("quota", None)
        password = validated_data.pop("password", None) or None
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        password_changed = False
        if password:
            instance.set_password(password)
            # Admin/reseller qui fixe un MDP → forcer le changement au prochain login
            instance.must_change_password = True
            password_changed = True
        # Cohérence suspension
        if instance.is_suspended:
            instance.is_active = False
        instance.save()
        if password_changed:
            try:
                from apps.accounts.password_reset import revoke_all_user_sessions

                revoke_all_user_sessions(instance)
            except Exception:  # noqa: BLE001
                pass
        if quota_data is not None and hasattr(instance, "quota"):
            for key, value in quota_data.items():
                setattr(instance.quota, key, value)
            instance.quota.save()
        return instance


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=10)
    quota = ResourceQuotaSerializer(required=False)
    # Domaine principal cPanel (obligatoire pour client/revendeur)
    domain = serializers.CharField(required=False, allow_blank=True, default="")
    package_id = serializers.IntegerField(required=False, allow_null=True)
    create_welcome_index = serializers.BooleanField(
        required=False,
        default=False,
        help_text="Si true, écrit index.html « Site prêt » dans public_html.",
    )

    class Meta:
        model = User
        fields = (
            "email",
            "username",
            "password",
            "first_name",
            "last_name",
            "role",
            "module_permissions",
            "parent",
            "quota",
            "domain",
            "package_id",
            "create_welcome_index",
            "phone",
            "notify_channel",
        )

    def validate_username(self, value: str) -> str:
        from apps.accounts.services import validate_system_username

        try:
            return validate_system_username(value)
        except VZoneAPIException as exc:
            raise serializers.ValidationError(str(exc.detail)) from exc

    def validate_password(self, value: str) -> str:
        validate_password(value)
        try:
            from apps.security.services import validate_password_against_policy

            validate_password_against_policy(value)
        except ImportError:
            pass
        except VZoneAPIException as exc:
            raise serializers.ValidationError(str(exc.detail)) from exc
        return value

    def validate_domain(self, value: str) -> str:
        name = (value or "").strip().lower().rstrip(".")
        if not name:
            return ""
        if "." not in name or " " in name:
            raise serializers.ValidationError(
                "Domaine principal invalide (FQDN requis, ex: exemple.com)."
            )
        return name

    def validate_role(self, value: str) -> str:
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        if actor is None or not actor.is_authenticated:
            raise serializers.ValidationError("Authentification requise.")
        # Creation de revendeur = root uniquement (jamais via ACL revendeur)
        if value == User.Role.RESELLER and getattr(actor, "role", None) != User.Role.ADMINISTRATOR:
            raise serializers.ValidationError(
                "Seul un administrateur (root) peut créer un compte revendeur."
            )
        if actor.role == User.Role.RESELLER and value != User.Role.CLIENT:
            raise serializers.ValidationError(
                "Un revendeur ne peut créer que des comptes clients (comme cPanel)."
            )
        if actor.role == User.Role.CLIENT:
            raise serializers.ValidationError("Un client ne peut pas créer d'utilisateurs.")
        return value

    def validate(self, attrs: dict) -> dict:
        role = attrs.get("role") or User.Role.CLIENT
        domain = (attrs.get("domain") or "").strip()
        if role in {User.Role.CLIENT, User.Role.RESELLER} and not domain:
            raise serializers.ValidationError(
                {
                    "domain": "Le domaine principal est requis (comme sur cPanel Create a New Account).",
                }
            )
        request = self.context.get("request")
        actor = getattr(request, "user", None)
        # Securite : un revendeur force parent=soi et role=client
        try:
            from apps.local_context.models import LocalSiteProfile

            if LocalSiteProfile.get_solo().require_phone and not str(attrs.get("phone") or "").strip():
                raise serializers.ValidationError(
                    {"phone": "Indiquez le numéro mobile (WhatsApp ou SMS) — souvent plus fiable que l’e-mail."}
                )
        except serializers.ValidationError:
            raise
        except Exception:  # noqa: BLE001
            pass
        if actor is not None and actor.is_authenticated and actor.role == User.Role.RESELLER:
            attrs["parent"] = actor
            attrs["role"] = User.Role.CLIENT
            from apps.accounts.reseller_services import assert_reseller_can_create_account
            from apps.core.exceptions import QuotaExceeded

            try:
                assert_reseller_can_create_account(actor)
            except QuotaExceeded as exc:
                raise serializers.ValidationError(
                    {"non_field_errors": [str(exc.detail)]}
                ) from exc
        return attrs

    def create(self, validated_data: dict) -> User:
        from apps.accounts.services import (
            provision_account_home,
            provision_primary_domain_for_account,
        )
        from apps.accounts.reseller_services import assert_reseller_can_create_account
        from apps.core.exceptions import QuotaExceeded

        quota_data = validated_data.pop("quota", None)
        password = validated_data.pop("password")
        domain_name = (validated_data.pop("domain", None) or "").strip()
        package_id = validated_data.pop("package_id", None)
        create_welcome_index = bool(validated_data.pop("create_welcome_index", True))

        request = self.context.get("request")
        actor = getattr(request, "user", None)
        if actor is not None and getattr(actor, "role", None) == User.Role.RESELLER:
            try:
                assert_reseller_can_create_account(actor)
            except QuotaExceeded as exc:
                raise serializers.ValidationError(
                    {"non_field_errors": [str(exc.detail)]}
                ) from exc

        user = User.objects.create_user(password=password, **validated_data)
        if quota_data:
            for key, value in quota_data.items():
                setattr(user.quota, key, value)
            user.quota.save()
        elif not package_id:
            try:
                from apps.accounts.services import _default_disk_quota_mb

                user.quota.disk_mb = _default_disk_quota_mb()
                user.quota.save(update_fields=["disk_mb", "updated_at"])
            except Exception:  # noqa: BLE001
                pass

        provision_account_home(user)
        user.refresh_from_db()

        # Package avant domaine pour appliquer les quotas (domains, disk, …)
        if package_id:
            try:
                from apps.packages.models import HostingPackage
                from apps.packages.services import apply_package_to_user

                package = HostingPackage.objects.get(pk=package_id)
                request = self.context.get("request")
                apply_package_to_user(
                    user,
                    package,
                    assigned_by=getattr(request, "user", None),
                )
            except Exception as exc:  # noqa: BLE001
                raise serializers.ValidationError(
                    {"package_id": f"Impossible d'assigner le package : {exc}"}
                ) from exc

        if domain_name and user.role in {User.Role.CLIENT, User.Role.RESELLER}:
            try:
                provision_primary_domain_for_account(
                    user,
                    domain_name,
                    create_welcome_index=create_welcome_index,
                )
            except VZoneAPIException as exc:
                # Compte créé mais domaine KO — remonter clairement
                raise serializers.ValidationError({"domain": str(exc.detail)}) from exc

        # ACL revendeur des la creation
        if user.role == User.Role.RESELLER:
            from apps.accounts.reseller_services import ensure_reseller_privileges

            can_pkgs = True
            if package_id:
                try:
                    from apps.packages.models import HostingPackage

                    can_pkgs = bool(
                        HostingPackage.objects.filter(pk=package_id).values_list(
                            "can_create_packages", flat=True
                        ).first()
                    )
                except Exception:  # noqa: BLE001
                    can_pkgs = True
            request = self.context.get("request")
            ensure_reseller_privileges(
                user,
                can_create_packages=can_pkgs,
                updated_by=getattr(request, "user", None),
            )

        user.refresh_from_db()

        # Notice WHM Contact Manager (style cPanel Account Creation)
        try:
            from apps.server_setup.contact_notify import notify_account_creation

            pkg_name = None
            if package_id:
                try:
                    from apps.packages.models import HostingPackage

                    pkg_name = HostingPackage.objects.filter(pk=package_id).values_list(
                        "name", flat=True
                    ).first()
                except Exception:  # noqa: BLE001
                    pkg_name = None
            notify_account_creation(
                user,
                actor=actor,
                request=request,
                package_name=pkg_name,
            )
        except Exception:  # noqa: BLE001
            pass

        return user


class LoginSerializer(serializers.Serializer):
    email = serializers.CharField(help_text="E-mail ou nom d'utilisateur")
    password = serializers.CharField(write_only=True)
    otp = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs: dict) -> dict:
        from apps.security.services import (
            assert_ip_allowed,
            assert_not_locked,
            client_ip,
            record_login_attempt,
        )

        identifier = attrs["email"].strip()
        password = attrs["password"]
        request = self.context.get("request")
        ip = client_ip(request) if request else None

        user_obj = None
        try:
            if "@" in identifier:
                user_obj = User.objects.get(email__iexact=identifier)
            else:
                user_obj = User.objects.get(username__iexact=identifier)
        except User.DoesNotExist:
            user_obj = None

        if user_obj is None:
            # Même coût qu'une vérification réelle, pour ne pas révéler si le compte existe.
            User().set_password(password)

        lock_key = (user_obj.email if user_obj else identifier).lower()
        assert_ip_allowed(ip)
        assert_not_locked(email=lock_key, ip=ip)

        user = None
        if user_obj is not None:
            user = authenticate(
                request=request,
                username=user_obj.email,
                password=password,
            )
            if user is None and user_obj.check_password(password):
                user = user_obj

        if user is None:
            record_login_attempt(email=lock_key, ip=ip, success=False, message="invalid")
            raise VZoneAPIException(
                detail="Identifiants invalides.",
                code="invalid_credentials",
                status_code=401,
            )

        email = user.email.lower()

        if not user.is_active or user.is_suspended:
            record_login_attempt(email=email, ip=ip, success=False, message="suspended")
            raise VZoneAPIException(
                detail="Compte désactivé ou suspendu.",
                code="account_disabled",
                status_code=403,
            )

        # Portail lié au port nginx (X-Vzone-Portal) — rejette le mauvais rôle
        from apps.security.portal import assert_role_allowed_on_portal, request_portal

        try:
            assert_role_allowed_on_portal(user, request_portal(request))
        except VZoneAPIException as exc:
            record_login_attempt(
                email=email,
                ip=ip,
                success=False,
                message=f"wrong portal {request_portal(request)}",
            )
            raise exc

        if user.two_factor_enabled:
            from apps.accounts.services import verify_totp

            otp = attrs.get("otp") or ""
            if not otp:
                raise VZoneAPIException(
                    detail="Code 2FA requis.",
                    code="requires_2fa",
                    status_code=401,
                    extra={"requires_2fa": True},
                )
            if not verify_totp(user, otp):
                record_login_attempt(email=email, ip=ip, success=False, message="bad otp")
                raise VZoneAPIException(
                    detail="Code 2FA invalide.",
                    code="invalid_otp",
                    status_code=401,
                    extra={"requires_2fa": True},
                )
        else:
            from apps.security.services import assert_admin_2fa_if_required

            assert_admin_2fa_if_required(user)

        record_login_attempt(email=email, ip=ip, success=True, message="ok")
        attrs["user"] = user
        return attrs


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True)
    new_password = serializers.CharField(write_only=True, min_length=10)

    def validate_new_password(self, value: str) -> str:
        validate_password(value, user=self.context["request"].user)
        try:
            from apps.security.services import validate_password_against_policy

            validate_password_against_policy(value)
        except ImportError:
            pass
        return value

    def validate(self, attrs: dict) -> dict:
        user = self.context["request"].user
        if not user.check_password(attrs["current_password"]):
            raise serializers.ValidationError(
                {"current_password": "Mot de passe actuel incorrect."}
            )
        return attrs


class MeSerializer(UserSerializer):
    """Profil de l'utilisateur connecte + ACL WHM si revendeur."""

    reseller_privileges = serializers.SerializerMethodField()
    reseller_privilege_catalog = serializers.SerializerMethodField()
    account_limits = serializers.SerializerMethodField()

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + (
            "reseller_privileges",
            "reseller_privilege_catalog",
            "account_limits",
        )

    def get_reseller_privileges(self, obj: User) -> list[str]:
        from apps.accounts.reseller_services import get_reseller_privilege_codes

        if obj.is_administrator:
            # Root : tous les codes, y compris create-reseller (UI)
            from apps.accounts.reseller_acl import ALL_PRIVILEGE_CODES

            return sorted(ALL_PRIVILEGE_CODES | {"create-reseller"})
        if obj.is_reseller:
            # Jamais create-reseller pour un revendeur
            return [c for c in get_reseller_privilege_codes(obj) if c != "create-reseller"]
        return []

    def get_reseller_privilege_catalog(self, obj: User) -> list[dict]:
        if not (obj.is_administrator or obj.is_reseller):
            return []
        from apps.accounts.reseller_acl import catalog_as_list

        return catalog_as_list()

    def get_account_limits(self, obj: User) -> dict | None:
        if not obj.is_reseller:
            return None
        from apps.accounts.reseller_services import resolve_reseller_account_limit

        return resolve_reseller_account_limit(obj)
