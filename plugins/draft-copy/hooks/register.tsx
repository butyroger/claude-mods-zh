/* @jsx h */
import type { EngineInterface, Register, RenderSurface } from 'claude-code'

// 上一則回答裡的 code block（``` 圍起來）與引用草稿（> 開頭的連續行），列在輸入框上方的複製列。
// 終端機一般模式（非全螢幕）滑鼠點擊由終端機自己處理，回答裡的按鈕點不到，
// 所以改用複製列＋數字鍵：輸入框空著時按 1～9 複製對應那段。
// 按下去用 pbcopy 複製「原始文字」：引用去掉 > 前綴與 ** 粗體記號，code 保留原樣，
// 所以不會帶到畫面上的 │ 邊框，也不會因終端機折行而多出斷行。
// 表格、清單、一般段落不放鈕。
// 複製列、按鈕 key 帶訊息雜湊等做法參考 Yash Gadodia 的 copy-band（MIT，https://github.com/yash-gadodia/claude-mods）。

const TOAST_MS = 900
const MAX = 9

type Block = { text: string }
// 回答切成的一段：text 是原本的 Markdown；copy 有值代表這段是草稿或 code block
type Part = { text: string; copy?: string }

// 草稿多半要貼到 LINE／微信，不吃 Markdown：粗體記號拿掉
const stripBold = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1')
const trimEdges = (t: string) => t.replace(/^\n+|\s+$/g, '')
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/

// 逐行掃描：遇到 ``` 或 ~~~ 就找到對應的收尾行，遇到 > 就吃完連續的引用行，其餘累積成一般段落
export const split = (answer: string): Part[] => {
  const lines = answer.split('\n')
  const parts: Part[] = []
  let plainStart = 0
  const pushPlain = (end: number) => {
    const t = lines.slice(plainStart, end).join('\n')
    if (t.trim()) parts.push({ text: t })
  }
  let i = 0
  while (i < lines.length) {
    const f = FENCE.exec(lines[i] ?? '')
    let end = -1
    let body = ''
    if (f?.[1]) {
      const mark = f[1]
      let k = i + 1
      while (k < lines.length) {
        const c = FENCE.exec(lines[k] ?? '')
        if (c?.[1] && c[1][0] === mark[0] && c[1].length >= mark.length && !(c[2] ?? '').trim()) break
        k++
      }
      body = trimEdges(lines.slice(i + 1, k).join('\n'))
      end = Math.min(k + 1, lines.length)
    } else if (/^\s*>/.test(lines[i] ?? '')) {
      let k = i
      while (k < lines.length && /^\s*>/.test(lines[k] ?? '')) k++
      body = stripBold(trimEdges(lines.slice(i, k).map((l) => l.replace(/^\s*>\s?/, '')).join('\n')))
      end = k
    }
    if (end < 0 || body.length < 3) {
      i = end < 0 ? i + 1 : end
      continue
    }
    pushPlain(i)
    parts.push({ text: lines.slice(i, end).join('\n'), copy: body })
    plainStart = end
    i = end
  }
  pushPlain(lines.length)
  return parts
}

export const blocksOf = (answer: string): Block[] =>
  split(answer).filter((s) => s.copy !== undefined).map((s) => ({ text: s.copy as string }))

const label = (text: string) => {
  const first = (text.split('\n').find((l) => l.trim()) ?? '').trim()
  return first.length > 14 ? `${first.slice(0, 13)}…` : first
}


