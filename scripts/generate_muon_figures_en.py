"""Rebuild the English Muon figures from the original plot data.

Run from the repository root:
    python3 scripts/generate_muon_figures_en.py

The checked-in CSV stores the three median weight spectra. To refresh it from
the research runs, pass --source-results /path/to/results_local/results.
"""

import argparse
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/images/muon-shi-shen-me"
DATA = ROOT / "scripts/data/muon_spectra_49m.csv"
BLUE, ORANGE, GREEN = "#2a78d6", "#eb6834", "#1baf7a"
SURFACE, INK, MUTED, GRID = "#fcfcfb", "#0b0b0b", "#52514e", "#e4e3df"

plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "axes.unicode_minus": False,
        "figure.facecolor": SURFACE,
        "axes.facecolor": SURFACE,
        "savefig.facecolor": SURFACE,
        "text.color": INK,
        "axes.labelcolor": MUTED,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "axes.edgecolor": GRID,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "grid.color": GRID,
        "grid.linewidth": 0.8,
        "font.size": 11,
    }
)


def save(fig, name):
    OUT.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT / name, dpi=170, bbox_inches="tight")
    plt.close(fig)


def newton_schulz(matrix, steps=5):
    a, b, c = 3.4445, -4.7750, 2.0315
    x = matrix / (np.linalg.norm(matrix) + 1e-7)
    transpose = x.shape[0] > x.shape[1]
    if transpose:
        x = x.T
    for _ in range(steps):
        with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
            gram = x @ x.T
            x = a * x + (b * gram + c * gram @ gram) @ x
        if not np.isfinite(x).all():
            raise ValueError("Newton-Schulz produced a non-finite update")
    return x.T if transpose else x


def update_spectra():
    rng = np.random.default_rng(0)
    n = 128
    u, _ = np.linalg.qr(rng.standard_normal((n, n)))
    v, _ = np.linalg.qr(rng.standard_normal((n, n)))
    singular = 1.0 / np.arange(1, n + 1) ** 1.2
    with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
        gradient = (u * singular) @ v.T
        polar = u @ v.T
    if not np.isfinite(gradient).all() or not np.isfinite(polar).all():
        raise ValueError("Synthetic gradient or polar factor is non-finite")
    updates = [
        ("SGD (raw gradient)", gradient, BLUE, "-"),
        ("SignSGD / Adam without history", np.sign(gradient), ORANGE, "-"),
        ("Muon (exact polar factor)", polar, GREEN, "-"),
        ("Muon (5 Newton-Schulz steps)", newton_schulz(gradient), GREEN, "--"),
    ]
    fig, ax = plt.subplots(figsize=(7.4, 4.3))
    for label, matrix, color, style in updates:
        values = np.linalg.svd(matrix, compute_uv=False)
        if label.startswith(("SGD", "Sign")):
            values = values / values[0]
            values = values / np.linalg.norm(values) * np.sqrt(n)
        ax.plot(
            np.arange(1, n + 1),
            values,
            color=color,
            lw=2.6 if "exact" in label else 2.2,
            ls=style,
            label=label,
        )
    ax.set_yscale("log")
    ax.set_ylim(3e-3, 30)
    ax.set_xlim(1, n)
    ax.set_xlabel("Singular-value index i (same 128 × 128 gradient)")
    ax.set_ylabel("Update singular value (equal Frobenius norm)")
    ax.grid(axis="y")
    ax.legend(frameon=False, loc="lower left", fontsize=9)
    ax.set_title("Update spectra: Muon flattens the singular values", loc="left", fontsize=12)
    fig.tight_layout()
    save(fig, "fig_update_spectra_en.png")


