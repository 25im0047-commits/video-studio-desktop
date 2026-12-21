import { tr, optionsFor } from '../shared/locale'
import { useState } from 'react'
import {
  Music2,
  LoaderCircle,
  Plus,
  Pause,
  Play,
  Repeat2,
  ArrowUpToLine,
  Square,
  Languages,
  RotateCcw,
  AudioLines,
} from 'lucide-react'
import { call, useStudio } from './state'
import { Btn, Dialog, NumberBox, Select, Field, Wave, Toggle, cx, Empty } from './common'
import { media, date } from '../shared/model'
import type { SoundJob } from '../main/soundQueue'
import type { AudioRequest } from '../main/audio'

const start: AudioRequest = { type: 'music', prompt: '', name: '', duration: 12, bpm: 0, seed: -1 }
const options: Record<string, string> = {
  music: 'BGM',
  sfx: '効果音・環境音',
  instrument: '楽器',
  raw: '自由入力',
}
const control = (action: string, id?: string) => call('audioControl', { action, id })
export function Sounds() {
  const u = useStudio(),
    [v, set] = useState<AudioRequest>(start),
    [busy, wait] = useState(''),
    [error, fail] = useState(''),
    [key, select] = useState(''),
    [loop, repeat] = useState(false)
  const jobs = u.sounds.jobs.filter(
      j => j.project === u.doc?.id || (!j.project && !!j.asset && u.management.grants[j.asset]?.global),
    ),
    active = jobs.find(j => j.state === 'running'),
    pending = jobs.filter(j => j.state === 'waiting')
  const history = jobs
    .filter(j => !['waiting', 'running'].includes(j.state))
    .sort((a, b) => b.date - a.date)
  const [shown, more] = useState(25)
  const chosen = jobs.find(j => j.id === key) || active || pending[0] || history[0]
  const result = chosen?.asset && u.assets[chosen.asset]
  const run = async (name: string, fn: () => Promise<void>) => {
    fail('')
    wait(name)
    try {
      await fn()
    } catch (e) {
      fail(String(e))
    } finally {
      wait('')
    }
  }
  const send = () =>
    run('submit', async () => {
      const j = await call('audio', { ...v, project: u.doc?.id })
      if (j) {
        select(j.id)
        set({ ...v, name: '' })
      }
    })
  const translate = () =>
    run('translate', async () => {
      const prompt = await call('audioPrompt', { project: u.doc.id, prompt: v.prompt, type: v.type })
      set({ ...v, idea: v.prompt, prompt })
    })
  const tile = (j: SoundJob) => {
    const running = j.state === 'running',
      waiting = j.state === 'waiting'
    return (
      <div key={j.id} className={cx('soundItem', chosen?.id === j.id && 'chosen')}>
        <button className="bare soundInfo" onClick={() => select(j.id)}>
          <span className="row">
            {running ? <LoaderCircle className="spin" size={15} /> : <AudioLines size={15} />}
            <b className="truncate">{j.args.name}</b>
          </span>
          <small className={cx('truncate', j.state === 'error' && 'warn')}>
            {options[j.args.type]} · {j.args.duration} {tr('秒')}　{j.detail}
          </small>
        </button>
        {waiting && pending[0].id !== j.id && (
          <Btn small label={tr('次に生成')} icon={ArrowUpToLine} onClick={() => control('first', j.id)} />
        )}
        {waiting || running ? (
          <Btn
            small
            label={running ? tr('受け取りを停止') : tr('待機を中止')}
            icon={Square}
            onClick={() => control('cancel', j.id)}
          />
        ) : (
          <Btn
            small
            label={tr('同じ設定で再実行')}
            icon={RotateCcw}
            onClick={() =>
              run('retry', async () => {
                const next = await control('retry', j.id)
                if (next) select(next.id)
              })
            }
          />
        )}
      </div>
    )
  }
  return (
    <Dialog
      title="Audio Studio"
      size="large"
      actions={
        <>
          {result && u.page === 'editor' && (
            <Btn
              icon={Plus}
              onClick={() => {
                u.show()
                void u.addAsset(result)
              }}
            >
              {tr('タイムラインに追加')}
            </Btn>
          )}
          <span className="spacer" />
          <Btn
            className="primary"
            icon={busy === 'submit' ? LoaderCircle : Music2}
            disabled={!!busy || !v.prompt.trim()}
            onClick={send}
          >
            {active || u.sounds.paused ? tr('キューに追加') : tr('生成して保存')}
          </Btn>
        </>
      }
    >
      <div className="soundGrid">
        <div className="form">
          <Field name={tr('種類')}>
            <Select
              label={tr('音の種類')}
              value={v.type}
              options={optionsFor(options)}
              onChange={type => set({ ...v, type })}
            />
          </Field>
          <Field name={tr('音源名')}>
            <input
              value={v.name}
              aria-label={tr('音源名')}
              maxLength={95}
              placeholder={tr('任意')}
              onChange={e => set({ ...v, name: e.target.value })}
            />
          </Field>
          <Field name={tr('時間')}>
            <NumberBox
              label={tr('生成時間')}
              value={v.duration}
              min={1}
              max={380}
              unit={tr('秒')}
              onChange={duration => set({ ...v, duration })}
            />
          </Field>
          {(v.type === 'music' || v.type === 'instrument') && (
            <Field name={tr('テンポ')}>
              <NumberBox
                label={tr('テンポ')}
                min={0}
                max={360}
                unit="BPM"
                value={v.bpm || 0}
                onChange={bpm => set({ ...v, bpm: Math.round(bpm) })}
              />
              <small>{tr('0 は自動')}</small>
            </Field>
          )}
          <Field name={tr('シード')}>
            <NumberBox
              label={tr('シード')}
              value={v.seed ?? -1}
              min={-1}
              max={2147483647}
              onChange={seed => set({ ...v, seed: Math.round(seed) })}
            />
            <small>{tr('−1 はランダム')}</small>
          </Field>
          <textarea
            rows={5}
            aria-label={tr('音の説明')}
            maxLength={8000}
            autoFocus
            disabled={busy === 'translate'}
            placeholder={
              v.type === 'sfx' ? tr('音源や響き、距離感を入力…') : tr('楽器や音色、雰囲気を入力…')
            }
            value={v.prompt}
            onChange={e => set({ ...v, prompt: e.target.value })}
          />
          {u.doc && (
            <div className="row">
              <Btn
                small
                icon={busy === 'translate' ? LoaderCircle : Languages}
                disabled={!!busy || !v.prompt.trim()}
                onClick={translate}
              >
                {tr('Codexで英訳')}
              </Btn>
              {v.idea && (
                <Btn small onClick={() => set({ ...v, prompt: v.idea!, idea: undefined })}>
                  {tr('原文に戻す')}
                </Btn>
              )}
            </div>
          )}
          <small>{tr('英語での入力を推奨。歌詞・読み上げは対象外です。')}</small>
          {error && <p className="warn">{error}</p>}
          {chosen && (
            <div className="chosenSound">
              <div className="row">
                <b className="truncate">{chosen.args.name}</b>
                <div className="spacer" />
                <Btn
                  small
                  icon={Repeat2}
                  label={tr('この条件を使う')}
                  onClick={() => set({ ...chosen.args, seed: chosen.seed ?? chosen.args.seed })}
                >
                  {tr('条件を使う')}
                </Btn>
              </div>
              <small>
                {date(chosen.date)}　{chosen.seed != null ? 'Seed ' + chosen.seed : ''}
              </small>
              {result ? (
                <>
                  <Wave data={result.wave || []} />
                  <audio key={result.id} src={media(result.id)} controls loop={loop} />
                  <Field name={tr('ループ再生')}>
                    <Toggle label={tr('ループ再生')} value={loop} onChange={repeat} />
                  </Field>
                </>
              ) : (
                <p className={chosen.state === 'error' ? 'warn' : 'note'}>{chosen.detail}</p>
              )}
            </div>
          )}
        </div>
        <div className="column soundList">
          <div className="row">
            <b>{tr('生成履歴')}</b>
            <span className="spacer" />
            <small>
              {pending.length} {tr('件待機')}
            </small>
            <Btn
              icon={u.sounds.paused ? Play : Pause}
              small
              onClick={() => control(u.sounds.paused ? 'resume' : 'pause')}
            >
              {u.sounds.paused ? tr('再開') : tr('次の生成を保留')}
            </Btn>
          </div>
          <div className="scroll">
            {active && tile(active)}
            {pending.map(tile)}
            {history.slice(0, shown).map(tile)}
            {history.length > shown && <Btn onClick={() => more(shown + 25)}>{tr('さらに表示')}</Btn>}
            {!jobs.length && <Empty icon={Music2} title={tr('生成履歴はありません')} />}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
