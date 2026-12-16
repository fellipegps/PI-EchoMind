"""Gráficos SVG autocontidos para o relatório (sem matplotlib nem rede).

Paleta: três primeiros slots categóricos da paleta de referência (validada para
daltonismo) e as cores de status só para acerto/erro, sempre com rótulo.
Cada marca tem <title>, que vira dica ao passar o mouse no navegador.
"""

from __future__ import annotations

from html import escape

BLUE = "#257de0"
ORANGE = "#f47230"
AQUA = "#00b894"
GOOD = "#0aac23"
WARN = "#fbb315"
CRITICAL = "#dc3c3d"
GRAY = "#9c9c9c"
TEXT = "#191919"
TEXT2 = "#666666"
GRID = "#e6e6e6"
FONT = "font-family:Inter,Segoe UI,Arial,sans-serif"


def pct(value: float | None, digits: int = 1) -> str:
    if value is None:
        return "—"
    return f"{value * 100:.{digits}f}%".replace(".", ",")


def num(value: float | None, digits: int = 3) -> str:
    if value is None:
        return "—"
    return f"{value:.{digits}f}".replace(".", ",")


def _svg(width: int, height: int, body: str, label: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="100%" '
        f'role="img" aria-label="{escape(label)}" style="{FONT};max-width:{width}px">{body}</svg>'
    )


def hbar_ci(rows: list[dict], *, title: str, color: str = BLUE, xmax: float = 1.0,
            value_format=pct, label_width: int = 230, width: int = 760) -> str:
    """Barras horizontais com intervalo de confiança (bigodes).

    rows: {"label", "value", "low", "high", "n"}
    """
    bar_h, gap, top = 18, 12, 34
    plot_w = width - label_width - 110
    height = top + len(rows) * (bar_h + gap) + 30
    x = lambda v: label_width + (max(0.0, min(v, xmax)) / xmax) * plot_w  # noqa: E731
    parts = [f'<text x="0" y="16" font-size="14" font-weight="600" fill="{TEXT}">{escape(title)}</text>']
    for tick in (0, 0.25, 0.5, 0.75, 1.0):
        tx = x(tick * xmax)
        parts.append(f'<line x1="{tx:.1f}" y1="{top - 6}" x2="{tx:.1f}" y2="{height - 26}" stroke="{GRID}"/>')
        parts.append(f'<text x="{tx:.1f}" y="{height - 10}" font-size="11" fill="{TEXT2}" text-anchor="middle">'
                     f'{value_format(tick * xmax, 0) if value_format is pct else num(tick * xmax, 2)}</text>')
    for i, row in enumerate(rows):
        y = top + i * (bar_h + gap)
        value = row.get("value")
        parts.append(f'<text x="{label_width - 10}" y="{y + 13}" font-size="12" fill="{TEXT}" text-anchor="end">'
                     f'{escape(str(row["label"]))}</text>')
        if value is None:
            continue
        tip = f'{row["label"]}: {value_format(value)}'
        if row.get("low") is not None:
            tip += f' (IC95% {value_format(row["low"])}–{value_format(row["high"])})'
        if row.get("n") is not None:
            tip += f', n={row["n"]}'
        bw = max(2.0, x(value) - label_width)
        parts.append(f'<g><title>{escape(tip)}</title>'
                     f'<rect x="{label_width}" y="{y}" width="{bw:.1f}" height="{bar_h}" rx="4" fill="{color}" opacity="0.85"/>')
        if row.get("low") is not None and row.get("high") is not None:
            lx, hx, cy = x(row["low"]), x(row["high"]), y + bar_h / 2
            parts.append(f'<line x1="{lx:.1f}" y1="{cy}" x2="{hx:.1f}" y2="{cy}" stroke="{TEXT}" stroke-width="1.5"/>'
                         f'<line x1="{lx:.1f}" y1="{cy - 5}" x2="{lx:.1f}" y2="{cy + 5}" stroke="{TEXT}" stroke-width="1.5"/>'
                         f'<line x1="{hx:.1f}" y1="{cy - 5}" x2="{hx:.1f}" y2="{cy + 5}" stroke="{TEXT}" stroke-width="1.5"/>')
        parts.append('</g>')
        n_text = f' · n={row["n"]}' if row.get("n") is not None else ""
        parts.append(f'<text x="{label_width + plot_w + 8}" y="{y + 13}" font-size="12" fill="{TEXT}">'
                     f'{value_format(value)}{n_text}</text>')
    return _svg(width, height, "".join(parts), title)


