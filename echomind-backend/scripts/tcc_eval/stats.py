"""Estatística usada no relatório, sem dependências além da biblioteca padrão.

* Proporções: intervalo de Wilson (95%), adequado para amostras pequenas e
  proporções perto de 0 ou 1, onde o intervalo normal (Wald) falha.
* Médias (MRR, nDCG, F1, latência): bootstrap percentil com semente fixa.
* Comparação pareada de duas configurações nos mesmos casos: teste exato de
  McNemar (binomial sobre os pares discordantes).
* Concordância entre avaliadores: kappa de Cohen.
* Separação de duas distribuições (distância do vizinho mais próximo dentro e
  fora do escopo): AUC da curva ROC pela estatística de Mann-Whitney.
"""

from __future__ import annotations

import math
import random
from collections.abc import Sequence
from statistics import fmean

Z_95 = 1.959963984540054
DEFAULT_SEED = 20261217
DEFAULT_RESAMPLES = 10_000


def wilson(successes: int, total: int, z: float = Z_95) -> dict[str, float | int | None]:
    """Proporção com intervalo de Wilson."""
    if total <= 0:
        return {"k": successes, "n": total, "p": None, "low": None, "high": None}
    p = successes / total
    denominator = 1 + z * z / total
    centre = (p + z * z / (2 * total)) / denominator
    half = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denominator
    return {
        "k": successes,
        "n": total,
        "p": round(p, 4),
        "low": round(max(0.0, centre - half), 4),
        "high": round(min(1.0, centre + half), 4),
    }


def proportion(flags: Sequence[bool]) -> dict[str, float | int | None]:
    return wilson(sum(1 for flag in flags if flag), len(flags))


def bootstrap_mean(
    values: Sequence[float],
    *,
    resamples: int = DEFAULT_RESAMPLES,
    seed: int = DEFAULT_SEED,
    alpha: float = 0.05,
) -> dict[str, float | int | None]:
    """Média com intervalo bootstrap percentil (reprodutível pela semente)."""
    data = [float(v) for v in values]
    if not data:
        return {"n": 0, "mean": None, "low": None, "high": None}
    if len(set(data)) == 1:
        return {"n": len(data), "mean": round(data[0], 4), "low": round(data[0], 4), "high": round(data[0], 4)}
    rng = random.Random(seed)
    n = len(data)
    means = sorted(fmean(rng.choices(data, k=n)) for _ in range(resamples))
    low = means[int((alpha / 2) * resamples)]
    high = means[min(resamples - 1, int((1 - alpha / 2) * resamples))]
    return {"n": n, "mean": round(fmean(data), 4), "low": round(low, 4), "high": round(high, 4)}


def percentile(values: Sequence[float], q: float) -> float | None:
    """Percentil com interpolação linear (q entre 0 e 100)."""
    data = sorted(float(v) for v in values)
    if not data:
        return None
    if len(data) == 1:
        return data[0]
    rank = (q / 100) * (len(data) - 1)
    lower = math.floor(rank)
    upper = math.ceil(rank)
    if lower == upper:
        return data[lower]
    return data[lower] + (data[upper] - data[lower]) * (rank - lower)


def mcnemar_exact(baseline: Sequence[bool], variant: Sequence[bool]) -> dict[str, float | int]:
    """Teste exato de McNemar (bicaudal) para resultados pareados por caso.

    ``b``: casos em que só a baseline acerta; ``c``: só a variante acerta.
    """
    if len(baseline) != len(variant):
        raise ValueError("As duas listas precisam ter os mesmos casos.")
    b = sum(1 for x, y in zip(baseline, variant) if x and not y)
    c = sum(1 for x, y in zip(baseline, variant) if y and not x)
    n = b + c
    if n == 0:
        return {"only_baseline": b, "only_variant": c, "p_value": 1.0}
    k = min(b, c)
    tail = sum(math.comb(n, i) for i in range(k + 1)) / (2 ** n)
    return {"only_baseline": b, "only_variant": c, "p_value": round(min(1.0, 2 * tail), 4)}


def cohen_kappa(labels_a: Sequence[object], labels_b: Sequence[object]) -> dict[str, float | int | None]:
    """Kappa de Cohen para dois avaliadores sobre os mesmos itens."""
    pairs = [(a, b) for a, b in zip(labels_a, labels_b) if a is not None and b is not None]
    n = len(pairs)
    if n == 0:
        return {"n": 0, "agreement": None, "kappa": None}
    categories = sorted({str(x) for pair in pairs for x in pair})
    observed = sum(1 for a, b in pairs if str(a) == str(b)) / n
    expected = sum(
        (sum(1 for a, _ in pairs if str(a) == cat) / n) * (sum(1 for _, b in pairs if str(b) == cat) / n)
        for cat in categories
    )
    kappa = 1.0 if expected >= 1 else (observed - expected) / (1 - expected)
    return {"n": n, "agreement": round(observed, 4), "kappa": round(kappa, 4)}


def kappa_label(kappa: float | None) -> str:
    """Faixas de Landis e Koch (1977)."""
    if kappa is None:
        return "sem dados"
    if kappa < 0:
        return "pior que o acaso"
    for limit, label in ((0.2, "leve"), (0.4, "razoável"), (0.6, "moderada"), (0.8, "substancial")):
        if kappa <= limit:
            return label
    return "quase perfeita"


def auc(positives: Sequence[float], negatives: Sequence[float]) -> float | None:
    """P(valor positivo < valor negativo): quanto maior, melhor a separação.

    Aqui os "positivos" são distâncias dentro do escopo (devem ser menores) e
    os "negativos", distâncias fora do escopo.
    """
    if not positives or not negatives:
        return None
    wins = 0.0
    for p in positives:
        for q in negatives:
            wins += 1.0 if p < q else 0.5 if p == q else 0.0
    return round(wins / (len(positives) * len(negatives)), 4)


def roc_points(positives: Sequence[float], negatives: Sequence[float]) -> list[dict[str, float]]:
    """Curva ROC variando o limiar de distância (aceita se distância <= limiar)."""
    thresholds = sorted(set(positives) | set(negatives))
    points = [{"threshold": 0.0, "tpr": 0.0, "fpr": 0.0}]
    for threshold in thresholds:
        tpr = sum(1 for p in positives if p <= threshold) / len(positives)
        fpr = sum(1 for q in negatives if q <= threshold) / len(negatives)
        points.append({"threshold": round(threshold, 4), "tpr": round(tpr, 4), "fpr": round(fpr, 4)})
    return points
