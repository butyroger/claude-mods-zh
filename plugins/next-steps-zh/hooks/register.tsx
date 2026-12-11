// 下一步（next-steps-zh）：每次回答完，在輸入框上方列出 2～3 個可能的下一步。
// 輸入框空著時按 1～3 放入那一條，按 0 全部放入（「全部照做」）；都只是草稿，按 Enter 才送出。
// 全螢幕模式（/tui fullscreen）可以直接用滑鼠點。不想照做就直接打字，下次送出就收起，所以不需要「略過」。
// 改自 Hamza Zafar 的 next-steps（MIT，https://github.com/hamzafer/claude-code-mods）。
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { NextSteps } from '../types'
import { bandsFile, orderRows, parseOrder, stackBands } from './bands'

const MODEL = 'haiku'
const MAX_ITEMS = 3
const MAX_CHARS = 60 // what the model is asked for
const MAX_KEPT = 120 // a longer line is dropped, never cut: a cut draft would send half a prompt
const MIN_ANSWER = 20 // a reply shorter than this is not worth a model call

// Held by the host, so the list survives a hot reload of this file.
const steps = atom({ plugin: 'next-steps-zh', key: 'steps' } as const, null as NextSteps | null)
// True while the list is on screen. where-am-i reads it and leaves out its own "next" meanwhile.
const active = atom({ plugin: 'next-steps-zh', key: 'active' } as const, false)

let language = ''   // userConfig.language: 空白＝繁體中文

// 「全部照做」放入輸入框的草稿
export const allOf = (items: string[]) => `以下全部照做：\n${items.map((t, i) => `${i + 1}. ${t}`).join('\n')}`
let layout = 'rows' // userConfig.layout: 'rows' 一條一列可點，'auto' 放得下就擠成一行

let bandOrder: Promise<string[]> | undefined // read once per session: restart to apply

