import { expect, test } from 'claude-code/testing'
import { blocksOf, split } from './register'

test('引用草稿去掉 > 與粗體，保留原本換行', async () => {
  const ans = '準備這樣回：\n\n> 收到，**報價單**明天寄出\n> 有問題再跟我說\n\n可以送嗎？'
  expect(blocksOf(ans).map((b) => b.text)).toEqual(['收到，報價單明天寄出\n有問題再跟我說'])
})

test('code block 原樣複製，表格與清單不給鈕', async () => {
  const ans = '- 一\n- 二\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```bash\nls -l\n```'
  expect(blocksOf(ans).map((b) => b.text)).toEqual(['ls -l'])
})

test('切完的段落接起來還是原本的回答，沒收尾的 code block 吃到結尾', async () => {
  const ans = '前言\n\n````md\n```\n內層\n```\n````\n\n> 這是草稿\n\n```sh\necho hi'
  const parts = split(ans)
  expect(parts.map((p) => p.copy)).toEqual([undefined, '```\n內層\n```', '這是草稿', 'echo hi'])
  expect(parts.map((p) => p.text).join('\n').replace(/\n+/g, '\n')).toBe(ans.replace(/\n+/g, '\n'))
})