def line_chart(xs: list[float], series: list[dict], *, title: str, x_label: str, marker_x: float | None = None,
               marker_label: str = "", width: int = 760, height: int = 330) -> str:
    """Linhas (0–100%) com rótulo direto no fim de cada série e marcador vertical opcional."""
    left, right, top, bottom = 50, 170, 34, 46
    pw, ph = width - left - right, height - top - bottom
    x0, x1 = min(xs), max(xs)
    sx = lambda v: left + (v - x0) / ((x1 - x0) or 1) * pw  # noqa: E731
    sy = lambda v: top + (1 - v) * ph  # noqa: E731
    parts = [f'<text x="0" y="16" font-size="14" font-weight="600" fill="{TEXT}">{escape(title)}</text>']
    for tick in (0, 0.25, 0.5, 0.75, 1.0):
        parts.append(f'<line x1="{left}" y1="{sy(tick):.1f}" x2="{left + pw}" y2="{sy(tick):.1f}" stroke="{GRID}"/>'
                     f'<text x="{left - 6}" y="{sy(tick) + 4:.1f}" font-size="11" fill="{TEXT2}" text-anchor="end">{pct(tick, 0)}</text>')
    for v in xs:
        parts.append(f'<text x="{sx(v):.1f}" y="{top + ph + 18}" font-size="11" fill="{TEXT2}" text-anchor="middle">{num(v, 2)}</text>')
    parts.append(f'<text x="{left + pw / 2}" y="{height - 6}" font-size="12" fill="{TEXT2}" text-anchor="middle">{escape(x_label)}</text>')
    if marker_x is not None:
        mx = sx(marker_x)
        parts.append(f'<line x1="{mx:.1f}" y1="{top}" x2="{mx:.1f}" y2="{top + ph}" stroke="{TEXT2}" stroke-dasharray="4 4"/>'
                     f'<text x="{mx + 4:.1f}" y="{top + 12}" font-size="11" fill="{TEXT2}">{escape(marker_label)}</text>')
    for s in series:
        pts = [(sx(x), sy(y)) for x, y in zip(xs, s["values"]) if y is not None]
        path = " ".join(f"{'M' if i == 0 else 'L'}{px:.1f},{py:.1f}" for i, (px, py) in enumerate(pts))
        parts.append(f'<path d="{path}" fill="none" stroke="{s["color"]}" stroke-width="2"/>')
        for (px, py), x, y in zip(pts, xs, s["values"]):
            parts.append(f'<g><title>{escape(s["name"])} — limiar {num(x, 2)}: {pct(y)}</title>'
                         f'<circle cx="{px:.1f}" cy="{py:.1f}" r="5" fill="{s["color"]}" stroke="#fff" stroke-width="2"/></g>')
        if pts:
            parts.append(f'<text x="{pts[-1][0] + 10:.1f}" y="{pts[-1][1] + 4:.1f}" font-size="12" fill="{TEXT}">{escape(s["name"])}</text>')
    return _svg(width, height, "".join(parts), title)


