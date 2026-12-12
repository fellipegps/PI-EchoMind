"""Controle do consumo diário de tokens da Groq.

O plano gratuito do gpt-oss na Groq tem limite diário (200 mil tokens por dia,
somando prompt, raciocínio e resposta). Este módulo:

* soma o uso real informado pela Groq ao fim de cada resposta;
* estima o custo de uma chamada antes de fazê-la;
* indica quando economizar (sem histórico, menos contexto, resposta mais curta)
  e quando nem chamar a Groq, para o chat responder com uma mensagem amigável em
  vez de um erro;
* bloqueia novas chamadas por um tempo quando a Groq devolve 429.

O contador fica em memória, por processo, e zera à meia-noite UTC. O deploy usa
um único worker; com vários, cada um teria seu contador (o 429 continua tratado).
Depois de reiniciar a API, o contador recomeça do zero e a Groq volta a ser a
referência: o 429 dela bloqueia o chat até o horário indicado.
"""

from __future__ import annotations

import math
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

# Estimativa conservadora para português no tokenizer do gpt-oss.
CHARS_PER_TOKEN = 3.5
_DEFAULT_429_BLOCK_SECONDS = 60.0
_MAX_429_BLOCK_SECONDS = 6 * 60 * 60


def _number(name: str, default: float, *, minimum: float, maximum: float | None = None) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} deve ser numérico.") from exc
    if value != value or value < minimum or (maximum is not None and value > maximum):
        raise RuntimeError(f"{name} está fora da faixa permitida.")
    return value


# 0 desliga o controle (o 429 da Groq continua tratado).
GROQ_DAILY_TOKEN_BUDGET = int(_number("GROQ_DAILY_TOKEN_BUDGET", 200_000, minimum=0))
# Fração do orçamento a partir da qual o chat entra em modo econômico.
GROQ_ECONOMY_THRESHOLD = _number("GROQ_ECONOMY_THRESHOLD", 0.8, minimum=0.0, maximum=1.0)


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN) if text else 0


@dataclass(frozen=True)
class BudgetDecision:
    allowed: bool
    economy: bool
    used: int
    budget: int
    reason: str | None = None


class DailyTokenBudget:
    def __init__(
        self,
        budget: int,
        economy_threshold: float,
        *,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.budget = budget
        self.economy_threshold = economy_threshold
        self._clock = clock
        self._lock = threading.Lock()
        self._day = self._today()
        self._used = 0
        self._calls = 0
        self._blocked_until = 0.0

    def _today(self) -> str:
        return datetime.fromtimestamp(self._clock(), tz=timezone.utc).date().isoformat()

    def _roll_day(self) -> None:
        today = self._today()
        if today != self._day:
            self._day, self._used, self._calls = today, 0, 0

    def check(self, estimated_tokens: int) -> BudgetDecision:
        """Decide antes da chamada: normal, econômica ou sem chamar a Groq."""
        with self._lock:
            self._roll_day()
            used, budget = self._used, self.budget
            if self._clock() < self._blocked_until:
                return BudgetDecision(False, True, used, budget, "rate-limited")
            if budget <= 0:
                return BudgetDecision(True, False, used, budget)
            if used + estimated_tokens > budget:
                return BudgetDecision(False, True, used, budget, "daily-budget")
            economy = used >= budget * self.economy_threshold
            return BudgetDecision(True, economy, used, budget)

    def record(self, total_tokens: int) -> None:
        with self._lock:
            self._roll_day()
            self._used += max(0, int(total_tokens))
            self._calls += 1

    def block_for(self, seconds: float | None) -> None:
        """Chamado num 429: evita martelar a Groq até o horário indicado."""
        wait = _DEFAULT_429_BLOCK_SECONDS if seconds is None or seconds <= 0 else seconds
        with self._lock:
            self._blocked_until = max(self._blocked_until, self._clock() + min(wait, _MAX_429_BLOCK_SECONDS))

    def snapshot(self) -> dict[str, int | float | str]:
        with self._lock:
            self._roll_day()
            return {
                "day": self._day,
                "used_tokens": self._used,
                "calls": self._calls,
                "budget_tokens": self.budget,
                "blocked_seconds": max(0, round(self._blocked_until - self._clock())),
            }


daily_budget = DailyTokenBudget(GROQ_DAILY_TOKEN_BUDGET, GROQ_ECONOMY_THRESHOLD)


def retry_after_seconds(exc: BaseException) -> float | None:
    """Lê o retry-after de um 429 da Groq, se houver."""
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None) or {}
    raw = headers.get("retry-after") if hasattr(headers, "get") else None
    try:
        return float(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def is_rate_limit_error(exc: BaseException) -> bool:
    if getattr(exc, "status_code", None) == 429:
        return True
    try:
        from groq import RateLimitError
    except ImportError:  # pragma: no cover - groq é dependência do langchain-groq
        return False
    return isinstance(exc, RateLimitError)
