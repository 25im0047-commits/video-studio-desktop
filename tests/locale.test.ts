import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tr, optionsFor, setLanguage, english } from '../src/shared/locale'
import { newProject } from '../src/shared/model'
test('翻訳で選択肢の値や既存のプロジェクトを変更しない', () => {
  const d = newProject('設定')
  const saved = structuredClone(d)
  try {
    setLanguage('en')
    assert.equal(tr('  プロジェクト\n'), '  Projects\n')
    assert.equal(tr('任意の文字列'), '任意の文字列')
    assert.equal(tr('__proto__'), '__proto__')
    assert.deepEqual(optionsFor(['演出', '素材']), { 演出: 'Effects', 素材: 'Media' })
    assert.deepEqual(optionsFor({ scope: '選択したクリップ' }), { scope: 'Selected clips' })
    assert.equal(newProject('字幕').name, '字幕')
    assert.ok(Object.values(english).every(x => x.trim()))
  } finally {
    setLanguage('ja')
  }
  assert.equal(tr('プロジェクト'), 'プロジェクト')
  assert.deepEqual(saved, d)
})
