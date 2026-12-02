import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paceOf, savedPaceFrom, visiblePace } from '../src/features/today/pace-message.ts';
import { todayCopy } from '../src/copy/today.ts';

const done = (amount) => ({ status: 'DONE', amount });
const rest = { status: 'SKIPPED', amount: null };

test('設定量より多い・同じ・少ない・休んだで、一言の種類を分ける（#355）', () => {
  assert.equal(paceOf(done(31), 30), 'ahead', '設定量+1は近づく側');
  assert.equal(paceOf(done(30), 30), 'steady', '設定量ちょうどは変化なし');
  assert.equal(paceOf(done(29), 30), 'behind', '設定量-1は遠ざかる側');
  assert.equal(paceOf(done(1), 1), 'steady', '1回の設定量でも境界を同じに扱う');
  assert.equal(paceOf(done(2), 1), 'ahead');
  assert.equal(paceOf(rest, 30), 'behind', '休んだ日は遠ざかる側（依頼者判断）');
});

test('一言の文言は依頼どおりの3種類', () => {
  assert.deepEqual(
    [todayCopy.pace.ahead, todayCopy.pace.steady, todayCopy.pace.behind],
    ['素晴らしいペース！！', 'その調子！', 'もうすこし頑張ろう！'],
  );
});

test('保存時と同じ設定版のGoalの設定量だけを基準にする', () => {
  const rec = { localDate: '2026-12-02', status: 'DONE', amount: 40 };
  assert.deepEqual(savedPaceFrom(rec, 3, { goalSettingsRevision: 3, sessionAmount: 30 }),
    { localDate: '2026-12-02', status: 'DONE', amount: 40, goalSettingsRevision: 3, pace: 'ahead' });
  assert.equal(savedPaceFrom(rec, 3, { goalSettingsRevision: 4, sessionAmount: 50 }), null,
    '保存と再取得の間に設定量が変わったら、新しい設定量で判定しない');
  assert.equal(savedPaceFrom(rec, 3, undefined), null, 'Goalを取得できていなければ出さない');
});

const today = '2026-12-02';
const log = (status, amount, localDate = today) => ({ goalId: 'g', localDate, status, amount });
const saved = { localDate: today, status: 'DONE', amount: 40, goalSettingsRevision: 3, pace: 'ahead' };

test('この画面で保存した今日の記録が表示中のときだけ一言を出す', () => {
  assert.equal(visiblePace(saved, log('DONE', 40), today, 3), 'ahead');
  assert.equal(visiblePace(null, log('DONE', 40), today, 3), null, '保存していない（再読み込み後・再訪問）は出さない');
  assert.equal(visiblePace(saved, null, today, 3), null, '今日が未記録なら出さない');
  assert.equal(visiblePace(saved, log('DONE', 30), today, 3), null, '別端末・別タブで量が変わったら付け替えない');
  assert.equal(visiblePace(saved, log('SKIPPED', null), today, 3), null, '状態が変わったら付け替えない');
  assert.equal(visiblePace(saved, log('DONE', 40, '2026-12-03'), '2026-12-03', 3), null, '日付が変わったら出さない');
  assert.equal(visiblePace({ ...saved, localDate: '2026-12-01' }, log('DONE', 40), today, 3), null, '前日分（記録する日）の保存では出さない');
  assert.equal(visiblePace(saved, log('DONE', 40), today, 4), null, '保存後に別タブで設定量が変わったら、古い基準の一言を出し続けない');
});