def roc_chart(points: list[dict], auc_value: float | None, *, title: str, operating: tuple[float, float] | None = None,
              size: int = 360) -> str:
    left, top, pw = 46, 34, size - 70
    ph = pw
    sx = lambda v: left + v * pw  # noqa: E731
    sy = lambda v: top + (1 - v) * ph  # noqa: E731
    parts = [f'<text x="0" y="16" font-size="14" font-weight="600" fill="{TEXT}">{escape(title)}</text>']
    for tick in (0, 0.5, 1.0):
        parts.append(f'<line x1="{sx(tick):.1f}" y1="{top}" x2="{sx(tick):.1f}" y2="{top + ph}" stroke="{GRID}"/>'
                     f'<line x1="{left}" y1="{sy(tick):.1f}" x2="{left + pw}" y2="{sy(tick):.1f}" stroke="{GRID}"/>'
                     f'<text x="{sx(tick):.1f}" y="{top + ph + 16}" font-size="11" fill="{TEXT2}" text-anchor="middle">{pct(tick, 0)}</text>'
                     f'<text x="{left - 6}" y="{sy(tick) + 4:.1f}" font-size="11" fill="{TEXT2}" text-anchor="end">{pct(tick, 0)}</text>')
    parts.append(f'<line x1="{sx(0)}" y1="{sy(0)}" x2="{sx(1)}" y2="{sy(1)}" stroke="{GRAY}" stroke-dasharray="4 4"/>')
    ordered = sorted(points, key=lambda p: (p["fpr"], p["tpr"]))
    path = " ".join(f"{'M' if i == 0 else 'L'}{sx(p['fpr']):.1f},{sy(p['tpr']):.1f}" for i, p in enumerate(ordered))
    path += f" L{sx(1):.1f},{sy(1):.1f}"
    parts.append(f'<path d="{path}" fill="none" stroke="{BLUE}" stroke-width="2"/>')
    if operating:
        parts.append(f'<g><title>Configuração atual: recall {pct(operating[1])}, falsos positivos {pct(operating[0])}</title>'
                     f'<circle cx="{sx(operating[0]):.1f}" cy="{sy(operating[1]):.1f}" r="6" fill="{ORANGE}" stroke="#fff" stroke-width="2"/></g>')
    parts.append(f'<text x="{sx(0.45):.1f}" y="{sy(0.12):.1f}" font-size="13" fill="{TEXT}">AUC = {num(auc_value)}</text>')
    parts.append(f'<text x="{left + pw / 2}" y="{top + ph + 32}" font-size="11" fill="{TEXT2}" text-anchor="middle">fora do escopo aceitas (FPR)</text>')
    parts.append(f'<text x="12" y="{top + ph / 2}" font-size="11" fill="{TEXT2}" text-anchor="middle" transform="rotate(-90 12 {top + ph / 2})">dentro do escopo aceitas (TPR)</text>')
    return _svg(size, size + 10, "".join(parts), title)