def ns_comparison():
    def iterate(coefficients, values):
        a, b, c = coefficients
        for _ in range(5):
            values = a * values + b * values**3 + c * values**5
        return values

    x = np.logspace(-4, 0, 3000)
    series = [
        ("Classical cubic (1.5, -0.5, 0): accurate, slow near zero", (1.5, -0.5, 0), BLUE),
        ("Baseline quintic (2, -1.5, 0.5)", (2, -1.5, 0.5), ORANGE),
        ("Muon (3.4445, -4.7750, 2.0315): fast, inexact", (3.4445, -4.7750, 2.0315), GREEN),
    ]
    fig, ax = plt.subplots(figsize=(7.4, 4.9))
    ax.axhspan(0.7, 1.15, color=GREEN, alpha=0.08, lw=0)
    for label, coefficients, color in series:
        ax.plot(x, iterate(coefficients, x), color=color, lw=2.4, label=label)
    ax.axhline(1, color=MUTED, lw=1, ls=":")
    ax.set_xscale("log")
    ax.set_xlim(1e-4, 1)
    ax.set_ylim(0, 1.3)
    ax.set_xlabel(r"Input singular value $s=\sigma/\|G\|_F$ (log scale)")
    ax.set_ylabel("Singular value after 5 steps")
    ax.grid(axis="y")
    ax.legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, -0.2), fontsize=8.2)
    ax.set_title("Five steps: coefficient choice changes small-value amplification", loc="left", fontsize=11)
    fig.tight_layout()
    save(fig, "fig_ns_compare_en.png")


def export_spectra(source_root):
    names = ("adamw_t021_1", "muon_t021_1", "muon_nc30_t021_1")
    series = []
    for name in names:
        with np.load(source_root / name / "spectra.npz") as archive:
            matrices = [
                np.sort(archive[key])[::-1]
                for key in archive.files
                if key.startswith("L")
            ]
        series.append(np.median(np.stack([s / s[0] for s in matrices]), axis=0))
    rank = np.arange(1, len(series[0]) + 1) / len(series[0])
    DATA.parent.mkdir(parents=True, exist_ok=True)
    np.savetxt(
        DATA,
        np.column_stack([rank, *series]),
        delimiter=",",
        header="rank_fraction,adamw,muon,muon_nuclear_decay_0.3",
        comments="",
        fmt="%.10g",
    )


def weight_spectra():
    values = np.genfromtxt(DATA, delimiter=",", names=True)
    fig, ax = plt.subplots(figsize=(7.4, 4.1))
    for label, key, color in [
        ("AdamW", "adamw", BLUE),
        ("Muon", "muon", ORANGE),
        ("Muon + nuclear-norm decay, λ=0.3", "muon_nuclear_decay_03", GREEN),
    ]:
        ax.plot(values["rank_fraction"], values[key], color=color, lw=2.4, label=label)
    ax.set_yscale("log")
    ax.set_ylim(1e-4, 1.2)
    ax.set_xlim(0, 1)
    ax.set_xlabel("Singular-value index / rank")
    ax.set_ylabel("σᵢ / σ₁ (median across 42 matrices)")
    ax.grid(axis="y")
    ax.legend(frameon=False, loc="lower left", fontsize=9.2)
    ax.set_title("Weight spectra: 49M models trained on 0.21B tokens", loc="left", fontsize=12)
    fig.tight_layout()
    save(fig, "fig_spectra_ours_en.png")


def tradeoff():
    points = {
        "AdamW": (3.952, 4.184),
        "Muon": (3.810, 4.398),
        "nu50": (3.853, 4.136),
        "λ=0.1": (3.790, 4.237),
        "λ=0.15": (3.793, 4.168),
        "λ=0.3": (3.886, 4.007),
        "λ=0.2+nu50": (3.876, 3.945),
    }
    fig, ax = plt.subplots(figsize=(7.4, 4.3))
    decay = ("λ=0.1", "λ=0.15", "λ=0.3")
    ax.plot([points[k][0] for k in decay], [points[k][1] for k in decay], color=GREEN, lw=2.4, zorder=1)
    for name in decay:
        ax.scatter(*points[name], s=70, color=GREEN, zorder=3, edgecolor=SURFACE, linewidth=1.5)
    for name, color in (("AdamW", BLUE), ("Muon", ORANGE)):
        ax.scatter(*points[name], s=80, color=color, zorder=3, edgecolor=SURFACE, linewidth=1.5)
    for name in ("nu50", "λ=0.2+nu50"):
        ax.scatter(*points[name], s=70, facecolor=SURFACE, edgecolor=MUTED, linewidth=1.8, zorder=3)
    offsets = {
        "AdamW": (6, 4), "Muon": (6, 4), "nu50": (8, -12),
        "λ=0.1": (-38, 6), "λ=0.15": (-46, -4),
        "λ=0.3": (8, 4), "λ=0.2+nu50": (-30, -17),
    }
    for name, point in points.items():
        ax.annotate(name, point, xytext=offsets[name], textcoords="offset points", fontsize=10, color=INK)
    ax.set_xlabel("Uncompressed validation loss")
    ax.set_ylabel("Loss after SVD-LLM at 70% parameters")
    ax.set_ylim(3.90, 4.43)
    ax.grid(True)
    ax.set_title(
        "49M model, 0.63B tokens (3 seeds; 2 for λ=0.1):\n"
        "nuclear-norm decay trades training loss for compressibility",
        loc="left", fontsize=11.5,
    )
    fig.tight_layout()
    save(fig, "fig_tradeoff_en.png")


