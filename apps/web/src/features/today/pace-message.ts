import type { GoalR11, Log } from '@contracts';

/**
 * 今日の記録を保存した直後に出す一言の判定（#355）。
 * 完了予測は今日が未記録の間「今日は設定量を行う」前提なので、設定量との比較で見通しの動きと向きをそろえる。
 * 予測値（p50Days・週）の差では判定しない。シミュレーションの揺れや週への丸めで、量と食い違って見えるため。
 */
export type Pace = 'ahead' | 'steady' | 'behind';

export function paceOf(log: Pick<Log, 'status' | 'amount'>, sessionAmount: number): Pace {
  if (log.status !== 'DONE' || log.amount === null) {
    // 休んだ日も、今日の量が設定量に届かなかった日として扱う（依頼者判断）
    return 'behind';
  }
  if (log.amount > sessionAmount) {
    return 'ahead';
  }
  return log.amount === sessionAmount ? 'steady' : 'behind';
}

/** この画面で保存した今日の記録と、その時点の判定。 */
export type SavedPace = {
  localDate: string;
  status: Log['status'];
  amount: Log['amount'];
  /** 判定に使った設定量の設定版。設定が変わったら、古い基準の一言を出し続けない。 */
  goalSettingsRevision: number;
  pace: Pace;
};

/**
 * 保存結果から、表示する判定を作る。保存は押した時点の設定版で受理される（違えば409）ので、
 * 取り直したGoalが同じ版のときだけ、その設定量を保存時の基準として使う。保存と再取得の間に
 * 別タブ・別端末で設定が変わった場合や、Goalを取得できていない場合は、別の基準で判定しないよう出さない。
 */
export function savedPaceFrom(
  saved: Pick<Log, 'localDate' | 'status' | 'amount'>,
  savedSettingsRevision: number,
  latestGoal: Pick<GoalR11, 'goalSettingsRevision' | 'sessionAmount'> | undefined,
): SavedPace | null {
  if (!latestGoal || latestGoal.goalSettingsRevision !== savedSettingsRevision) {
    return null;
  }
  return {
    localDate: saved.localDate,
    status: saved.status,
    amount: saved.amount,
    goalSettingsRevision: latestGoal.goalSettingsRevision,
    pace: paceOf(saved, latestGoal.sessionAmount),
  };
}

/**
 * いま表示している今日の記録が、この画面で保存したものと同じで、設定版も判定時と同じときだけ一言を出す。
 * 別端末・別タブで記録や設定量が変わったら付け替えずに消す（保存通知が設定版の変更で消えるのと同じ扱い）。
 */
export function visiblePace(saved: SavedPace | null, todayLog: Log | null, today: string, goalSettingsRevision: number): Pace | null {
  if (!saved || !todayLog || saved.localDate !== today || todayLog.localDate !== today
    || saved.goalSettingsRevision !== goalSettingsRevision) {
    return null;
  }
  return todayLog.status === saved.status && todayLog.amount === saved.amount ? saved.pace : null;
}
