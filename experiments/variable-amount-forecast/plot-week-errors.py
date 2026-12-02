"""Plot the paired weekly errors from evaluate-week-reinforcements.mjs JSON on stdin."""
import json
from pathlib import Path
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager


def plot(scenarios, output):
    fonts = {font.name for font in font_manager.fontManager.ttflist}
    for family in ("Meiryo", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans"):
        if family in fonts:
            plt.rcParams["font.family"] = family
            break
    else:
        raise SystemExit("A Japanese font (Meiryo or Noto Sans CJK JP) is needed for this figure")
    fig, ax = plt.subplots(figsize=(8.4, 4.3), layout="constrained")
    ax.axvline(0, color="#52616c", linewidth=1)
    for offset, days, color, marker in [(0.14, 84, "#126d69", "o"), (-0.14, 28, "#a64f25", "s")]:
        rows = sorted((s for s in scenarios if s["historyDays"] == days), key=lambda s: s["origin"])
        for i, row in enumerate(rows):
            pair = row["high"]["comparisons"]["combined-neighbor"]
            delta = pair["deltaWeekMae"]
            lo, hi = pair["bootstrapWeekMae"]
            y = len(rows) - i - 1 + offset
            ax.hlines(y, lo, hi, color=color, linewidth=2)
            ax.plot(delta, y, marker=marker, color=color, label=f"{days}日分の履歴" if i == 0 else None)
            ax.annotate(f"{delta:+.0f}", (delta, y), xytext=(0, 7), textcoords="offset points",
                        ha="center", color=color, fontsize=9)
    ax.set_yticks([2, 1, 0], ["84日目", "98日目", "126日目"])
    ax.set_ylim(-0.46, 2.60)
    ax.set_xlabel("翌週の平均絶対誤差の差（分）   左側が改善、右側が悪化")
    ax.set_title("本人の似た週を使うMLを補強すると、週間予測はどう変わるか", loc="left", pad=12)
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.tick_params(axis="y", length=0)
    ax.legend(loc="upper left", ncol=2, frameon=False, fontsize=9)
    fig.savefig(output, dpi=160, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    plot(json.load(sys.stdin)["scenarios"], Path(__file__).with_name("week-errors.png"))
