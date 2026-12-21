import { Connections } from './Connections'
import { APISettings, ProviderSelect } from './Providers'
import { tr, optionsFor } from '../shared/locale'
import { useState, useEffect } from 'react'
import {
  SlidersHorizontal,
  FolderOpen,
  RefreshCw,
  HardDrive,
  CloudDownload,
  ShieldCheck,
  Keyboard,
  Plug,
  Sparkles,
  Folder,
  LoaderCircle,
} from 'lucide-react'
import { useStudio, layoutDefault, call } from './state'
import { Btn, Toggle, Dialog, NumberBox, Field, Select, cx } from './common'
import { defaults, type Prefs, size } from '../shared/model'
import { Account, ModelsSelect, scopes } from './AI'
import { MovieSettings } from './Finished'
import { Resolution } from './Project'
const groups = ['一般', 'AI・確認', '保存と容量', '外部ツール', '操作キー', 'アップデート', 'API接続と予算']
export function SettingsDialog() {
  const u = useStudio(),
    p = u.prefs,
    [tab, choose] = useState<number>(Number(u.meta) || 0),
    [stats, setStats] = useState<any>(),
    [note, set] = useState(''),
    [checking, check] = useState(false)
  const info = u.aiInfo!,
    cfg = info.config
  useEffect(() => choose(Number(u.meta) || 0), [u.meta])
  const providerModels = (review: boolean) => {
    const key = review ? 'check' : 'edit'
    return (
      <>
        <ModelsSelect
          apiMode
          review={review}
          {...cfg[key]}
          change={(model, effort) => void u.configureAI({ ...cfg, [key]: { model, effort } }).catch(u.fail)}
        />
        {!info.ready && (
          <Btn onClick={() => choose(6)}>
            {tr(info.status)} · {tr('API接続と予算')}
          </Btn>
        )}
      </>
    )
  }
  const [update, show] = useState<{ file: string; version: string } | undefined>(u.data.update)
  const refresh = async () => setStats(await call('stats'))
  const setPrefs = (patch: Partial<Prefs>) => u.prefsSet(patch)
  useEffect(() => {
    if (tab === 0 || tab === 2 || tab === 3) void refresh()
    if ((tab === 1 || tab === 3) && (!u.connection || (tab === 3 && !u.connection.mcp)))
      void u.connect(tab === 3)
  }, [tab])
  const toggle = (key: keyof Prefs, name: string) => (
    <Field name={name}>
      <Toggle value={!!p[key]} label={name} onChange={v => setPrefs({ [key]: v })} />
    </Field>
  )
  const num = (key: keyof Prefs, name: string, max: number, min = 0, unit = '') => (
    <Field name={name}>
      <NumberBox
        min={min}
        max={max}
        label={name}
        unit={unit}
        value={Number(p[key])}
        onChange={v => setPrefs({ [key]: Math.round(v) })}
      />
    </Field>
  )
  const use = (key: string, f: any) => {
    u.work(tr('設定を更新中'), async () => {
      u.data.prefs = await call(key, f)
      if (key === 'chooseTool') u.data.tools = await call('tools')
      if (key === 'updateDir') await checkUpdate()
      await refresh()
      u.bump()
    })
  }
  const inspect = async (fn: () => Promise<string>) => {
    check(true)
    set('')
    try {
      set(await fn())
    } catch (e) {
      set(String(e))
    } finally {
      check(false)
    }
  }
  const checkUpdate = (reveal = false) =>
    inspect(async () => {
      show(undefined)
      u.data.update = undefined
      u.bump()
      const result = await call('updates', reveal)
      show(result)
      u.data.update = result
      u.bump()
      return result
        ? tr('新しいバージョンがあります') + '　' + result.version
        : tr('利用できる更新ファイルはありません')
    })
  return (
    <Dialog
      title={tr('設定')}
      size="settings"
      actions={
        <>
          <small>VIDEO STUDIO　{u.data.version}</small>
          <div className="spacer" />
          <Btn className="primary" onClick={() => u.show()}>
            {tr('完了')}
          </Btn>
        </>
      }
    >
      <div className="settingsGrid">
        <nav>
          {groups.slice(0, u.data.verification ? 7 : 6).map((label, i) => (
            <Btn
              key={label}
              icon={[SlidersHorizontal, Sparkles, HardDrive, Plug, Keyboard, CloudDownload, Plug][i]}
              active={tab === i}
              onClick={() => {
                choose(i)
                set('')
              }}
            >
              {tr(label)}
            </Btn>
          ))}
        </nav>
        <div className="scroll" key={tab}>
          <h3>{tr(groups[tab])}</h3>
          {u.data.verification && tab === 6 && <APISettings models={() => choose(1)} />}
          {tab === 0 && (
            <div className="form">
              <Btn onClick={() => u.show('tour')}>{tr('チュートリアルと権限')}</Btn>
              <Field name={tr('外観')}>
                <Select
                  label={tr('外観')}
                  value={p.theme}
                  options={{ system: tr('システムに合わせる'), light: tr('ライト'), dark: tr('ダーク') }}
                  onChange={theme => setPrefs({ theme: theme as Prefs['theme'] })}
                />
              </Field>
              <Field name={tr('表示言語')}>
                <Select
                  label={tr('表示言語')}
                  options={{ ja: '日本語', en: 'English' }}
                  value={p.language}
                  onChange={v => {
                    set('')
                    void setPrefs({ language: v === 'en' ? 'en' : 'ja' })
                  }}
                />
              </Field>
              <Field name={tr('プレビュー')}>
                <Select
                  label={tr('プレビュー解像度')}
                  options={{ '1': tr('フル'), '0.75': '3/4', '0.5': '1/2', '0.25': '1/4' }}
                  value={String(p.quality)}
                  onChange={v => {
                    u.quality = +v
                    void setPrefs({ quality: +v })
                  }}
                />
              </Field>
              <Field name={tr('ワークスペース')}>
                <Btn
                  onClick={() => {
                    u.arrange(layoutDefault)
                    set(tr('パネルの配置を初期化しました'))
                  }}
                >
                  {tr('初期配置に戻す')}
                </Btn>
              </Field>
              <h4>{tr('新規プロジェクト')}</h4>
              <Resolution v={p} change={v => setPrefs(v)} />
              {toggle('proxy', tr('縮小動画を作成'))}
              {stats && (
                <p className="note">
                  {stats.cores} {tr('コア　メモリ')} {size(stats.ram)}　{tr('ディスク空き')}{' '}
                  {size(stats.free)}
                </p>
              )}
            </div>
          )}
          {tab === 1 && (
            <div className="form">
              <Account />
              <h4>{tr('制作')}</h4>
              {u.data.verification && <ProviderSelect />}
              {cfg.production === 'api' ? (
                providerModels(false)
              ) : (
                <ModelsSelect
                  model={p.model}
                  effort={p.effort}
                  change={(model, effort) => setPrefs({ model, effort })}
                />
              )}
              <Field name={tr('修正範囲')}>
                <Select
                  options={optionsFor(scopes)}
                  value={p.scope}
                  onChange={scope => setPrefs({ scope })}
                />
              </Field>
              {!u.data.verification && p.network && toggle('fullAccess', tr('フルアクセス（全作品）'))}
              <small>
                {tr(
                  'オンの間、制作AIはMac上のファイル変更やコマンド実行を個別確認なしで行えます。相談は読み取り専用です。',
                )}
              </small>
              {toggle('network', tr('ネットアクセス'))}
              <small>
                {tr(
                  'オフにすると外部素材の取得と新しいAI作業のウェブ検索・シェル通信を制限し、フルアクセスの許可を解除します。Codexへの接続・MCP通信・実行中の処理は対象外です。',
                )}
              </small>
              {num('parallel', tr('同時実行数'), 1000)}
              <small>
                {tr(
                  '0 は空きメモリとCPUに合わせて調整します。フルアクセスの解除時は実行中のフルアクセス制作も停止します。',
                )}
              </small>
              <h4>{tr('最終品質確認')}</h4>
              {u.data.verification && <ProviderSelect review />}
              {cfg.review === 'api' ? (
                providerModels(true)
              ) : (
                <ModelsSelect
                  review
                  model={p.reviewModel}
                  effort={p.reviewEffort}
                  change={(reviewModel, reviewEffort) => setPrefs({ reviewModel, reviewEffort })}
                />
              )}
              <small>
                {tr('書き出し管理で「AI評価」を押したときだけ、選択した接続先の利用枠を使います。')}
              </small>
              <Btn onClick={() => u.goto('extensions')}>{tr('MCPと拡張機能を開く')}</Btn>
            </div>
          )}
          {tab === 2 && (
            <div className="form">
              <MovieSettings />
              <div className="row">
                <h4>{tr('共通保存先')}</h4>
                <div className="spacer" />
                <Btn icon={FolderOpen} onClick={() => call('find', {})}>
                  Finder
                </Btn>
                <Btn
                  onClick={async () => {
                    const v = await call('chooseRoot')
                    if (v) set(tr('次の起動から ') + v + tr('/Desktop を開きます'))
                  }}
                >
                  {tr('変更')}
                </Btn>
              </div>
              <code>{u.data.root}</code>
              {num('autosave', tr('自動保存間隔'), 3600, 1, tr('秒'))}
              {toggle('versions', tr('バージョン管理'))}
              {toggle('backup', tr('バックアップ'))}
              <h4>{tr('ストレージ')}</h4>
              <div className="row">
                <Btn icon={HardDrive} onClick={() => u.goto('storage')}>
                  {tr('使用状況と整理候補')}
                </Btn>
                <Btn icon={SlidersHorizontal} onClick={() => u.show('storagePolicy', 'settings')}>
                  {tr('自動整理の設定')}
                </Btn>
              </div>
              {stats && (
                <>
                  <div className="row">
                    <Btn
                      disabled={checking}
                      icon={ShieldCheck}
                      onClick={() =>
                        inspect(async () => {
                          const errors = await call('integrity')
                          return (
                            errors.join('\n') ||
                            tr('素材・編集データ・完成ファイルと評価記録に異常はありません')
                          )
                        })
                      }
                    >
                      {tr('整合性を確認')}
                    </Btn>
                  </div>
                  {stats.usageErrors?.length > 0 && (
                    <p className="warn">
                      {tr(
                        '確認できない参照があるため、未使用の判定を保留しました。整合性を確認してください。',
                      )}
                    </p>
                  )}
                  <details>
                    <summary>
                      {tr('重複登録の抑止')} {stats.duplicates} {tr('件 ／')}{' '}
                      {stats.usageErrors?.length
                        ? tr('確認が必要')
                        : tr('未使用 ') + stats.unused.length + tr(' 件')}
                    </summary>
                    <p className="note">
                      {tr('過去の版、AI添付、テンプレート、変換用ファイルも使用状況に含みます。')}
                    </p>
                    {stats.unused.map((key: string) => (
                      <p key={key}>{u.assets[key]?.name}</p>
                    ))}
                  </details>
                </>
              )}
            </div>
          )}
          {tab === 3 && (
            <div className="form">
              <Connections />
              <p className="note">
                {tr('外部ツールはファイルの所在を表示します。実行時には素材や環境に応じた検証も行います。')}
              </p>
              {stats &&
                Object.entries<string>(stats.toolPaths).map(([k, v]) => (
                  <div className="toolPath" key={k}>
                    <span className={cx('dot', u.data.tools[k] && 'good')} />
                    <div>
                      <b>{k}</b>
                      <code>{v}</code>
                    </div>
                    <Btn icon={Folder} label={k + tr(' を変更')} onClick={() => use('chooseTool', k)} />
                  </div>
                ))}
            </div>
          )}
          {tab === 4 && (
            <div className="form">
              {Object.entries({
                split: tr('分割'),
                marker: tr('マーカー'),
                group: tr('グループ'),
                fit: tr('全体表示'),
              }).map(([k, t]) => (
                <Field name={t} key={k}>
                  <input
                    aria-label={t}
                    value={p.shortcut[k]}
                    maxLength={1}
                    onKeyDown={e => {
                      const v = e.key.toLowerCase()
                      if (!/^[a-z0-9]$/.test(v)) return
                      e.preventDefault()
                      if (
                        ['i', 'o'].includes(v) ||
                        Object.entries(p.shortcut).some(([a, b]) => a !== k && b === v)
                      ) {
                        set(tr('別のキーが割り当てられています'))
                        return
                      }
                      void setPrefs({ shortcut: { ...p.shortcut, [k]: v } })
                      set('')
                    }}
                    readOnly
                  />
                </Field>
              ))}
              <Btn onClick={() => setPrefs({ shortcut: defaults.shortcut })}>{tr('標準に戻す')}</Btn>
              {Object.entries({
                '再生・停止': 'Space',
                '1 フレーム移動': '← / →',
                'イン・アウト': 'I / O',
                '取り消す・やり直す': '⌘ Z / ⇧ ⌘ Z',
                複製: '⌘ D',
                '次のタブ・前のタブ': '⌃ Tab / ⌃ ⇧ Tab',
                'コピー・切り取り・貼り付け': '⌘ C / X / V',
                リップル削除: '⇧ Delete',
                '保存・書き出し': '⌘ S / E',
              }).map(([k, v]) => (
                <div className="between" key={k}>
                  {tr(k)}
                  <kbd>{v}</kbd>
                </div>
              ))}
            </div>
          )}
          {tab === 5 && (
            <div className="form">
              <h3>VIDEO STUDIO {u.data.version}</h3>
              <p>
                {tr(
                  '起動時に指定フォルダの latest.json とDMGを照合します。更新ファイルをFinderで開き、内容と提供元を確認してから入れ替えてください。',
                )}
              </p>
              <code>{p.updateDir || u.data.root + '/updates'}</code>
              <div className="row">
                <Btn icon={Folder} onClick={() => use('updateDir', null)}>
                  {tr('フォルダを変更')}
                </Btn>
                <Btn icon={RefreshCw} disabled={checking} onClick={() => checkUpdate()}>
                  {tr('更新を確認')}
                </Btn>
              </div>
              {update && (
                <Btn className="primary" disabled={checking} onClick={() => checkUpdate(true)}>
                  {tr('更新ファイルを表示')}　{update.version}
                </Btn>
              )}
            </div>
          )}
          {checking && <LoaderCircle className="spin" size={15} />}
          {note && <p className="resultNote">{note}</p>}
        </div>
      </div>
    </Dialog>
  )
}
