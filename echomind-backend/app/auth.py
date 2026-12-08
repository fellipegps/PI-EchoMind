"""
auth.py - Autenticacao do painel administrativo via Supabase Auth.

A validacao do token fica em cache curto: cada requisicao do painel deixava de
consultar a Supabase Auth; o resultado vale por ``AUTH_CACHE_TTL_SECONDS``
(padrao 60 s) e nunca alem da expiracao do proprio token. Uma sessao revogada
pode continuar aceita por ate esse prazo.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import AuthApiError, AuthError

from .supabase_client import supabase

bearer_scheme = HTTPBearer()

DEFAULT_AUTH_CACHE_TTL_SECONDS = 60
AUTH_CACHE_MAX_ENTRIES = 2048


@dataclass
class CurrentUser:
    id: str
    email: str
    is_active: bool
    created_at: datetime | str
    full_name: str | None = None
    company_name: str | None = None


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return max(0, int(raw))
    except ValueError as exc:
        raise RuntimeError(f"{name} deve ser um número inteiro maior ou igual a zero.") from exc


class _TokenCache:
    """Cache em memória, por processo, indexado pelo hash do token."""

    def __init__(self) -> None:
        self._entries: dict[str, tuple[float, CurrentUser]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> CurrentUser | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry[0] <= now:
                del self._entries[key]
                return None
            return entry[1]

    def put(self, key: str, user: CurrentUser, ttl_seconds: float) -> None:
        if ttl_seconds <= 0:
            return
        now = time.monotonic()
        with self._lock:
            if len(self._entries) >= AUTH_CACHE_MAX_ENTRIES:
                self._entries = {k: v for k, v in self._entries.items() if v[0] > now}
                if len(self._entries) >= AUTH_CACHE_MAX_ENTRIES:
                    self._entries.clear()
            self._entries[key] = (now + ttl_seconds, user)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


token_cache = _TokenCache()


def _token_key(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _seconds_until_token_expires(token: str) -> float | None:
    """Lê apenas o ``exp`` do JWT para limitar o cache; a validação é da Supabase."""
    try:
        payload_segment = token.split(".")[1]
        padded = payload_segment + "=" * (-len(payload_segment) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
        expires_at = float(payload["exp"])
    except (IndexError, KeyError, TypeError, ValueError):
        return None
    return expires_at - time.time()


def _validate_with_supabase(token: str) -> CurrentUser:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Credenciais invalidas ou sessao expirada. Faca login novamente.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    try:
        response = supabase.auth.get_user(token)
    except AuthError as exc:
        if isinstance(exc, AuthApiError) and (
            exc.status in (401, 403)
            or exc.code in ("bad_jwt", "session_not_found", "user_not_found")
        ):
            raise credentials_exception from None
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Não foi possível verificar a sessão neste momento. Tente novamente.",
        ) from None

    user = response.user if response is not None else None
    if not user or not user.email:
        raise credentials_exception

    metadata = (
        getattr(user, "user_metadata", None)
        or getattr(user, "raw_user_meta_data", None)
        or {}
    )
    created_at = getattr(user, "created_at", None) or datetime.now(timezone.utc)
    return CurrentUser(
        id=str(getattr(user, "id", "")),
        email=user.email,
        is_active=True,
        created_at=created_at,
        full_name=metadata.get("full_name") if isinstance(metadata, dict) else None,
        company_name=metadata.get("company_name") if isinstance(metadata, dict) else None,
    )


def authenticate_token(token: str) -> CurrentUser:
    """Valida o token na Supabase, reaproveitando o resultado por alguns segundos."""
    key = _token_key(token)
    cached = token_cache.get(key)
    if cached is not None:
        return cached

    current_user = _validate_with_supabase(token)
    ttl = float(_int_env("AUTH_CACHE_TTL_SECONDS", DEFAULT_AUTH_CACHE_TTL_SECONDS))
    remaining = _seconds_until_token_expires(token)
    if remaining is not None:
        ttl = min(ttl, remaining)
    token_cache.put(key, current_user, ttl)
    return current_user


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
) -> CurrentUser:
    """
    Valida o Bearer token emitido pelo Supabase Auth e retorna dados publicos
    suficientes para manter compatibilidade com as rotas protegidas existentes.
    """
    return authenticate_token(credentials.credentials)