def histogram(groups: list[dict], *, title: str, bins: int = 14, width: int = 760, height: int = 300,
              lines: list[tuple[float, str]] | None = None) -> str:
    """Histogramas sobrepostos (barras lado a lado por faixa)."""
    values = [v for g in groups for v in g["values"]]
    lo, hi = min(values), max(values)
    hi = hi if hi > lo else lo + 0.01
    step = (hi - lo) / bins
    counts = [[0] * bins for _ in groups]
    for gi, g in enumerate(groups):
        for v in g["values"]:
            counts[gi][min(bins - 1, int((v - lo) / step))] += 1
    left, right, top, bottom = 40, 20, 52, 40
    pw, ph = width - left - right, height - top - bottom
    cmax = max(max(c) for c in counts) or 1
    bw = pw / bins
    parts = [f'<text x="0" y="16" font-size="14" font-weight="600" fill="{TEXT}">{escape(title)}</text>']
    lx = 0
    for g in groups:
        parts.append(f'<rect x="{lx}" y="26" width="12" height="12" rx="2" fill="{g["color"]}"/>'
                     f'<text x="{lx + 18}" y="36" font-size="12" fill="{TEXT}">{escape(g["name"])} (n={len(g["values"])})</text>')
        lx += 260
    for b in range(bins):
        sub = (bw - 4) / len(groups)
        for gi, g in enumerate(groups):
            c = counts[gi][b]
            if not c:
                continue
            h = c / cmax * ph
            x = left + b * bw + 2 + gi * sub
            parts.append(f'<g><title>{escape(g["name"])}: {c} caso(s) entre {num(lo + b * step)} e {num(lo + (b + 1) * step)}</title>'
                         f'<rect x="{x:.1f}" y="{top + ph - h:.1f}" width="{max(1.0, sub - 2):.1f}" height="{h:.1f}" rx="2" fill="{g["color"]}"/></g>')
    for t in range(0, bins + 1, 2):
        tx = left + t * bw
        parts.append(f'<text x="{tx:.1f}" y="{top + ph + 16}" font-size="11" fill="{TEXT2}" text-anchor="middle">{num(lo + t * step, 2)}</text>')
    parts.append(f'<line x1="{left}" y1="{top + ph}" x2="{left + pw}" y2="{top + ph}" stroke="{TEXT2}"/>')
    for value, label in lines or []:
        if lo <= value <= hi:
            vx = left + (value - lo) / (hi - lo) * pw
            parts.append(f'<line x1="{vx:.1f}" y1="{top - 4}" x2="{vx:.1f}" y2="{top + ph}" stroke="{TEXT}" stroke-dasharray="4 3"/>'
                         f'<text x="{vx + 3:.1f}" y="{top + 6}" font-size="11" fill="{TEXT}">{escape(label)}</text>')
    parts.append(f'<text x="{left + pw / 2}" y="{height - 4}" font-size="11" fill="{TEXT2}" text-anchor="middle">distância coseno do trecho mais próximo (menor = mais parecido)</text>')
    return _svg(width, height, "".join(parts), title)


def stacked_hbar(rows: list[dict], segments: list[tuple[str, str]], *, title: str, label_width: int = 200,
                 width: int = 760) -> str:
    """Barras 100% empilhadas. rows: {"label", "counts": {segmento: n}}."""
    bar_h, gap, top = 20, 10, 56
    plot_w = width - label_width - 60
    height = top + len(rows) * (bar_h + gap) + 10
    parts = [f'<text x="0" y="16" font-size="14" font-weight="600" fill="{TEXT}">{escape(title)}</text>']
    lx = 0
    for name, color in segments:
        parts.append(f'<rect x="{lx}" y="28" width="12" height="12" rx="2" fill="{color}"/>'
                     f'<text x="{lx + 18}" y="38" font-size="12" fill="{TEXT}">{escape(name)}</text>')
        lx += 18 + 8 * len(name) + 26
    for i, row in enumerate(rows):
        y = top + i * (bar_h + gap)
        total = sum(row["counts"].values())
        parts.append(f'<text x="{label_width - 10}" y="{y + 14}" font-size="12" fill="{TEXT}" text-anchor="end">{escape(row["label"])}</text>')
        x = float(label_width)
        for name, color in segments:
            c = row["counts"].get(name, 0)
            if not c or not total:
                continue
            w = c / total * plot_w
            parts.append(f'<g><title>{escape(row["label"])} — {escape(name)}: {c} de {total} ({pct(c / total)})</title>'
                         f'<rect x="{x:.1f}" y="{y}" width="{max(1.0, w - 2):.1f}" height="{bar_h}" rx="3" fill="{color}"/></g>')
            if w > 28:
                parts.append(f'<text x="{x + w / 2 - 1:.1f}" y="{y + 14}" font-size="11" fill="{TEXT}" text-anchor="middle">{c}</text>')
            x += w
        parts.append(f'<text x="{label_width + plot_w + 8}" y="{y + 14}" font-size="12" fill="{TEXT2}">n={total}</text>')
    return _svg(width, height, "".join(parts), title)
