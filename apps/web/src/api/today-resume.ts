import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { GoalR11, TodayVersion } from '@contracts';

// 認証クライアントと同じタブ内で、表示中のTodayだけが登録する。画面を離れたら破棄する。
type Session = { user: { id: string }; session: { id: string } };
type Candidate = {
  client: QueryClient;
  owner: string;
  sessionId: string;
  generation: number;
  version: TodayVersion;
  entries: { key: QueryKey; state: ReturnType<QueryClient['getQueryState']> }[];
};
let candidate: Candidate | undefined;

export function resumeGoalId() {
  return candidate?.version.id;
}

export function forgetToday(client: QueryClient, goalId: string) {
  if (candidate?.client === client && candidate.version.id === goalId) candidate = undefined;
}

/** 画面で照合した3件とキャッシュが同じときだけ、確認前の状態を記憶する。 */
export function rememberToday(
  client: QueryClient, session: Session, generation: number, goal: GoalR11,
  displayed: readonly (readonly [QueryKey, unknown])[],
) {
  const { id, today, historyRevision, goalSettingsRevision, answerRevision } = goal;
  if (historyRevision === undefined || !session.session?.id) return;
  const entries = displayed.map(([key]) => ({ key, state: client.getQueryState(key) }));
  if (entries.some(({ state }, i) => !state || state.data !== displayed[i]?.[1]
    || state.status !== 'success' || state.fetchStatus !== 'idle' || state.isInvalidated)) return;
  candidate = {
    client, owner: session.user.id, sessionId: session.session.id, generation, entries,
    version: { id, today, historyRevision, goalSettingsRevision, answerRevision },
  };
}

/** 版が同じでも、確認中に届いた応答・無効化・取得開始があれば全件取り直す。 */
export function matchingToday(client: QueryClient, session: Session | null, generation: number) {
  if (!candidate || candidate.client !== client || !session || session.user.id !== candidate.owner
    || session.session?.id !== candidate.sessionId || candidate.generation !== generation
    || !('todayVersion' in session)) return;
  const current = session.todayVersion as Partial<TodayVersion> | null;
  const { version, entries } = candidate;
  if (!current || current.id !== version.id || current.today !== version.today
    || current.historyRevision !== version.historyRevision || current.goalSettingsRevision !== version.goalSettingsRevision
    || current.answerRevision !== version.answerRevision) return;
  if (entries.every(({ key, state }) => client.getQueryState(key) === state)) return entries;
}