// 回答裡的按鈕：key 帶訊息內容的雜湊，按下時對回那則訊息的段落
const digest = (text: string) => {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
const partCache = new Map<string, Part[]>()
const byId = new Map<string, Block[]>()
const partsFor = (text: string): Part[] => {
  const hit = partCache.get(text)
  if (hit) return hit
  const segs = split(text)
  if (partCache.size > 200) {
    partCache.clear()
    byId.clear()
  }
  partCache.set(text, segs)
  byId.set(digest(text), segs.filter((x) => x.copy !== undefined).map((x) => ({ text: x.copy as string })))
  return segs
}

const STORE_KEY = 'draft-copy:last'
let blocks: Block[] = []

// 先用引擎的剪貼簿（終端機走 /copy 的路徑，ssh 遠端也會用 OSC 52 送回本機），失敗才退回 pbcopy（只有 Mac 有）
const copy = async ($: EngineInterface, block: Block, surface?: RenderSurface): Promise<void> => {
  const r = await $.ui.copy({ text: block.text, surface }).catch(() => undefined)
  if (r?.isCopied) {
    $.ui.toast(`✓ 已複製  ${label(block.text)}`, { timeoutMs: TOAST_MS })
    return
  }
  const p = await $.process.run(['pbcopy'], { stdin: block.text, timeoutMs: 5000 }).catch(() => undefined)
  if (p?.exitCode === 0) $.ui.toast(`✓ 已複製  ${label(block.text)}`, { timeoutMs: TOAST_MS })
  else $.ui.toast(`複製失敗${r && !r.isCopied ? `（${r.reason}）` : ''}`, { timeoutMs: 6000 })
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // 重新載入時模組變數會清空，從 store 讀回上一則回答的清單
    // 只讀回同一個 session 存的；新開的 session 不帶舊草稿
    const saved = (await $.store.get(STORE_KEY).catch(() => undefined)) as { sid?: string; blocks?: unknown } | undefined
    const sid = await Promise.resolve($.session.id()).catch(() => undefined)
    blocks = []
    if (saved && sid && saved.sid === sid && Array.isArray(saved.blocks)) {
      blocks = saved.blocks.filter((b): b is Block => typeof (b as Block)?.text === 'string')
    }
    $.ui.invalidate('ui.render')
    await $.command
      .register({ name: 'cp', description: '複製最近一次回答的草稿：/cp 列出，/cp 2 複製第 2 段（draft-copy）', argumentHint: '[n]', immediate: true })
      .catch((err) => $.ui.log(`draft-copy: /cp not registered: ${err}`))
    return r
  })

  on('command.run', { command: 'cp' }, async ($, e) => {
    if (!blocks.length) return { text: '最近的回答都沒有草稿或 code block 可複製' }
    const arg = e.args.trim()
    if (!arg) return { text: blocks.map((b, i) => `${i + 1}. ${label(b.text)}`).join('\n') + '\n— /cp <編號> 複製' }
    const block = blocks[Number(arg) - 1]
    if (!block) return { text: `沒有第 ${arg} 段，/cp 看清單` }
    await copy($, block)
    return { text: `已複製第 ${arg} 段：${label(block.text)}` }
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r // 子代理的回合不會顯示給使用者
    const found = blocksOf(e.answer).slice(0, MAX)
    // 只列最近一則回答的草稿；回答沒有草稿就收起複製列（舊的用 /cp 也拿不到了）
    if (found.length || blocks.length) {
      blocks = found
      const sid = await Promise.resolve($.session.id()).catch(() => undefined)
      await $.store.set(STORE_KEY, { sid, blocks: found }).catch(() => undefined)
      $.ui.invalidate('ui.render')
    }
    return r
  })

  // 按鈕在每次重畫都換新，按下（數字鍵或點擊）在這裡依 key 對回區塊
  on('ui.press', async ($, e, next) => {
    const m = /^dc:(\d+)$/.exec(e.element)
    const n = /^dci:([^:]+):(\d+)$/.exec(e.element)
    const block = m ? blocks[Number(m[1])] : n ? byId.get(n[1] ?? '')?.[Number(n[2])] : undefined
    if (!block) return next(e)
    await copy($, block, e.surface)
    return { element: e.element }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!blocks.length || e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" flexWrap="wrap">
        <Text dimColor>複製草稿（輸入框空著按數字）</Text>
        {blocks.map((b, i) => (
          <Box key={`w:${i}`} marginLeft={1}>
            <Button key={`dc:${i}`} hotkey={String(i + 1)} label={`${i + 1} ${label(b.text)}`} onPress={() => undefined} />
          </Box>
        ))}
      </Box>
    )
  })

  // 每段草稿下方右側的「複製」鈕：只在全螢幕模式畫（一般模式滑鼠點擊由終端機處理，按不到）
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.viewport?.isFullscreen !== true) return next(e)
    const parts = partsFor(e.props.text)
    if (!parts.some((x) => x.copy !== undefined)) return next(e)
    try {
      const { Box, Button, Markdown, Text } = $.ui.resolve(e)
      const id = digest(e.props.text)
      let n = -1
      return (
        <Box flexDirection="column">
          {parts.map((x, k) => {
            if (x.copy === undefined) return <Markdown key={`p:${id}:${k}`} text={x.text} />
            n += 1
            return (
              <Box key={`p:${id}:${k}`} flexDirection="column">
                <Markdown text={x.text} />
                <Box flexDirection="row" justifyContent="flex-end">
                  <Text dimColor>{`${x.copy.split('\n').length} 行  `}</Text>
                  <Button key={`dci:${id}:${n}`} variant="primary" label="⧉ 複製" hover={{ bold: true }} onPress={() => undefined} />
                </Box>
              </Box>
            )
          })}
        </Box>
      )
    } catch (err) {
      $.ui.log(`draft-copy: render failed: ${err}`)
      return next(e)
    }
  })
}
