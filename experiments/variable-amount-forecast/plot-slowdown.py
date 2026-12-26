"""Plot the observed range of error changes from slowdown-evaluate.mjs liborius."""
import json
from pathlib import Path
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager


def draw(path):
    names = {f.name for f in font_manager.fontManager.ttflist}
    font = next((f for f in ("Meiryo", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans") if f in names), None)
    if not font:
        raise ValueError("Install a Japanese font to render the labels")
    plt.rcParams["font.family"] = font
    primary = json.loads(Path(path).read_text(encoding="utf-8-sig"))["unknownMorningOnly"]["firstTrigger"]
    fig, ax = plt.subplots(figsize=(7.4, 3.4), layout="constrained")
    for i, name in enumerate(["switched", "blend"]):
        result = primary["contrasts"][name + "-all"]
        for key, offset, color, legend in (("deltaEarlyDays", -.12, "#08776a", "早すぎた日数"),
                                          ("deltaLateDays", .12, "#ae4924", "遅すぎた日数")):
            a, b = result[key]
            ax.plot([a, b], [i + offset] * 2, linewidth=6, solid_capstyle="round", color=color,
                    label=legend if i == 0 else None)
            ax.text(b + .07, i + offset, f"{a:+.2f} 〜 {b:+.2f}", va="center", fontsize=9,
                    bbox={"facecolor": "white", "edgecolor": "none", "pad": .5})
    ax.axvline(0, color="#778398", lw=1, ls="--")
    ax.set(yticks=[0, 1], yticklabels=["直近14日に切替", "全履歴と半々"],
           xlim=(-.65, 2.35), ylim=(1.48, -.48), xlabel="全履歴方式に比べた1人あたりの日数の変化（負は減少）")
    ax.spines[["left", "right", "top"]].set_visible(False)
    ax.tick_params(axis="y", length=0)
    ax.legend(ncol=2, loc="lower center", bbox_to_anchor=(.5, 1), frameon=False)
    fig.suptitle(f"最初の減速時に予測できた{primary['scoredPeople']}人で、誤差はどう変わったか", fontsize=14)
    fig.savefig(Path(__file__).with_name("slowdown-days.png"), dpi=155)
    plt.close(fig)


if __name__ == "__main__":
    draw(sys.argv[1])