export const register: Register = (on, options) => {
  language = String((options as Record<string, unknown>)?.language ?? '').trim() || 'Traditional Chinese as used in Taiwan (繁體中文)'
  layout = String((options as Record<string, unknown>)?.layout ?? 'rows').trim().toLowerCase()
  // The turn a suggestion may still be shown for. A submit or a new turn moves it on.
  let latest = ''
  let submits = 0
  // A survey answers bare digits in the band: leave them to it.
  let hasSurvey = false

  on('prompt.submit', async ($, e, next) => {
    latest = `submit-${++submits}`
    await setSteps($, () => null)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    latest = e.turnId
    await setSteps($, () => null)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r // a subagent's turn, not the person's
    latest = e.turnId // also for a turn that raised no turn.start, and after a hot reload
    if (e.reason !== 'answer' || e.answer.trim().length < MIN_ANSWER) return r
    void suggest($, e.turnId, e.answer, () => latest).catch(() => {}) // in the background, so the turn ends at once
    return r
  })

  // A digit typed into an empty prompt picks a suggestion instead of landing as text.
  // A paste carries no key, so a pasted "1" lands as typed.
  on('prompt.edit', async ($, e, next) => {
    if (hasSurvey || !e.key || e.key.ctrl || e.key.meta || e.text !== '' || e.start !== 0 || e.end !== 0 || !/^[0-9]$/.test(e.inputText)) return next(e)
    const s = await read($, steps)
    if (!s) return next(e)
    if (e.inputText === '0') return s.items.length > 1 ? next({ ...e, inputText: allOf(s.items) }) : next(e) // 全部照做
    const pick = s.items[Number(e.inputText) - 1]
    if (!pick) return next(e)
    return next({ ...e, inputText: pick }) // a draft: the person edits it or presses Enter
  })

  // 點一條：放入那一條；點「全部照做」：全部放入。都是草稿。
  on('ui.press', async ($, e, next) => {
    const m = /^step:(\d+|all)$/.exec(e.element)
    if (!m) return next(e)
    const s = await read($, steps)
    if (!s) return next(e)
    const text = m[1] === 'all' ? allOf(s.items) : s.items[Number(m[1])]
    if (!text) return next(e)
    await $.prompt.fill({ text })
    return { element: e.element }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e) // what other mods and Claude Code draw here stays
    hasSurvey = e.props.hasSurvey
    const s = await read($, steps)
    if (e.props.hasSurvey || e.props.isWorking || !s || s.items.length === 0) return rest

    const { Box, Text, Button } = $.ui.resolve(e)
    const showAll = s.items.length > 1
    const sep = <Text dimColor>{'  ·  '}</Text>
    const item = (text: string, i: number) => [
      <Text color="cyan" bold>{`${i + 1} `}</Text>,
      <Text>{text}</Text>,
    ]
    const all = [<Text color="cyan" bold>{'0 '}</Text>, <Text dimColor>全部照做</Text>]
    // 一列一條時每條是可點的按鈕；空間不夠才擠成一行（那一行不能點，用數字鍵）
    const btn = (key: string, label: string, dim = false) => (
      <Button key={key} plain dimColor={dim} label={label} hover={{ bold: true }} onPress={() => undefined} />
    )

    const lines =
      (layout !== 'rows' && fitsOnOneLine(s.items, e.props.bodyColumns)) || e.props.maxRows < s.items.length + 2 ? (
        <Text wrap="truncate-end">
          <Text dimColor>{'下一步：'}</Text>
          {s.items.flatMap((t, i) => (i < s.items.length - 1 || showAll ? [...item(t, i), sep] : item(t, i)))}
          {showAll && all}
        </Text>
      ) : (
        <Box flexDirection="column">
          {s.items.map((t, i) => (
            <Box key={`row:${i}`} flexDirection="row">
              <Text dimColor>{i === 0 ? '下一步：' : '        '}</Text>
              <Text color="cyan" bold>{`${i + 1} `}</Text>
              {btn(`step:${i}`, t)}
            </Box>
          ))}
          {showAll ? (
            <Box key="row:all" flexDirection="row">
              <Text dimColor>{'        '}</Text>
              <Text color="cyan" bold>{'0 '}</Text>
              {btn('step:all', '全部照做', true)}
            </Box>
          ) : null}
        </Box>
      )

    return stackBands(rest, 'next-steps-zh', <Box paddingX={1}>{lines}</Box>, 'above', await (bandOrder ??= readBandOrder($).catch(() => []))) // above what other mods draw, unless the band order says otherwise
  })

  // Claude Code 2.1.323+: the engine stacks each plugin's row; the band order sorts them here.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    bandOrder ??= readBandOrder($).catch(() => [])
    const rows = orderRows(e.props.rows, await bandOrder)
    return next(rows ? { ...e, props: { ...e.props, rows } } : e)
  })
}

// The band order file, as the claude-code-mods checklist saves it; [] on any error.
async function readBandOrder($: EngineInterface): Promise<string[]> {
  const file = bandsFile(await $.env.get('CLAUDE_CONFIG_DIR'), await $.env.get('HOME'))
  return file && (await $.fs.exists(file)) ? parseOrder(await $.fs.read(file)) : []
}

// Forgets the cached band order, for tests.
export function resetBandOrder() {
  bandOrder = undefined
}

// Writes the list, then whether it shows, for where-am-i.
async function setSteps($: EngineInterface, fn: (before: NextSteps | null) => NextSteps | null) {
  const after = await update($, steps, fn)
  const showing = after !== null && after.items.length > 0
  if ((await read($, active)) !== showing) await update($, active, () => showing)
}

// The whole list on one row, or one suggestion per row when it would not fit.
export function fitsOnOneLine(items: string[], columns: number) {
  const width = displayWidth('下一步：') + items.reduce((n, t) => n + 2 + displayWidth(t) + 5, 0) + displayWidth('0 全部照做')
  return width <= columns - 2 // the band's padding
}