def family_tree():
    fig, ax = plt.subplots(figsize=(9.2, 5.4))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 60)
    ax.axis("off")

    def box(x, y, width, height, label, color, size=9.5):
        ax.add_patch(FancyBboxPatch(
            (x, y), width, height, boxstyle="round,pad=0.35,rounding_size=1.2",
            fc=SURFACE, ec=color, lw=2,
        ))
        ax.text(x + width / 2, y + height / 2, label, ha="center", va="center", fontsize=size, color=INK)

    def arrow(x1, y1, x2, y2, color=MUTED, style="-"):
        ax.add_patch(FancyArrowPatch(
            (x1, y1), (x2, y2), arrowstyle="-|>", mutation_scale=12,
            color=color, lw=1.5, linestyle=style, shrinkA=0, shrinkB=0,
        ))

    ax.text(1, 57, "Coordinate-wise (diagonal)", color=BLUE, fontsize=10.5, weight="bold")
    ax.text(36, 57, "Kronecker preconditioning", color=ORANGE, fontsize=10.5, weight="bold")
    ax.text(71, 57, "Spectral-norm descent", color=GREEN, fontsize=10.5, weight="bold")
    box(1, 44, 24, 8, "SGD + momentum", BLUE)
    box(1, 28, 24, 8, "Adam\n(2015)", BLUE)
    box(1, 12, 24, 8, "AdamW\n(decoupled weight decay)", BLUE, 8.9)
    arrow(13, 44, 13, 36.5, BLUE)
    arrow(13, 28, 13, 20.5, BLUE)
    box(36, 44, 26, 8, "Shampoo (2018)\nleft/right preconditioners", ORANGE, 8.8)
    box(36, 28, 26, 8, "SOAP (2024)\nAdam in Shampoo's eigenbasis", ORANGE, 8.7)
    arrow(49, 44, 49, 36.5, ORANGE)
    box(71, 44, 27, 8, "Muon (2024)\nmomentum → polar factor UVᵀ", GREEN, 8.6)
    box(71, 28, 27, 8, "Moonlight (2025)\nweight decay + RMS scaling", GREEN, 8.8)
    box(71, 12, 12.5, 11, "NuMuon\nkeep top-k\nupdate directions", GREEN, 8)
    box(85.5, 12, 12.5, 11, "Newton-Muon\nadd input\nsecond moment", GREEN, 8)
    arrow(84, 44, 84, 36.5, GREEN)
    arrow(77, 28, 77, 23.5, GREEN)
    arrow(92, 28, 92, 23.5, GREEN)
    arrow(62.5, 48, 70.5, 48, MUTED, "--")
    arrow(25.5, 32, 35.5, 32, MUTED, "--")
    ax.text(
        1, 3,
        "Solid: historical development; dashed: mathematical links.\n"
        "Adam → SOAP: matrix structure. Shampoo → Muon: no accumulation, left/right −1/4 powers.\n"
        "Adam/SignSGD: coordinate-wise max norm. Muon: spectral norm.",
        fontsize=8, color=MUTED, va="bottom",
    )
    fig.tight_layout()
    save(fig, "fig_family_en.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-results", type=Path, help="Refresh the median spectra CSV from the research runs")
    args = parser.parse_args()
    if args.source_results:
        export_spectra(args.source_results)
    if not DATA.exists():
        parser.error(f"Missing {DATA}; pass --source-results once")
    update_spectra()
    ns_comparison()
    family_tree()
    weight_spectra()
    tradeoff()
