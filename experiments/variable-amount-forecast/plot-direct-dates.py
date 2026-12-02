"""Plot paired changes of the finite P80, from direct-diaries.mjs aggregate output."""
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager


def plot(results, destination):
    fonts = {font.name for font in font_manager.fontManager.ttflist}
    for font in ("Meiryo", "Noto Sans CJK JP", "Yu Gothic", "Hiragino Sans"):
        if font in fonts:
            plt.rcParams["font.family"] = font
            break
    else:
        raise SystemExit("A Japanese font is required")

    fig, ax = plt.subplots(figsize=(7.1, 3.3), layout="constrained")
    groups = (("study5", "36日の日誌（主評価）"), ("liborius", "154日の日誌・後期"), ("longer", "30日の日誌・自習"))
    segments = (("earlier", "早まった", "#a53c20"), ("equal", "同じ日", "#586879"), ("later", "遅くなった", "#19655b"))
    labels = []
    for i, (key, title) in enumerate(groups):
        paired = results[key]["contrasts"]["direct"]["shared"]
        labels.append(f"{title}\n共通 {paired['people']} 人")
        left = 0
        for field, label, colour in segments:
            count = paired[field]
            width = 100 * count / paired["people"]
            ax.barh(i, width, left=left, height=.48, color=colour, label=label if i == 0 else None)
            if count:
                ax.text(left + width / 2, i, f"{count}人", ha="center", va="center", color="white")
            left += width
    ax.set_yticks(range(len(labels)), labels)
    ax.set_ylim(2.55, -.55)
    ax.set_xlim(0, 100)
    ax.set_xlabel("両方式で日付が出た人のうちの割合（%）")
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.tick_params(axis="y", length=0)
    ax.legend(ncol=3, loc="lower center", bbox_to_anchor=(.5, 1.0), frameon=False)
    fig.suptitle("到達日を直接学ぶと、本人の実績から出した80%期限はどう動いたか", fontsize=13)
    fig.savefig(destination, dpi=155)
    plt.close(fig)


if __name__ == "__main__":
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    plot(data, Path(__file__).with_name("direct-dates.png"))
