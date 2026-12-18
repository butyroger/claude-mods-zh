# claude-mods-zh

繁體中文介面的 Claude Code 外掛（mods）。

## 安裝

```bash
claude plugin marketplace add butyroger/claude-mods-zh
claude plugin install draft-copy@claude-mods-zh
claude plugin install next-steps-zh@claude-mods-zh
```

裝完重開 Claude Code。建議開全螢幕模式（`/tui fullscreen`），按鈕才點得到；一般模式下終端機會自己處理滑鼠點擊。

## draft-copy：草稿複製按鈕

從終端機直接選取複製，常常會帶到畫面上的 `│` 邊框，長句子也會被折行切斷。這個外掛在回答裡的**引用草稿**（`>` 開頭的連續行）和 **code block** 下方加一個「⧉ 複製」按鈕，複製的是原文：

- 引用草稿：去掉 `>` 前綴和 `**粗體**` 記號，適合直接貼到 LINE、微信、Email。
- code block：原樣複製。
- 表格、清單、一般段落不放按鈕。

一般模式（非全螢幕）點不到按鈕時：

- 輸入框上方的複製列：輸入框空著時按 `1`～`9` 複製對應那段。
- `/cp` 列出最近一次有草稿的回答裡的段落，`/cp 2` 複製第 2 段。

複製走 Claude Code 內建的剪貼簿（透過 ssh 連到遠端時用 OSC 52 送回本機），失敗才改用 `pbcopy`。

## next-steps-zh：下一步

每次回答完，在輸入框上方列出 2～3 個可能的下一步（用 Haiku 產生，預設繁體中文）。

- 輸入框空著時按 `1`～`3`：放入那一條。
- 按 `0`（或點「全部照做」）：全部放入，變成「以下全部照做：1. … 2. … 3. …」。
- 全螢幕模式可以直接用滑鼠點。
- 都只是草稿，按 Enter 才送出，送出前可以修改。
- 不想照做就直接打字，送出後建議自動收起，所以沒有「略過」。

設定（`/plugin` 裡改）：

- `language`：建議用的語言，空白＝繁體中文（台灣）。
- `layout`：`rows` 一條一列、每條可點（預設）；`auto` 放得下就擠成一行。

## Codex 也能用

Codex 不跑 Claude Code 的 TSX mod，所以兩個外掛另外附了 Codex 版（`.codex-plugin/plugin.json` ＋ `codex/hook.py`，用 Stop／UserPromptSubmit hooks），功能相同、操作改成打字：

```bash
codex plugin marketplace add butyroger/claude-mods-zh
codex plugin add draft-copy@claude-mods-zh
codex plugin add next-steps-zh@claude-mods-zh
```

- draft-copy：回答完列出草稿清單，輸入 `cp 2` 複製第 2 段（不會送給模型），只打 `cp` 再列一次。透過 ssh 時用 OSC 52 送回本機剪貼簿。
- next-steps-zh：回答完列出下一步，只輸入 `1`～`3` 照做一條、`0` 全部照做。用 `claude -p --model haiku` 產生，沒裝 Claude Code 就安靜略過；語言用環境變數 `NEXT_STEPS_LANGUAGE` 改。
- 需要 `python3`（3.9 以上）。第一次啟動 Codex 會問要不要信任新的 hooks。

### Codex 在 kitty 裡預覽下一步

安裝 next-steps-zh 後，把 `plugins/next-steps-zh/codex/kitty_steps.py` 複製到 `~/.config/kitty/`，再將以下設定加到 `kitty.conf` 並重新載入設定。

```conf
map 0 kitten kitty_steps.py 0
map 1 kitten kitty_steps.py 1
map 2 kitten kitty_steps.py 2
map 3 kitten kitty_steps.py 3
map kp_0 kitten kitty_steps.py kp_0
```

當前景是 Codex、輸入框空白、畫面上的建議符合最近六小時內的外掛紀錄時，數字會填入可編輯的草稿。按 0 填入全部，按 Enter 才送出。沒有符合的建議時照常輸入數字。其他終端機仍可用原本的數字送出方式。

## 授權與出處

MIT。next-steps-zh 改自 Hamza Zafar 的 [next-steps](https://github.com/hamzafer/claude-code-mods)（MIT）；draft-copy 的複製列與按鈕做法參考 Yash Gadodia 的 [copy-band](https://github.com/yash-gadodia/claude-mods)（MIT）。
