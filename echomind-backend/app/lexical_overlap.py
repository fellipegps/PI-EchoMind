"""Cobertura lexical simples entre a pergunta e uma fonte recuperada.

Serve de segunda evidência para o filtro de relevância: com o
multilingual-e5-small as distâncias de perguntas dentro e fora do escopo se
sobrepõem (≈0,13–0,18), então uma distância intermediária só é aceita quando a
fonte também contém boa parte dos termos da pergunta.

É deliberadamente independente do banco (roda igual em SQLite, nos testes e no
eval): minúsculas, sem acentos, sem stopwords e com um "radical" pelos cinco
primeiros caracteres, o que aproxima "matrícula"/"matriculas" e "sábado"/"sabados".
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

_STEM_LENGTH = 5
_MIN_TERM_LENGTH = 2

# Stopwords do português (sem acento) e palavras de pergunta que não indicam assunto.
STOPWORDS = frozenset(
    """
    a ao aos as ate com como da das de dela dele deles do dos e ela ele eles em entre
    era essa esse esta este eu foi for ha isso isto ja la lhe mais mas me mesmo meu
    minha muito na nas nao nem no nos nossa nosso num numa o os ou para pela pelas
    pelo pelos por pra pro qual quais quando que quem se sem ser seu sua so sobre
    tambem te tem ter teu tua um uma uns umas voce voces vou vai sao estou esta estao
    fica tenho posso pode podem preciso precisa queria quero gostaria saber dizer
    onde quanto quantos quantas qual oi ola obrigado obrigada valeu bom boa dia tarde
    noite favor entao ai aqui isso coisa faco fazer faz
    """.split()
)


def _fold(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


@lru_cache(maxsize=4096)
def content_terms(text: str) -> frozenset[str]:
    """Termos de conteúdo normalizados (sem acento, sem stopwords, radical curto)."""
    terms = set()
    for token in re.findall(r"[a-z0-9]+", _fold(text)):
        if len(token) < _MIN_TERM_LENGTH or token in STOPWORDS:
            continue
        terms.add(token if token.isdigit() else token[:_STEM_LENGTH])
    return frozenset(terms)


def lexical_coverage(question: str, source_text: str) -> float:
    """Fração dos termos de conteúdo da pergunta presentes na fonte (0 a 1)."""
    question_terms = content_terms(question)
    if not question_terms:
        return 0.0
    return len(question_terms & content_terms(source_text)) / len(question_terms)
