import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from supabase import AuthApiError, AuthRetryableError

from app import auth


@pytest.mark.parametrize(
    ("provider_error", "expected_status"),
    [
        (AuthApiError("Expired JWT", 401, "bad_jwt"), 401),
        (AuthApiError("Revoked session", 403, "session_not_found"), 401),
        (AuthRetryableError("Connection timed out", 0), 503),
        (AuthApiError("Rate limited", 429, "over_request_rate_limit"), 503),
        (AuthApiError("Service unavailable", 500, "unexpected_failure"), 503),
    ],
)
def test_get_current_user_distinguishes_invalid_token_from_provider_failure(
    monkeypatch, provider_error, expected_status
):
    def get_user(_token):
        raise provider_error

    monkeypatch.setattr(auth.supabase.auth, "get_user", get_user)

    with pytest.raises(HTTPException) as caught:
        auth.get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials="synthetic-token"))

    assert caught.value.status_code == expected_status
    assert caught.value.headers == ({"WWW-Authenticate": "Bearer"} if expected_status == 401 else None)


# ─── Contas habilitadas pela equipe EchoMind e cache do token ────────────────

import base64 as _b64
import json as _json
import time as _time
from types import SimpleNamespace



def _jwt_with_exp(exp: float) -> str:
    payload = _b64.urlsafe_b64encode(_json.dumps({"exp": exp}).encode()).decode().rstrip("=")
    return f"header.{payload}.signature"


def _supabase_user(user_id="user-1", app_metadata=None):
    return SimpleNamespace(
        user=SimpleNamespace(
            id=user_id,
            email="admin@example.com",
            user_metadata={"full_name": "Admin", "company_name": "Instituição"},
            app_metadata=app_metadata or {},
            created_at="2026-01-01T00:00:00Z",
        )
    )


@pytest.fixture(autouse=True)
def _clean_auth_state():
    auth.token_cache.clear()
    yield
    auth.token_cache.clear()


def _credentials(token="synthetic-token"):
    return HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)


def test_token_validation_is_cached_until_ttl(monkeypatch, db):
    calls = []

    def get_user(token):
        calls.append(token)
        return _supabase_user()

    monkeypatch.setattr(auth.supabase.auth, "get_user", get_user)
    token = _jwt_with_exp(_time.time() + 3600)

    auth.get_current_user(_credentials(token))
    auth.get_current_user(_credentials(token))

    assert len(calls) == 1


def test_token_cache_never_outlives_the_token(monkeypatch, db):
    calls = []

    def get_user(token):
        calls.append(token)
        return _supabase_user()

    monkeypatch.setattr(auth.supabase.auth, "get_user", get_user)
    expired = _jwt_with_exp(_time.time() - 1)

    auth.get_current_user(_credentials(expired))
    auth.get_current_user(_credentials(expired))

    assert len(calls) == 2


def test_token_cache_can_be_disabled(monkeypatch, db):
    calls = []
    monkeypatch.setenv("AUTH_CACHE_TTL_SECONDS", "0")

    def get_user(token):
        calls.append(token)
        return _supabase_user()

    monkeypatch.setattr(auth.supabase.auth, "get_user", get_user)

    auth.get_current_user(_credentials())
    auth.get_current_user(_credentials())

    assert len(calls) == 2


def test_invalid_tokens_are_not_cached(monkeypatch, db):
    calls = []

    def get_user(token):
        calls.append(token)
        raise AuthApiError("Expired JWT", 401, "bad_jwt")

    monkeypatch.setattr(auth.supabase.auth, "get_user", get_user)

    for _ in range(2):
        with pytest.raises(HTTPException):
            auth.get_current_user(_credentials())

    assert len(calls) == 2
