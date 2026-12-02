"""Plot the first slowdown per participant from pressure-evaluate.mjs liborius."""
import argparse
from decimal import Decimal, ROUND_HALF_UP
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.ticker import MultipleLocator


INK, MUTED, GRID = "#172e3a", "#455d68", "#d6dfe2"
EARLY, LATE = "#08746c", "#ac501d"
LABELS = {"all": "全履歴", "fixed": "全履歴と直近14日を半々", "state": "本人の履歴から配分を学習"}


def days(value):
    rounded = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return f"{rounded:+.2f}".replace("-", "−")


def draw(source, output):
    result = json.loads(source.read_text(encoding="utf-8-sig"))["strict"]["primary"]
    available = {font.name for font in font_manager.fontManager.ttflist}
    font = next((name for name in ["Meiryo", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans"]
                 if name in available), None)
    if not font:
        raise ValueError("A Japanese font is needed to render the figure")
    plt.rcParams.update({"font.family": font, "font.size": 11, "text.color": INK,
                         "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": INK})
    fig = plt.figure(figsize=(10, 6.8), facecolor="white")
    fig.text(.055, .935, "減速後、80%の確率で届く日はどう変わったか", size=21, weight="bold")
    fig.text(.055, .884, "Liborius 学習日誌  ｜  初めて減速した後の14日間で、残り10時間の学習に届くかを予測", color=MUTED)

    fig.text(.055, .797, f"予測日のずれは、全履歴方式と比べて何日変わったか  ·  {result['scoredPeople']}人の平均",
             size=13, weight="bold")
    ax = fig.add_axes([.245, .555, .66, .165])
    for row, model in enumerate(("fixed", "state")):
        contrast = result["contrasts"][model + "-all"]
        for key, color in [("deltaEarlyDays", EARLY), ("deltaLateDays", LATE)]:
            lo, hi = contrast[key]
            ax.plot([lo, hi], [row, row], color=color, linewidth=5, solid_capstyle="butt")
            ax.plot([lo, hi], [row, row], "|", color=color, ms=10, mew=1.4)
            ax.text((lo + hi) / 2, row - .17, f"{days(lo)} ～ {days(hi)}", color=color,
                    ha="center", va="bottom", size=10)
    ax.axvline(0, color=MUTED, lw=1.1)
    ax.set(yticks=[0, 1], yticklabels=[LABELS["fixed"], LABELS["state"]],
           xlim=(-1.7, 2.7), ylim=(1.35, -.68))
    ax.xaxis.set_major_locator(MultipleLocator(1))
    ax.set_xlabel("全履歴方式からの差（日）", labelpad=3, size=10)
    ax.grid(axis="x", color=GRID, linestyle=":")
    ax.set_axisbelow(True)
    ax.tick_params(length=0, pad=6)
    ax.spines[:].set_visible(False)
    ax.text(.015, 1.08, "早すぎた日数が減った", transform=ax.transAxes, color=EARLY, weight="bold")
    ax.text(.64, 1.08, "遅すぎた日数が増えた", transform=ax.transAxes, color=LATE, weight="bold")

    total = result["people"]
    fig.text(.055, .416, f"14日以内に「80%で届く日」を出せた人数  ·  減速した{total}人中", size=13, weight="bold")
    cover = fig.add_axes([.245, .187, .44, .177])
    for row, model in enumerate(LABELS):
        p80 = result["models"][model]["p80"]
        finite = p80["finitePeople"]
        cover.barh(row, total, height=.36, color="#e6ecef")
        cover.barh(row, finite, height=.36, color="#42667b")
        cover.text(1.03, row, f"{finite} / {total}", transform=cover.get_yaxis_transform(), va="center",
                   size=12, weight="bold")
        lo, hi = p80["hits"]
        cover.text(1.36, row, f"{lo}～{hi} / {finite}", transform=cover.get_yaxis_transform(), va="center",
                   size=11)
    cover.text(1.36, 1.045, "その日までに到達（人）", transform=cover.transAxes, size=9, color=MUTED)
    cover.set(xlim=(0, total), ylim=(2.6, -.55), yticks=range(len(LABELS)), yticklabels=list(LABELS.values()), xticks=[])
    cover.spines[:].set_visible(False)
    cover.tick_params(length=0, pad=6)
    fig.text(.055, .098, "数値の幅は未記録日の実績によって変わりうる範囲。", size=10, color=MUTED)
    fig.text(.055, .059, "日数の比較では、14日以内に目標へ届かない場合と予測日を出せない場合を15日目として集計。",
             size=10, color=MUTED)
    fig.savefig(output, dpi=150)
    plt.close(fig)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Liborius JSON from pressure-evaluate.mjs")
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("pressure-days.png"))
    args = parser.parse_args()
    draw(args.source, args.output)
