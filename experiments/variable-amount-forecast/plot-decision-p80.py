"""Plot P80 issuance and observed coverage from decision-evaluate.mjs output."""
import json
from pathlib import Path
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager


def plot(group, output):
    fonts = {f.name for f in font_manager.fontManager.ttflist}
    for name in ("Meiryo", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans"):
        if name in fonts:
            plt.rcParams["font.family"] = name
            break
    else:
        raise SystemExit("A Japanese font is required")
    fig, (issued, hit) = plt.subplots(1, 2, figsize=(9.3, 3.4), layout="constrained")
    fig.suptitle("残り10時間のP80を出せた割合と、その期限に届いた割合", fontsize=15)
    models = ["iid", "m1", "paired"]
    labels = ["本人の実行率＋分数", "前日の状態＋分数", "本人の週を抽出"]
    colors = ["#506477", "#08716a", "#b14c22"]
    total = group["occurrences"]
    for i, (model, color) in enumerate(zip(models, colors)):
        p = group["models"][model]["p80"]
        rate = p["finiteRate"] * 100
        issued.barh(i, rate, height=.37, color=color)
        issued.text(rate + 1, i, f"{rate:.1f}%", va="center", fontsize=10)
        lo, hi = (v * 100 for v in p["fraction"])
        hit.plot([lo, hi], [i, i], color=color, lw=6, solid_capstyle="round")
        hit.text(hi + .9, i, f"{lo:.1f}–{hi:.1f}%", va="center", fontsize=9,
                 bbox={"facecolor": "white", "edgecolor": "none", "pad": 1})
    for ax in (issued, hit):
        ax.set_ylim(2.6, -.65)
        ax.spines[["top", "left", "right"]].set_visible(False)
        ax.tick_params(axis="y", length=0)
    issued.set_yticks(range(3), labels)
    issued.set_xlim(0, 100)
    issued.set_xlabel(f"比較できた{total}起点のうち日付を発行（%）", fontsize=10)
    hit.set_yticks([])
    hit.set_xlim(60, 91)
    hit.axvline(80, color="#495469", linestyle="--", linewidth=1, zorder=0)
    hit.text(80.45, -.49, "80%の目安", fontsize=9, color="#495469")
    hit.set_xlabel("発行した起点のうち期限内に到達（%）", fontsize=10)
    fig.savefig(output, dpi=155, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    plot(data["liborius"]["tasks"]["actual"]["common"], Path(__file__).with_name("decision-p80.png"))
