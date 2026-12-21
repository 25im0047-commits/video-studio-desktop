import { SourceCompare } from './History'
import { tr, optionsFor } from '../shared/locale'
import React, { useMemo, useState, useRef } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Diamond,
  Copy,
  RotateCcw,
  Save,
  SlidersHorizontal,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Code,
  Palette,
  Sparkles,
  BookmarkPlus,
  FolderOpen,
} from 'lucide-react'
import Prism from 'prismjs'
import 'prismjs/components/prism-c'
import 'prismjs/components/prism-glsl'
import { defaultShader } from '../render/shader'
import { exportModel } from './Looks'
import { MotionDemo } from './Library'
import { st, useStudio, useFrame, call } from './state'
import { Btn, cx, Field, Section, Color, NumberBox, Select, Toggle, drag, Dialog } from './common'
import {
  type Project,
  defaultCode,
  type Clip,
  type Key,
  type Param,
  type Values,
  clipSchema,
  labels,
  eases,
  active,
  clamp,
  end,
  codeTime,
} from '../shared/model'
import { cutFor } from '../shared/transition'
import { swapMedia } from '../shared/template'
import { paintMaterial, available, sample, setKey, trim, maxLen, evalKeys } from '../shared/edit'
import { fxLabels, intro } from '../render/effects'
import { materials } from '../render/stage'
export const propertyNames: Record<string, string> = {
  x: '位置 X',
  y: '位置 Y',
  w: '幅',
  h: '高さ',
  scale: '拡大率',
  rotation: '回転',
  opacity: '不透明度',
  volume: '音量',
  pan: 'パン',
  size: '文字サイズ',
  tracking: '字間',
  yaw: 'Y 回転',
  pitch: 'X 回転',
  roll: 'Z 回転',
  azimuth: '水平角',
  elevation: '仰角',
  distance: '距離',
  explode: '分解距離',
  light: '主光',
  amount: '強度',
  blur: 'ぼかし',
  metalness: '金属度',
  roughness: '粗さ',
  panX: '注視点 X',
  panY: '注視点 Y',
  fov: '画角',
  aperture: 'レンズぼけ',
  focus: 'ピント距離',
}
export function Inspector() {
  const u = useStudio(),
    f = useFrame(),
    c = u.first,
    s = u.seq,
    [key, choose] = useState('scale')
  const entries = u.library.entries.filter(e => !e.trash)
  if (!c)
    return (
      <div className="inspector scroll">
        <Section title={tr('シーケンス')}>
          <div className="bigName">{s.name}</div>
          <Field name={tr('解像度')}>
            {s.w} × {s.h}
          </Field>
          <Field name={tr('フレームレート')}>{s.fps} fps</Field>
          <Field name={tr('長さ')}>
            <code>{codeTime(u.total, s.fps)}</code>
          </Field>
          <Field name={tr('背景')}>
            <Color value={s.bg} onChange={v => u.edit(q => (q.bg = v), '背景', 'bg')} />
          </Field>
          <Btn className="wide" icon={SlidersHorizontal} onClick={() => u.show('project')}>
            {tr('プロジェクト設定')}
          </Btn>
          <Btn className="wide" icon={Copy} onClick={() => u.show('ratio')}>
            {tr('別の比率で作成')}
          </Btn>
        </Section>
        <Section title={tr('ブランド')}>
          <Select
            value={u.doc.brand || ''}
            options={{
              '': tr('指定なし'),
              ...Object.fromEntries(entries.filter(e => e.type === 'brand').map(e => [e.id, e.name])),
            }}
            onChange={v => u.edit((_, d) => (d.brand = v || undefined), 'ブランド')}
          />
          <Btn onClick={() => u.show('brand')}>{tr('ブランドを追加')}</Btn>
        </Section>
        <Section title={tr('制作メモ')}>
          <textarea
            value={u.doc.notes || ''}
            rows={4}
            placeholder={tr('映像の目的や伝えたいこと')}
            onChange={e => u.edit((_, d) => (d.notes = e.target.value), '制作メモ', 'note')}
          />
        </Section>
      </div>
    )
  const p = sample(c, f),
    a = u.assets[c.asset || ''],
    text = ['text', 'subtitle'].includes(c.kind),
    model = ['model', 'scene'].includes(c.kind)
  const isSound = c.kind === 'audio' || a?.audio,
    isVisual = !['camera', 'light', 'effect', 'transition', 'adjust', 'audio'].includes(c.kind)
  const locked = !available(s, c)
  const n = (k: string, def = 0) => Number(p[k] ?? def)
  const num = (k: string, label: string, min = -99999, max = 99999, step = 1, def = 0, range = false) => {
    const has = c.keys[k]?.some(v => v.f === f - c.start + c.phase)
    const toggleKey = () => {
      choose(k)
      u.update(q => {
        if (has) q.keys[k] = q.keys[k].filter(v => v.f !== f - q.start + q.phase)
        else setKey(q, k, clamp(f, q.start, end(q) - 1), n(k, def))
      }, 'キーフレーム')
    }
    return (
      <Field name={label} key={k}>
        {range && (
          <input
            type="range"
            aria-label={label}
            value={n(k, def)}
            min={min}
            max={max}
            step={step}
            onChange={e => u.prop(k, +e.target.value)}
          />
        )}
        <NumberBox value={n(k, def)} min={min} max={max} step={step} onChange={v => u.prop(k, v)} />
        <Btn
          small
          label={label + tr('のキーを切替')}
          className={cx('keyBtn', has && 'filled')}
          active={!!c.keys[k]?.length}
          icon={Diamond}
          onClick={toggleKey}
        />
      </Field>
    )
  }
  const color = (k: string, label: string, def = '#ffffff') => (
    <Field name={label} key={k}>
      <Color value={String(p[k] || def)} onChange={v => u.prop(k, v)} />
    </Field>
  )
  const select = (k: string, label: string, options: Record<string, string>, def = '') => (
    <Field name={label} key={k}>
      <Select value={String(p[k] ?? def)} options={options} onChange={v => u.prop(k, v)} />
    </Field>
  )
  const toggle = (k: string, label: string) => (
    <Field key={k} name={label}>
      <Toggle label={label} value={!!p[k]} onChange={v => u.prop(k, v)} />
    </Field>
  )
  const propertyOptions = Object.fromEntries(
    [...new Set([...Object.keys(p).filter(k => typeof p[k] === 'number'), ...Object.keys(c.keys)])].map(
      k => [k, tr(propertyNames[k] || k)],
    ),
  )
  const resetPos = () =>
    u.update(q => {
      Object.assign(q.p, { x: s.w / 2, y: s.h / 2, scale: 1, rotation: 0, opacity: 1 })
      for (const k of ['x', 'y', 'scale', 'rotation', 'opacity']) delete q.keys[k]
    }, '変形をリセット')
  const choices = (kind: string) => ({
    '': tr('なし'),
    ...Object.fromEntries(
      u
        .picker()
        .filter(x => x.kind === kind)
        .map(x => [x.id, x.name]),
    ),
  })
  const preset: Record<string, Values> = {
    正面: { azimuth: 0, elevation: 0, distance: 3.3 },
    俯瞰: { azimuth: 42, elevation: 40, distance: 3.8 },
    マクロ: { distance: 2.45, fov: 22, aperture: 0.009, focus: 1.86 },
    ターンテーブル: { turn: 36 },
    浮遊: { float: 0.1, shadow: true, turn: 18 },
    周回: { orbit: 40 },
    スタジオ: {
      floor: true,
      floorColor: '#242631',
      light: 3,
      lightX: -4,
      lightY: 5,
      ambient: 0.35,
      rim: 5,
      shadow: true,
    },
    ハイキー: { floor: true, floorColor: '#eeeeee', light: 4, ambient: 2, rim: 1 },
    逆光: { light: 1, lightY: 1, ambient: 0.25, rim: 8, exposure: 0.95 },
  }
  return (
    <div className="inspector scroll" key={c.id}>
      <div className="clipTitle">
        <b>{tr(labels[c.kind])}</b>
        <input
          value={c.name}
          onChange={e => u.update(q => (q.name = e.target.value), '名前', 'name')}
          onBlur={() => {
            if (!c.name.trim()) u.update(q => (q.name = tr(labels[c.kind])))
          }}
        />
        <Btn icon={BookmarkPlus} label={tr('演出に登録')} small onClick={() => u.show('preset', c)} />
      </div>
      {locked && (
        <Btn icon={Lock} className="wide" disabled={u.track.locked} onClick={() => u.command('lock')}>
          {u.track.locked ? tr('レイヤーがロック中です') : tr('ロック解除')}
        </Btn>
      )}
      {u.selected.length > 1 && (
        <p className="note">
          {u.selected.length} {tr('件選択中。ここでは先頭の項目を編集します。')}
        </p>
      )}
      <fieldset disabled={locked}>
        {text && (
          <Section title={tr('テキスト')}>
            <textarea
              aria-label={tr('テキスト本文')}
              rows={3}
              value={String(p.text ?? '')}
              onChange={e => u.prop('text', e.target.value)}
            />
            {toggle('wrap', tr('自動改行'))}
            {select(
              'font',
              tr('書体'),
              Object.fromEntries(
                [
                  'Hiragino Sans',
                  'Hiragino Mincho ProN',
                  'YuGothic',
                  'Helvetica Neue',
                  'Avenir Next',
                  'Futura',
                  'Georgia',
                  'Impact',
                  'Menlo',
                  'Arial Black',
                  'Times New Roman',
                ].map(k => [k, k]),
              ),
            )}
            {Object.keys(choices('font')).length > 1 &&
              select('fontAsset', tr('読込フォント'), choices('font'))}
            {num('size', tr('サイズ'), 1, 1200, 1, 64)}
            {select('weight', tr('太さ'), {
              '300': tr('細字'),
              '400': tr('標準'),
              '500': tr('中'),
              '600': tr('やや太字'),
              '700': tr('太字'),
              '800': tr('極太'),
              '900': tr('黒字'),
            })}
            <Field name={tr('整列')}>
              {['left', 'center', 'right'].map((v, i) => (
                <Btn
                  key={v}
                  label={[tr('左揃え'), tr('中央揃え'), tr('右揃え')][i]}
                  icon={[AlignLeft, AlignCenter, AlignRight][i]}
                  active={p.align === v}
                  onClick={() => u.prop('align', v)}
                />
              ))}
            </Field>
            {color('color', tr('文字色'))}
            {num('tracking', tr('字間'), -40, 250, 0.5)}
            {num('lineHeight', tr('行間'), 0.2, 5, 0.05, 1.23)}
            {num('outline', tr('縁取り'), 0, 120, 1)}
            {Number(p.outline) > 0 && color('stroke', tr('縁の色'), '#151519')}
            {toggle('shadow', tr('影'))}
            {toggle('panel', tr('背景帯'))}
            {!!p.panel && color('panelColor', tr('帯の色'), '#101015')}
          </Section>
        )}
        {c.kind === 'transition' && (
          <Section title={tr('切り替え')}>
            {toggle('between', tr('カットをつなぐ'))}
            {p.between ? (
              <>
                {select('transitionTrack', tr('映像レイヤー'), {
                  '': tr('自動'),
                  ...Object.fromEntries(s.tracks.map(t => [t.id, t.name])),
                })}
                <small>
                  {cutFor(s, c)
                    ? [cutFor(s, c)!.a.name, cutFor(s, c)!.b.name].join(' → ')
                    : tr('切り替えを2つのクリップの境界に重ねてください。')}
                </small>
              </>
            ) : (
              color('color', tr('カラー'))
            )}
          </Section>
        )}
        {c.kind === 'shape' && (
          <Section title={tr('図形')}>
            {select('shape', tr('形状'), {
              rect: tr('長方形'),
              ellipse: tr('楕円'),
              triangle: tr('三角形'),
            })}
            {color('color', tr('塗り'))}
            {num('radius', tr('角丸'), 0, 500)}
            {num('line', tr('線幅'), 0, 100)}
            {p.fx === 'bars' && (
              <input
                value={String(p.values || '')}
                onChange={e => u.prop('values', e.target.value)}
                placeholder={tr('数値をカンマ区切り')}
              />
            )}
          </Section>
        )}
        {(text || c.kind === 'shape') && (
          <div className="blockBody">
            {toggle('gradient', tr('グラデーション'))}
            {!!p.gradient && color('color2', tr('終点色'), '#77ccff')}
          </div>
        )}
        {c.kind === 'code' && (
          <Section
            title={tr('カスタム演出')}
            action={
              <Btn icon={Code} small onClick={() => u.show('code')}>
                {tr('コード編集')}
              </Btn>
            }
          >
            {c.codeSpace && (
              <Field name={tr('演出の座標')}>
                <span>
                  {Math.round(c.codeSpace.w)} × {Math.round(c.codeSpace.h)} · {c.codeSpace.fps} fps
                </span>
                <Btn
                  small
                  onClick={() =>
                    u.update(q => {
                      delete q.codeSpace
                    }, '枠の座標を使用')
                  }
                >
                  {tr('枠に合わせる')}
                </Btn>
              </Field>
            )}
            {c.params?.map(v => (
              <Parameter key={v.key} param={v} p={p} num={num} />
            ))}
          </Section>
        )}
        {model && (
          <Section title={tr('3D スタジオ')}>
            {c.kind === 'scene' &&
              select('geometry', tr('立体'), {
                knot: tr('トーラス結び目'),
                sphere: tr('球'),
                box: tr('立方体'),
                ring: tr('リング'),
                diamond: tr('正二十面体'),
              })}
            <div className="wrap">
              {Object.keys(preset).map(k => (
                <Btn
                  className="chip"
                  key={k}
                  onClick={() => u.update(q => Object.assign(q.p, preset[k]), '撮影プリセット')}
                >
                  {tr(k)}
                </Btn>
              ))}
            </div>
            <Field name={tr('部品')}>
              <Select
                value={String(u.part)}
                options={{
                  '-1': tr('モデル全体'),
                  ...Object.fromEntries(u.parts.map((v, i) => [String(i), v])),
                }}
                onChange={v => {
                  u.part = Number(v)
                  u.face = -1
                  u.bump()
                }}
              />
            </Field>
            <Paint c={c} p={p} choices={choices('image')} />
            {u.part >= 0 &&
              ['dx', 'dy', 'dz', 'spin', 'zoom'].map((v, i) => {
                const k = 'part.' + u.part + '.' + v
                return num(
                  k,
                  [tr('部品 X'), tr('部品 Y'), tr('部品 Z'), tr('部品回転'), tr('部品倍率')][i],
                  -360,
                  360,
                  i === 3 ? 1 : 0.01,
                  Number(c.parts?.[u.part]?.[v] ?? (i === 4 ? 1 : 0)),
                )
              })}
            <Btn
              icon={Sparkles}
              onClick={() => {
                u.startChat(tr('このモデルを部品ごとに着色してください。'), [], 'direct', 'model')
              }}
            >
              {tr('AIで着色')}
            </Btn>
            {num('yaw', tr('Y 回転'), -3600, 3600)}
            {num('pitch', tr('X 回転'), -3600, 3600)}
            {num('roll', tr('Z 回転'), -3600, 3600)}
            {c.kind === 'model' && (
              <>
                {num('animRate', tr('内蔵アニメ速度'), 0, 12, 0.01, 1)}
                {num('animOffset', tr('内蔵開始 秒'), 0, 7200, 0.01, 0)}
              </>
            )}
            {num('turn', tr('回転 °/秒'), -720, 720)}
            {num('float', tr('浮遊'), 0, 2, 0.01, 0, true)}
            {u.parts.length > 1 ? (
              <>
                {num('explode', tr('分解距離'), 0, 4, 0.01, 0, true)}
                {num('explodeSpeed', tr('分解速度'), 0.05, 50, 0.05, 1)}
                {num('delay', tr('部品間隔'), 0, 10, 0.01)}
                {toggle('assemble', tr('組み立て'))}
                {toggle('reverseOrder', tr('順番を反転'))}
                {u.part >= 0 &&
                  num(
                    'part.' + u.part + '.order',
                    tr('部品の順番'),
                    0,
                    u.parts.length - 1,
                    1,
                    Number(c.parts?.[u.part]?.order ?? u.part),
                  )}
                {select('explodeEase', tr('分解の補間'), {
                  '': tr('一定'),
                  smooth: tr('加速・減速'),
                  out: tr('減速'),
                })}
                {select('axis', tr('分解方向'), {
                  '': tr('放射状'),
                  x: tr('X 軸'),
                  y: tr('Y 軸'),
                  z: tr('Z 軸'),
                })}
              </>
            ) : (
              <small>{tr('分解には複数の部品が必要です')}</small>
            )}
            <div className="wrap">
              <Btn
                icon={Palette}
                onClick={() => {
                  u.stop()
                  u.show('looks')
                }}
              >
                {tr('仕上げを比較')}
              </Btn>
              <Btn icon={Save} onClick={exportModel}>
                {tr('GLBに保存')}
              </Btn>
            </div>
            <Btn icon={BookmarkPlus} onClick={() => u.show('preset', c)}>
              {tr('別バージョンとして保存')}
            </Btn>
          </Section>
        )}
        {(model || c.kind === 'camera') && (
          <Section title={tr('カメラ')}>
            {num('azimuth', tr('水平角'), -3600, 3600)}
            {num('elevation', tr('仰角'), -89, 89)}
            {num('distance', tr('距離'), 0.3, 25, 0.02)}
            {num('fov', tr('画角'), 6, 110)}
            {num('orbit', tr('周回 °/秒'), -360, 360)}
            {num('panX', tr('注視点 X'), -20, 20, 0.01)}
            {num('panY', tr('注視点 Y'), -20, 20, 0.01)}
            {num('aperture', tr('レンズぼけ'), 0, 0.08, 0.001, 0, true)}
            {num('focus', tr('ピント距離'), 0.01, 35, 0.01, n('distance', 3.5))}
          </Section>
        )}
        {(model || c.kind === 'light') && (
          <Section title={tr('照明と環境')}>
            {color('lightColor', tr('光の色'))}
            {num('light', tr('主光'), 0, 20, 0.1, 3, true)}
            {num('lightX', tr('光源 X'), -20, 20, 0.1)}
            {num('lightY', tr('光源 Y'), -20, 20, 0.1)}
            {num('lightZ', tr('光源 Z'), -20, 20, 0.1, 3)}
            {num('ambient', tr('環境光'), 0, 10, 0.1)}
            {num('rim', tr('逆光'), 0, 20, 0.1, 2.5)}
            {num('exposure', tr('露出'), 0.1, 4, 0.05, 1.1)}
            {num('reflection', tr('反射'), 0, 5, 0.05, 1.1)}
            {model && (
              <>
                {select('hdri', 'HDRI', choices('texture'))}
                {toggle('environment', tr('背景に表示'))}
                {toggle('floor', tr('床'))}
                {!!p.floor && (
                  <>
                    {color('floorColor', tr('床色'), '#22242c')}
                    {toggle('sweep', tr('背景を床とつなぐ'))}
                  </>
                )}
                {num('floorY', tr('床の高さ'), -6, 3, 0.01, -0.94)}
                {toggle('shadow', tr('影'))}
              </>
            )}
          </Section>
        )}
        {a && (
          <Section title={tr('元の素材')}>
            <Field name={tr('差し替え')}>
              <Select
                label={tr('素材を差し替え')}
                value={a.id}
                options={Object.fromEntries(
                  u
                    .picker()
                    .filter(x => x.kind === c.kind && !x.playback)
                    .sort((x, y) => y.date - x.date)
                    .map(x => [x.id, x.name]),
                )}
                onChange={id => {
                  u.part = -1
                  u.face = -1
                  u.update(q => swapMedia(s, q, u.assets[id]), '素材を差し替え')
                }}
              />
            </Field>
            {c.kind === 'model' && <small>{tr('差し替えると部品・面の設定がリセットされます。')}</small>}
            {(c.kind === 'video' || c.kind === 'image') && (
              <>
                {select('fit', tr('枠との合わせ方'), {
                  '': tr('枠に伸縮'),
                  cover: tr('枠を埋める'),
                  contain: tr('全体を表示'),
                })}
                {p.fit === 'cover' && (
                  <>
                    {num('anchorX', tr('切り抜き X'), 0, 1, 0.01, 0.5, true)}
                    {num('anchorY', tr('切り抜き Y'), 0, 1, 0.01, 0.5, true)}
                  </>
                )}
              </>
            )}
          </Section>
        )}
        {isVisual && (
          <Section
            title={tr('変形')}
            action={<Btn small label={tr('変形をリセット')} icon={RotateCcw} onClick={resetPos} />}
          >
            {num('x', tr('位置 X'))}
            {num('y', tr('位置 Y'))}
            {num('scale', tr('拡大率'), 0.01, 12, 0.01, 1, true)}
            {num('rotation', tr('回転'), -36000, 36000, 0.5)}
            {num('w', tr('幅'), 1, 50000)}
            {num('h', tr('高さ'), 1, 50000)}
            {toggle('flipX', tr('左右反転'))}
          </Section>
        )}
        {!['audio', 'light', 'camera'].includes(c.kind) && (
          <Section title={tr('合成')}>
            {num('opacity', tr('不透明度'), 0, 1, 0.01, 1, true)}
            {select('blend', tr('描画モード'), {
              'source-over': tr('通常'),
              multiply: tr('乗算'),
              screen: tr('スクリーン'),
              overlay: tr('オーバーレイ'),
              lighter: tr('加算'),
              difference: tr('差の絶対値'),
              'soft-light': tr('ソフトライト'),
            })}
            {isVisual && toggle('mask', tr('楕円マスク'))}
          </Section>
        )}
        {isSound && (
          <Section title={tr('オーディオ')}>
            {num('volume', tr('音量'), 0, 5, 0.01, 1, true)}
            {num('pan', tr('パン'), -1, 1, 0.01, 0, true)}
            {num('fadeIn', tr('フェードイン'), 0, 600, 0.05)}
            {num('fadeOut', tr('アウト'), 0, 600, 0.05)}
            {toggle('mute', tr('ミュート'))}
            {!!a?.peak && (
              <>
                <Btn onClick={() => u.prop('volume', Math.min(5, 0.89 / a.peak!))}>
                  {tr('ピークを −1 dB に調整')}
                </Btn>
                {a.peak * n('volume') > 1 && (
                  <small className="warn">{tr('音割れの可能性があります')}</small>
                )}
              </>
            )}
          </Section>
        )}
        <Section title={tr('タイミング')}>
          <Field name={tr('開始フレーム')}>
            <NumberBox
              value={c.start}
              min={0}
              max={1e8}
              onChange={v => u.update(q => (q.start = Math.round(v)), '開始', 'start')}
            />
          </Field>
          <Field name={tr('終了フレーム')}>
            <NumberBox
              value={end(c)}
              min={c.start + 1}
              max={1e8}
              onChange={v =>
                u.update(q => trim(q, s, 'right', Math.round(v) - end(q), u.assets), '終了', 'end')
              }
            />
          </Field>
          <Field name={tr('長さ')}>
            <NumberBox
              value={c.len / s.fps}
              min={1 / s.fps}
              step={1 / s.fps}
              unit={tr('秒')}
              onChange={v =>
                u.update(q => trim(q, s, 'right', Math.round(v * s.fps) - q.len, u.assets), '長さ', 'len')
              }
            />
          </Field>
          {(c.kind === 'video' || c.kind === 'audio') && (
            <>
              <Field name={tr('再生速度')}>
                <NumberBox
                  value={c.speed}
                  min={0.0625}
                  max={16}
                  step={0.05}
                  unit="×"
                  onChange={v =>
                    u.update(
                      q => {
                        const old = q.speed
                        q.speed = v
                        q.len = clamp(Math.round((q.len * old) / v), 1, maxLen(q, s, u.assets))
                      },
                      '速度',
                      'speed',
                    )
                  }
                />
              </Field>
              {toggle('loop', tr('素材ループ'))}
            </>
          )}
        </Section>
        {isVisual && (
          <Section title={tr('アニメーション')}>
            {(['enter', 'exit'] as const).map((k, i) => (
              <React.Fragment key={k}>
                {select(k, i ? tr('退場') : tr('登場'), {
                  '': tr('なし'),
                  ...Object.fromEntries(intro.map(x => [x, tr(fxLabels[x])])),
                })}
                {!!p[k] && num(i ? 'outTime' : 'inTime', tr('秒数'), 0.01, 30, 0.05, 0.45)}
              </React.Fragment>
            ))}
          </Section>
        )}
        {!['audio', 'camera', 'light'].includes(c.kind) && (
          <Section title={tr('エフェクト')}>
            {select('fx', tr('種類'), {
              '': tr('なし'),
              ...Object.fromEntries(
                (c.kind === 'transition'
                  ? intro
                  : Object.keys(fxLabels).filter(k => !intro.includes(k))
                ).map(k => [k, tr(fxLabels[k])]),
              ),
            })}
            {c.kind === 'transition' ? null : !!p.fx && num('amount', tr('強度'), 0, 1, 0.01, 0.5, true)}
            {p.fx === 'chroma' && color('keyColor', tr('キー色'), '#00ff00')}
            {['kinetic', 'type', 'letters'].includes(String(p.fx)) &&
              num('rate', tr('文字 / 秒'), 1, 150, 1, 17)}
            {num('brightness', tr('明るさ'), 0, 3, 0.01, 1)}
            {num('saturation', tr('彩度'), 0, 4, 0.01, 1)}
            {num('contrast', tr('コントラスト'), 0, 4, 0.01, 1)}
            {num('hue', tr('色相'), -360, 360, 1, 0)}
            {num('blur', tr('ぼかし'), 0, 100, 0.2)}
          </Section>
        )}
        <Section title={tr('キーフレーム')}>
          <Select value={key} options={propertyOptions} onChange={choose} />
          <Curve c={c} name={key} f={f} />
          {toggle('repeat', tr('キーループ'))}
        </Section>
        <Btn className="wide" icon={BookmarkPlus} onClick={() => u.show('preset', c)}>
          {tr('演出ライブラリへ保存')}
        </Btn>
      </fieldset>
    </div>
  )
}

