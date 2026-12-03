# 本人が事前に申告した学習不能日で、残り10時間の到達日を予測する

研究の仮説・採否基準は[Issue #357](https://github.com/FutureROI-DevTeam/Future-ROI/issues/357)で固定した。[先行研究](pressure.md)では、全履歴と直近14日のどちらを使っても早すぎた人が少なくとも40人中9人いた。今回は本人が事前に「学習できない」と明示した日だけ学習機会から除き、同一人の予定を隠した場合と比べる。実行しなかった日、講義日、未申告日は本人の学習不能の宣言とは区別する。

## 日誌を実際に使えるか

| 調査した資料 | 観測できるもの | 今回の採点を妨げるもの |
| --- | --- | --- |
| Trentepohlら、大学1年生39人・10週 | 週初めの学習予定と科目教材のクリック記録 | 予定は当該週の学習枠で、空欄が学習不能かは不明。学会の配布物は原稿で、提出・訂正時刻のある個票も確認できなかった。[AERAの一次記録](https://research.allacademic.com/meta/p1884041_index.html) |
| カナダの大学でのスケジュール介入 | 勤務・授業・学習の週予定を事前登録 | 実績は主に典型的な週についての事後回答。別の追試で前日の時間配分を測っても、同じ人の14日間の日別実績が揃わない。[実験の原論文](https://www.nber.org/system/files/working_papers/w25036/w25036.pdf) |
| 中国の大学1年生110人・4週 | アプリで計画と活動を追跡 | 公開Excelは見出しを含め111行52列、参加者ごとの集計。実行されなかった予定や日ごとの分数を復元できない。[原論文](https://pmc.ncbi.nlm.nih.gov/articles/PMC12466482/)・[配布データ](https://data.mendeley.com/datasets/psspn8h5dg/1) |
| Dartmouth StudentLife、48人・10週 | 履修時間割とセンシング記録 | 講義出席と学習不能は別。学習時間は学習場所への滞在から推定し、一部の締切は終了面接で復元した。[原論文](https://studentlife.cs.dartmouth.edu/studentlife.pdf)・[測定方法](https://cs.dartmouth.edu/~xia/publication/mobilehealth17/mobilehealth17.pdf) |
| Theobald・Bellhäuser、30日の学習日誌 | 朝に予定した当日の時間、夜に報告した当日の実績。公開表の列名と辞書を照合 | 起点の翌日から14日間の本人予定が記録されず、必要な過去履歴長にも届かない。[調査方法](https://www.uni-trier.de/fileadmin/fb1/prof/PSY/SUK/Theobald_Bellhaeuser_2021.pdf)・[公開コードブック](https://osf.io/download/sfra8/) |

この調査で適格性を確認できた未使用の公開コホートは0件。新しい実日誌での期限内到達率・改善幅は未測定。

## 手元で試す

Node 24を使い、リポジトリのルートで以下を実行する。新しいローカルディレクトリ名を指定する。次の例に含まれる2人は架空で、同じ過去と3日間の同じ休み予定を持つ。一方は予定どおり休み、もう一方はその3日も学習する。

```sh
npm run build:prediction
node --test experiments/variable-amount-forecast/availability*.test.mjs
node experiments/variable-amount-forecast/availability-example.mjs example-inputs
node experiments/variable-amount-forecast/availability-run.mjs init example-private example-inputs/roster.json
node experiments/variable-amount-forecast/availability-run.mjs freeze example-private example-inputs/example-followed.json
node experiments/variable-amount-forecast/availability-run.mjs freeze example-private example-inputs/example-changed.json
node experiments/variable-amount-forecast/availability-run.mjs score example-private example-inputs/followups.json
```

`example-private/result.json` の `all.models` が各方式の発行数・期限内到達・日数の誤差、`all.contrasts["planned-fixed"]` が同一人物の比較、`unavailableDays` が申告どおり休んだかの集計。`relativeCriteriaMet` は比較上の成績、`calibrated` は有限な日付を発行した独立60人以上での絶対校正を表す。正の結果が出た時点で途中採用しない。

## 実日誌を使う場合

資料の利用条件・同意、対象範囲、予測時点で利用できた分数・予定、未知の参加者群を事前に確認する。実データの入力・保存先はGitの作業ディレクトリ外を指定する。氏名・自由記述・予定の理由は入力しない。

| 段階 | 必要な記録 |
| --- | --- |
| 参加者と終了時点の固定 | `roster.json` に匿名ID、現地時間帯、履歴初日、最後の起点の履歴日数（84、98、…）、変更しない集団の追跡終了日時を記す。`evidence` には対象集団、利用根拠、データ版・予定と実績の出典を残す。先に名簿と予測・採点コードの版を固定する。 |
| 予測の発行 | 発行日の終了時点で、その時点までに記録済みの本人の日別分数を `history` に初日から並べる。明示された休みは0、未記録は `null`。理由を持たないゼロ埋めを避ける。予定変更は `plans` に対象日 `day`、申告時刻 `recordedAt`、状態 `status` を追記する。発行以降に知った変更はその予測に入らない。 |
| 予定の状態 | `unavailable` は本人が終日学習できないと明示、`noRestriction` は学習不能の予定がないと明示、`unreported` は不明・申告取り下げ。空欄は不明。日時はUTCのミリ秒付きISO文字列、対象日は参加者の現地暦日。 |
| 追跡 | 各人の初回適格起点から14日分の分数を、本人IDと発行控えの `asOf` を使って `followups.json` に記録する。休むと申告した日に実際は勉強した場合も、その分数を使う。途中で追跡できなくなった日と全欠測は `null` として残す。 |

新しく観測するときは `mode: "prospective"` とし、`freeze` の入力から `asOf` を外す。実行時刻を発行時刻とし、本人の現地暦日の翌日から14日先を予測する。既に研究利用可能な過去の資料を評価するときは `mode: "archived"` を使い、予測当時の版と時刻を証明できる資料に限る。後日の訂正しか残っていない履歴を当時の版として流用しない。コードだけでは利用許諾や、過去の入力に書かれた時刻の正しさは保証できない。

予定を入れた方式は、未来の各日までの暦日数から明示された不能日数を引いた日数で、半々方式の累積到達確率を引き直す。この仮説では日付は維持または後ろ倒しとなる。予定が外れる人・別日に埋め合わせる人には不利になり得る。予定の一致、早出し・遅出し、発行率、P80損失、14日間の分布を一緒に採点する。

同じ起点のスナップショットを上書きできない。84日目から順に、最初に適格になった起点か、名簿で固定した最後の起点まで全員分を記録する。欠けた起点、参加者の欠落、追跡終了前の採点はエラーになる。発行控えのハッシュと名簿のハッシュは個票と別に保存する。採点には指定の終了時に確定した実績の版を使う。保存先の権限・改変防止と時刻の由来は資料の管理者が確認する。
