import { expect, test } from 'claude-code/testing'

// 複製列只列「最近一則回答」的草稿：回答沒有草稿就收起；不跨 session 帶舊草稿

const BAND = {
  plugin: 'draft-copy',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false },
} as const

const turn = (answer: string, turnId: string) => ({
  answer,
  turnId,
  durationMs: 1,
  isAborted: false,
  reason: 'answer' as const,
})

// 引擎那一端：session id 固定、store 用一個 Map 代替
const engine = (on: any, sid: string, store = new Map<string, unknown>()) => {
  on('session.id', () => ({ value: sid }))
  on('store.get', (_: unknown, e: { key: string }) => ({ value: store.get(e.key) }))
  on('store.set', (_: unknown, e: { key: string; value: unknown }) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('command.register', () => ({ value: { command: 'cp' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return store
}

const bandText = async ($: any, surface: 'terminal' | 'desktop') => {
  const ui = await $.ui.mount({ ...BAND, surface })
  const found = await ui.find({ type: 'Text', text: /複製草稿|engine/ })
  await ui.unmount()
  return found?.text
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`最近一則回答有草稿才顯示，沒草稿就收起（${surface}）`, async ($, on) => {
    engine(on, 's1')
    await $.session.start({ cwd: '/', surface, isInteractive: true })

    await $.turn.complete(turn('草稿如下：\n\n> Emma 您好，是的，原廠已回覆', 't1'))
    expect(await bandText($, surface)).toContain('複製草稿')

    await $.turn.complete(turn('改好了，沒有草稿。', 't2'))
    expect(await bandText($, surface)).toBe('engine')
  })

  test(`別的 session 存的草稿不會帶進來（${surface}）`, async ($, on) => {
    const store = new Map<string, unknown>([
      ['draft-copy:last', { sid: 'old', blocks: [{ text: 'Emma 您好' }] }],
    ])
    engine(on, 'new', store)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    expect(await bandText($, surface)).toBe('engine')
  })

  test(`舊版存的格式（純陣列）也不會帶進來（${surface}）`, async ($, on) => {
    const store = new Map<string, unknown>([['draft-copy:last', [{ text: 'Emma 您好' }]]])
    engine(on, 's1', store)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    expect(await bandText($, surface)).toBe('engine')
  })

  test(`同一個 session 重新載入時讀回草稿（${surface}）`, async ($, on) => {
    const store = new Map<string, unknown>([
      ['draft-copy:last', { sid: 's1', blocks: [{ text: 'Emma 您好' }] }],
    ])
    engine(on, 's1', store)
    await $.session.start({ cwd: '/', surface, isInteractive: true })
    expect(await bandText($, surface)).toContain('複製草稿')
  })
}