// Columns a line takes in the terminal: CJK, Hangul, full-width forms and emoji take two,
// joiners, variation selectors and combining marks none. Where it guesses, it guesses wide:
// too wide only means one suggestion per row.
export function displayWidth(text: string) {
  let width = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    const zero =
      (c >= 0x0300 && c <= 0x036f) || (c >= 0x200b && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f) || c === 0x20e3
    const wide =
      (c >= 0x1100 && c <= 0x115f) || (c >= 0x231a && c <= 0x231b) || (c >= 0x23e9 && c <= 0x23f3) ||
      (c >= 0x25fd && c <= 0x25fe) || (c >= 0x2600 && c <= 0x27bf) || (c >= 0x2b1b && c <= 0x2b1c) ||
      c === 0x2b50 || c === 0x2b55 || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f000 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)
    width += zero ? 0 : wide ? 2 : 1
  }
  return width
}

async function suggest($: EngineInterface, turnId: string, answer: string, current: () => string) {
  // Wait for background agents: the main agent picks up again once they finish.
  const agents = await $.agent.list().catch(() => [])
  if (agents.some(a => a.status === 'running')) return

  const all = (await $.session.messages().catch(() => [])).filter(m => m.text.trim() !== '')
  if (all.at(-1)?.role === 'assistant') all.pop() // the latest reply goes in on its own below
  const messages = all.slice(-6)
  const r = await $.model.complete({
    model: MODEL,
    maxTokens: 200,
    timeoutMs: 20_000,
    system:
      'You predict what a person will type next to their coding assistant, after reading a transcript of their session. ' +
      `Give 2 or 3 short, concrete follow-up prompts, each an instruction in the imperative, under ${MAX_CHARS} characters, ` +
      'specific to what just happened (name the file, test or feature). Plain words, no em dashes, no numbering, no quotes. ' +
      'One per line and nothing else. If nothing sensible follows, reply with the single word NONE.\n' +
      'Example reply:\nRun the login tests again\nAdd the same check to signup.ts\nOpen a draft PR' +
      (language
        ? `\nWrite every line in ${language}. Keep file names, commands and code identifiers as they are.`
        : ''),
    prompt: [
      `<transcript>\n${messages.map(m => `[${m.role === 'user' ? 'person' : 'assistant'}] ${m.text.slice(0, 800)}`).join('\n')}\n</transcript>`,
      `<latest_reply>\n${answer.slice(0, 2000)}\n</latest_reply>`,
      'Write the follow-up prompts the person is likely to send next: the lines only, not a reply to the transcript.',
    ].join('\n\n'),
  })
  if (!r.isAnswered) return
  const items = parseSteps(r.text)
  // Checked inside the write, so a submit or a new turn that lands meanwhile always wins.
  await setSteps($, before => (current() !== turnId ? before : items.length > 0 ? { turnId, items } : null))
}

// The model's lines, cleaned: no fences, bullets, numbers or em dashes; at most three.
// A preamble, a "nothing to add" or a line too long to draft whole is dropped.
export function parseSteps(text: string): string[] {
  const body = text.replace(/```[a-z]*\n?/gi, '').trim()
  let lines = body.split('\n')
  if (body.startsWith('[') || body.startsWith('{')) {
    try {
      const o = JSON.parse(body) as unknown
      const arr = Array.isArray(o) ? o : Object.values(o as Record<string, unknown>).find(Array.isArray)
      lines = Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
    } catch {
      // not JSON after all: read it as lines
    }
  }
  const out: string[] = []
  for (const line of lines) {
    const clean = line
      .replace(/\*\*/g, '')
      .replace(/^\s*(?:[-*•]|\d+[.):])\s*/, '')
      .replace(/^["'`]+|["'`,]+$/g, '')
      .replace(/\s*\u2014\s*/g, ', ')
      .replace(/\.$/, '')
      .trim()
    if (clean === '' || clean.endsWith(':') || clean.length > MAX_KEPT) continue
    if (/^(none|no |nothing|here are|here's|sure)/i.test(clean) || /^[[\]{}]$/.test(clean)) continue
    if (!out.some(o => o.toLowerCase() === clean.toLowerCase())) out.push(clean)
    if (out.length === MAX_ITEMS) break
  }
  return out
}
