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
    fig, ax = plt.subplots(figsize=(11.4, 7.1))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 74)
    ax.axis("off")

    def lane(x, width, color, fill, heading, detail):
        ax.add_patch(FancyBboxPatch(
            (x, 14), width, 47, boxstyle="round,pad=0,rounding_size=1.2",
            fc=fill, ec="none",
        ))
        ax.plot([x + 2, x + width - 2], [55, 55], color=color, lw=1.3, alpha=0.35)
        ax.text(x + 2, 57.8, heading, color=color, fontsize=13, weight="bold", va="center")
        ax.text(x + 2, 53, detail, color=MUTED, fontsize=9.5, va="center")

    def node(x, y, width, title, detail, color, compact=False):
        ax.add_patch(FancyBboxPatch(
            (x, y), width, 8.5, boxstyle="round,pad=0,rounding_size=0.9",
            fc="#ffffff", ec=color, lw=1.3,
        ))
        ax.plot([x + 1, x + 1], [y + 1.3, y + 7.2], color=color, lw=3, solid_capstyle="round")
        ax.text(
            x + 2.8, y + 5.65, title, ha="left", va="center", color=INK,
            fontsize=9.6 if compact else 12.6, weight="bold",
        )
        ax.text(
            x + 2.8, y + 2.85, detail, ha="left", va="center", color=MUTED,
            fontsize=8.6 if compact else 9.8,
        )

    def arrow(x1, y1, x2, y2, color=MUTED, dashed=False):
        ax.add_patch(FancyArrowPatch(
            (x1, y1), (x2, y2), arrowstyle="-|>", mutation_scale=13,
            color=color, lw=1.8 if not dashed else 1.4,
            linestyle=(0, (4, 3)) if dashed else "-", shrinkA=0, shrinkB=0,
        ))

    ax.text(2, 69.2, "The optimizer family tree", fontsize=22, color=INK, weight="bold", va="center")
    ax.text(
        2, 65.2, "Three ways to structure an update, from individual coordinates to matrix directions",
        fontsize=10.8, color=MUTED, va="center",
    )

    lane(2, 29, BLUE, "#f3f7fd", "Coordinate-wise", "Diagonal adaptation")
    lane(35, 29, ORANGE, "#fff7f2", "Matrix preconditioning", "Left and right statistics")
    lane(68, 30, GREEN, "#f1faf6", "Spectral updates", "Singular directions")

    node(4, 42, 25, "SGD + momentum", "Momentum buffer", BLUE)
    node(4, 29, 25, "Adam", "Per-coordinate moments", BLUE)
    node(4, 16, 25, "AdamW", "Decoupled weight decay", BLUE)
    node(37, 42, 25, "Shampoo", "Left/right preconditioners", ORANGE)
    node(37, 29, 25, "SOAP", "Adam in Shampoo's eigenbasis", ORANGE)
    node(70, 42, 26, "Muon", "Polar momentum update", GREEN)
    node(70, 29, 26, "Moonlight", "Weight decay + RMS scaling", GREEN)
    node(70, 16, 11.5, "NuMuon", "Top-k update", GREEN, compact=True)
    node(83, 16, 13, "Newton-Muon", "Input curvature", GREEN, compact=True)

    arrow(16.5, 42, 16.5, 37.7, BLUE)
    arrow(16.5, 29, 16.5, 24.7, BLUE)
    arrow(49.5, 42, 49.5, 37.7, ORANGE)
    arrow(83, 42, 83, 37.7, GREEN)
    arrow(80, 29, 75.75, 24.7, GREEN)
    arrow(88, 29, 89.5, 24.7, GREEN)
    arrow(29.2, 33.25, 36.8, 33.25, MUTED, dashed=True)
    arrow(62.2, 46.25, 69.8, 46.25, MUTED, dashed=True)

    ax.plot([2, 98], [11.2, 11.2], color=GRID, lw=1)
    ax.plot([3, 7], [8.6, 8.6], color=MUTED, lw=1.8)
    ax.text(8, 8.6, "Development path", fontsize=9.4, color=MUTED, va="center")
    ax.plot([28, 32], [8.6, 8.6], color=MUTED, lw=1.4, linestyle=(0, (4, 3)))
    ax.text(33, 8.6, "Mathematical connection", fontsize=9.4, color=MUTED, va="center")
    ax.text(
        3, 4.1,
        "Adam → SOAP: coordinate adaptation in a matrix basis.  "
        "Shampoo → Muon: current-step preconditioners give a polar update.",
        fontsize=9.2, color=MUTED, va="center",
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