function Parameter({ param: r, p, num }: { param: Param; p: Values; num: any }) {
  const k = r.key,
    v = p[k],
    set = (value: any) => st.prop(k, value)
  if (r.type === 'number' || r.type === 'range')
    return num(k, r.label, r.min, r.max, r.step, 0, r.type === 'range')
  if (r.type === 'vector') return <>{['X', 'Y', 'Z'].map(q => num(k + q, r.label + ' ' + q))}</>
  if (r.type === 'curve')
    return (
      <Section title={r.label}>
        <Curve c={st.first!} name={k} f={st.head} />
      </Section>
    )
  return (
    <Field name={r.label}>
      {r.type === 'color' ? (
        <Color value={String(v || '#ffffff')} onChange={set} />
      ) : r.type === 'checkbox' ? (
        <Toggle value={!!v} onChange={set} />
      ) : r.type === 'asset' || r.type === 'select' ? (
        <Select
          options={
            r.type === 'asset'
              ? {
                  '': tr('なし'),
                  ...Object.fromEntries(
                    st
                      .picker()
                      .filter(a => a.kind === 'image')
                      .map(a => [a.id, a.name]),
                  ),
                }
              : r.options || []
          }
          value={String(v || '')}
          onChange={set}
        />
      ) : (
        <input value={String(v ?? '')} onChange={e => set(e.target.value)} />
      )}
    </Field>
  )
}
function Paint({ c, p, choices }: { c: Clip; p: Values; choices: Record<string, string> }) {
  const i = st.part,
    idx = i + ':' + st.face,
    face = st.face >= 0 && i >= 0
  const data = { ...p, ...c.parts?.[i] }
  const patch = (values: Values) =>
    st.update(
      q => {
        paintMaterial(q, i, values)
      },
      'マテリアル',
      'paint',
    )
  return (
    <div className="paint">
      {face ? (
        <>
          <Field name={tr('面 ') + st.face}>
            <Color
              value={c.faces?.[idx] || String(data.color)}
              onChange={v => {
                st.showFaces = false
                st.update(
                  q => {
                    q.faces ??= {}
                    for (const f of st.faces) q.faces[i + ':' + f] = v
                  },
                  '面の色',
                  'face' + i + '/' + st.faceSerial,
                )
              }}
            />
            <Btn
              icon={RotateCcw}
              label={tr('面の色を戻す')}
              onClick={() =>
                st.update(q => {
                  if (q.faces) for (const f of st.faces) delete q.faces[i + ':' + f]
                })
              }
            />
          </Field>
          <Field name={tr('境界角度')}>
            <NumberBox
              min={0}
              max={180}
              unit="°"
              value={st.faceAngle}
              onChange={v => {
                st.faceAngle = v
                st.bump()
              }}
            />
          </Field>
          <Btn
            onClick={() => {
              try {
                const group = st.renderer?.expandFaces() || []
                st.faces = Array.from(new Set([...st.faces, ...group]))
                st.showFaces = true
                st.bump()
              } catch (e) {
                st.fail(e)
              }
            }}
          >
            {tr('つながる面を選択')}
          </Btn>
          <Field name={tr('選択を表示')}>
            <code className="faceCount">{st.faces.length}</code>
            <Toggle
              value={st.showFaces}
              label={tr('選択を表示')}
              onChange={v => {
                st.showFaces = v
                st.bump()
              }}
            />
            <Btn
              small
              disabled={st.faces.length < 2}
              onClick={() => {
                st.faces = [st.face]
                st.showFaces = true
                st.bump()
              }}
            >
              {tr('1面に戻す')}
            </Btn>
          </Field>
          <small>{tr('Shiftクリックで追加・解除')}</small>
          <Btn
            onClick={() => {
              st.face = -1
              st.pick = '移動'
              st.bump()
            }}
          >
            {tr('面の操作を終了')}
          </Btn>
        </>
      ) : (
        <>
          <Field name={tr('材質')}>
            <Select
              options={{
                '': tr('プリセットを適用'),
                ...Object.fromEntries(Object.keys(materials).map(k => [k, tr(k)])),
              }}
              value=""
              onChange={v =>
                v &&
                patch({
                  transmission: 0,
                  emission: 0,
                  coat: 0,
                  sheen: 0,
                  anisotropy: 0,
                  pattern: '',
                  texture: '',
                  alpha: 1,
                  ...materials[v],
                })
              }
            />
          </Field>
          <Field name={tr('色')}>
            <Color value={String(data.color)} onChange={color => patch({ color })} />
            <Toggle
              label={tr('元の材質と切替')}
              value={!!data.paint}
              onChange={paint => patch({ paint })}
            />
          </Field>
          {['roughness', 'metalness', 'emission', 'transmission', 'alpha'].map((k, j) => (
            <Field name={[tr('粗さ'), tr('金属度'), tr('発光'), tr('透過'), tr('濃度')][j]} key={k}>
              <input
                type="range"
                min="0"
                max={j === 2 ? 5 : 1}
                step=".01"
                value={Number(data[k] ?? (j === 4 ? 1 : 0))}
                onChange={e => patch({ [k]: +e.target.value })}
              />
              <code>{Number(data[k] ?? (j === 4 ? 1 : 0)).toFixed(2)}</code>
            </Field>
          ))}
          <Field name={tr('テクスチャ')}>
            <Select
              value={String(data.texture || '')}
              options={choices}
              onChange={texture => patch({ texture })}
            />
          </Field>
          <Btn
            onClick={() =>
              st.show('material', {
                color: data.color,
                roughness: data.roughness,
                metalness: data.metalness,
                emission: data.emission || 0,
                transmission: data.transmission || 0,
                texture: data.texture || '',
                alpha: data.alpha ?? 1,
              })
            }
          >
            {tr('材質を登録')}
          </Btn>
        </>
      )}
    </div>
  )
}
function Curve({ c, name, f }: { c: Clip; name: string; f: number }) {
  const a = c.keys[name] || [],
    local = f - c.start + c.phase
  const idx = a.findIndex(x => x.f === local),
    k = a[idx]
  const min = Math.min(0, ...a.map(x => x.v)),
    max = Math.max(min + 1, ...a.map(x => x.v))
  const px = (n: number) => 10 + (240 * (n - c.phase)) / Math.max(c.len - 1, 1),
    py = (n: number) => 90 - ((n - min) / (max - min)) * 80
  const set = (fn: (x: Key) => void) =>
    st.update(
      q => {
        fn(q.keys[name][idx])
        q.keys[name].sort((a, b) => a.f - b.f)
      },
      'キーフレーム',
      'curve',
    )
  const move = (n: number) => {
    if (!k) return
    const target = clamp(Math.round(n), 0, c.len - 1) + c.phase
    if (!a.some(v => v.f === target) && target >= 0) {
      set(v => (v.f = target))
      st.seek(target - c.phase + c.start)
    }
  }
  const b = k?.curve || [0.25, 0.1, 0.25, 1]
  return (
    <div className="curve">
      <div className="row">
        <Btn
          icon={ChevronLeft}
          label={tr('前のキー')}
          disabled={!a.some(x => x.f < local)}
          onClick={() => st.seek(a.filter(x => x.f < local).at(-1)!.f - c.phase + c.start)}
        />
        <Btn
          icon={Diamond}
          active={!!k}
          onClick={() =>
            st.update(q => {
              if (k) q.keys[name].splice(idx, 1)
              else setKey(q, name, clamp(f, c.start, end(c) - 1), Number(sample(q, f)[name] ?? 0))
            }, 'キーフレーム')
          }
        >
          {k ? tr('キーを削除') : tr('キーを追加')}
        </Btn>
        <Btn
          icon={ChevronRight}
          label={tr('次のキー')}
          disabled={!a.some(x => x.f > local)}
          onClick={() => st.seek(a.find(x => x.f > local)!.f - c.phase + c.start)}
        />
      </div>
      {a.length > 0 && (
        <svg
          className="graph"
          viewBox="0 0 260 100"
          onPointerDown={e => {
            const r = e.currentTarget.getBoundingClientRect()
            st.seek(
              c.start + clamp((((e.clientX - r.left) * 260) / r.width - 10) / 240, 0, 1) * (c.len - 1),
            )
          }}
        >
          <path
            d={Array.from({ length: 121 }, (_, i) => {
              const f = (i * (c.len - 1)) / 120 + c.phase
              return (i ? 'L' : 'M') + px(f) + ' ' + py(evalKeys(a, f))
            }).join(' ')}
            stroke="var(--accent)"
            fill="none"
            strokeWidth="2"
          />
          <path d={'M' + px(local) + ' 0V100'} stroke="var(--head)" />
          {a.map((v, i) => (
            <circle
              key={i}
              cx={px(v.f)}
              cy={py(v.v)}
              r={5}
              fill={idx === i ? 'var(--head)' : 'var(--text)'}
              onPointerDown={e => {
                st.seek(c.start + v.f - c.phase)
                const rect = e.currentTarget.ownerSVGElement!.getBoundingClientRect(),
                  doc = st.doc
                drag(
                  e,
                  (x, y) => {
                    const d = structuredClone(doc),
                      list = active(d).clips.find(z => z.id === c.id)!.keys[name]
                    const t = clamp(
                      Math.round(((((x - rect.left) * 260) / rect.width - 10) * (c.len - 1)) / 240) +
                        c.phase,
                      Math.max(0, (a[i - 1]?.f ?? -1) + 1),
                      (a[i + 1]?.f ?? c.phase + c.len) - 1,
                    )
                    list[i].f = t
                    list[i].v = +(
                      min +
                      ((90 - ((y - rect.top) * 100) / rect.height) * (max - min)) / 80
                    ).toFixed(4)
                    st.draft = d
                    st.seek(c.start + t - c.phase)
                    st.bump()
                  },
                  cancel => {
                    const next = st.draft
                    st.draft = undefined
                    if (next && !cancel) st.commit(doc, next, 'キー移動')
                    else st.bump()
                  },
                )
              }}
            />
          ))}
        </svg>
      )}
      {k && (
        <>
          <div className="row">
            <NumberBox label={tr('位置')} value={k.f - c.phase} onChange={move} min={0} max={c.len - 1} />
            <NumberBox label={tr('値')} step={0.01} value={k.v} onChange={n => set(v => (v.v = n))} />
          </div>
          <Select value={k.e} options={optionsFor(eases)} onChange={e => set(v => (v.e = e as Key['e']))} />
          {k.e === 'bezier' && (
            <>
              <svg className="graph" viewBox="0 0 240 118">
                <path
                  stroke="var(--muted)"
                  fill="none"
                  d={
                    'M10 104 L' +
                    (10 + b[0] * 220) +
                    ' ' +
                    (104 - b[1] * 90) +
                    ' M230 14 L' +
                    (10 + b[2] * 220) +
                    ' ' +
                    (104 - b[3] * 90)
                  }
                />
                <path
                  stroke="var(--accent)"
                  strokeWidth="2"
                  fill="none"
                  d={
                    'M10 104 C' +
                    (10 + b[0] * 220) +
                    ' ' +
                    (104 - b[1] * 90) +
                    ' ' +
                    (10 + b[2] * 220) +
                    ' ' +
                    (104 - b[3] * 90) +
                    ' 230 14'
                  }
                />
                {[0, 2].map(i => (
                  <circle
                    key={i}
                    r={6}
                    fill="var(--accent)"
                    cx={10 + b[i] * 220}
                    cy={104 - b[i + 1] * 90}
                    onPointerDown={e => {
                      const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect()
                      drag(e, (x, y) =>
                        set(v => {
                          v.curve = [...b] as Key['curve']
                          v.curve![i] = clamp((((x - r.left) * 240) / r.width - 10) / 220, 0, 1)
                          v.curve![i + 1] = clamp((104 - ((y - r.top) * 118) / r.height) / 90, -1, 2)
                        }),
                      )
                    }}
                  />
                ))}
              </svg>
            </>
          )}
        </>
      )}
    </div>
  )
}
export function CodeDialog() {
  const c = st.first!,
    [code, setCode] = useState(c.code || ''),
    [params, setParams] = useState(JSON.stringify(c.params || [], null, 2)),
    [mode, setMode] = useState('演出'),
    [error, err] = useState('')
  const [lang, language] = useState(c.p.language === 'glsl' ? 'glsl' : 'javascript')
  const [versions, setVersions] = useState<{ id: string; rev: number; reason: string }[]>([]),
    [revision, setRevision] = useState(''),
    [comparison, compare] = useState(c.code || '')
  const compareRequest = useRef(0)
  const [preview, show] = useState<Clip>()
  const hi = useMemo(() => Prism.highlight(code, Prism.languages[lang], lang), [code, lang])
  const pre = useRef<HTMLPreElement>(null),
    file = useRef<HTMLInputElement>(null)
  const edited = () => {
    const list = JSON.parse(params)
    if (!Array.isArray(list) || list.some(v => !v.key || !v.type || !v.label))
      throw Error(tr('パラメーターにはkey・label・typeが必要です'))
    return clipSchema.parse({ ...c, p: { ...c.p, language: lang }, code, params: list })
  }
  function save() {
    try {
      const next = edited()
      st.update(q => Object.assign(q, next), 'コード編集')
      st.show()
      return true
    } catch (e) {
      err(String(e))
    }
  }
  async function tab(k: string) {
    err('')
    try {
      if (k === 'プレビュー') show(edited())
      if (k === '変更比較') setVersions((await call('history', st.current)).slice(0, 100))
      setMode(k)
    } catch (e) {
      err(String(e))
    }
  }
  async function compareWith(v: string) {
    const token = ++compareRequest.current
    setRevision(v)
    if (!v) {
      compare(c.code || '')
      return
    }
    const d: Project = await call('version', { key: st.current, id: v })
    if (token !== compareRequest.current) return
    compare(
      d.sequences.find(s => s.id === st.seq.id)?.clips.find(q => q.id === c.id)?.code ??
        tr('この版にはクリップがありません'),
    )
  }
  async function write() {
    try {
      await st.save()
      await call('saveSource', { clip: c.id, project: st.current, code, language: lang })
      st.notice(tr('プロジェクトの code に保存しました'))
    } catch (e) {
      err(String(e))
    }
  }
  return (
    <Dialog
      title={tr('カスタム演出')}
      size="large"
      actions={
        <>
          <Btn
            icon={Sparkles}
            onClick={() => {
              if (!save()) return
              st.startChat(tr('選択した演出のコードを確認し、エラーを修正してください。'))
            }}
          >
            {tr('AIに修正を依頼')}
          </Btn>
          <div className="spacer" />
          <Btn onClick={() => st.show()}>{tr('キャンセル')}</Btn>
          <Btn className="primary" onClick={save}>
            {tr('適用して確認')}
          </Btn>
        </>
      }
    >
      <div className="row wrap">
        {['演出', 'パラメーター', '変更比較', 'プレビュー'].map(k => (
          <Btn key={k} active={mode === k} onClick={() => tab(k)}>
            {tr(k)}
          </Btn>
        ))}
        <div className="spacer" />
        <Btn icon={FolderOpen} label={tr('コードを読み込む')} onClick={() => file.current?.click()} />
        <input
          hidden
          type="file"
          ref={file}
          accept=".js,.txt,.frag,.glsl"
          onChange={async e => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!f) return
            if (f.size > 1200000) {
              err(tr('ファイルが大きすぎます'))
              return
            }
            setCode(await f.text())
            language(/\.(glsl|frag)$/i.test(f.name) ? 'glsl' : 'javascript')
            void tab('演出')
          }}
        />
        <Btn icon={Save} label={tr('ソースをプロジェクトに保存')} onClick={write} />
      </div>
      {mode === '演出' ? (
        <>
          <div className="row codeLang">
            <Select
              label={tr('言語')}
              value={lang}
              options={{ javascript: 'Canvas 2D', glsl: 'GLSL ES 3.00' }}
              onChange={v => {
                if (!code.trim() || code === defaultCode || code === defaultShader)
                  setCode(v === 'glsl' ? defaultShader : defaultCode)
                language(v)
              }}
            />
            <small>
              {lang === 'glsl'
                ? tr('mainImage(out vec4, in vec2)　uResolution · uTime · uFrame · uDuration · p_変数名')
                : tr('ctx · w · h · p · t 秒 · f フレーム · duration · random() · images')}
            </small>
          </div>
          <div className="codebox">
            <pre ref={pre} dangerouslySetInnerHTML={{ __html: hi + '\n' }} />
            <textarea
              aria-label={tr('演出のソース')}
              spellCheck={false}
              value={code}
              onScroll={e => {
                pre.current!.scrollTop = e.currentTarget.scrollTop
                pre.current!.scrollLeft = e.currentTarget.scrollLeft
              }}
              onChange={e => setCode(e.target.value)}
            />
          </div>
        </>
      ) : mode === 'パラメーター' ? (
        <textarea
          aria-label={tr('パラメーター定義')}
          className="codeParams"
          value={params}
          onChange={e => setParams(e.target.value)}
        />
      ) : mode === 'プレビュー' ? (
        <div className="samplePlayer">
          <MotionDemo large template={preview} />
        </div>
      ) : (
        <>
          <div className="row codeLang">
            <Select
              label={tr('比較元')}
              value={revision}
              options={{
                '': tr('今回の編集前'),
                ...Object.fromEntries(versions.map(v => [v.id, 'v' + v.rev + '　' + v.reason])),
              }}
              onChange={v => void compareWith(v).catch(e => err(String(e)))}
            />
            <small>{tr('左が比較元、右が編集中')}</small>
          </div>
          <SourceCompare key={revision} before={comparison} after={code} />
        </>
      )}
      {error && <p className="warn">{error}</p>}
    </Dialog>
  )
}
