#!/usr/bin/env python3
"""draft-copy 的 Codex 版：Codex 不跑 Claude Code 的 TSX mod，改用 command hooks。

- Stop：從剛完成的回答抓出 `>` 引用草稿與 code block，存起來，在畫面上列出清單。
- UserPromptSubmit：輸入 `cp 2`（或 `cp2`、`/cp 2`）就複製第 2 段，不會送給模型；
  只輸入 `cp` 列出清單。

切段規則與 Claude 版（hooks/register.tsx 的 split）相同。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

MAX = 9
FENCE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
CP = re.compile(r"^\s*/?cp\s*(\d*)\s*$", re.I)


def store_dir() -> Path:
    base = os.environ.get("PLUGIN_DATA") or os.environ.get("CLAUDE_PLUGIN_DATA")
    d = Path(base) if base else Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")) / "draft-copy"
    d.mkdir(parents=True, exist_ok=True)
    return d


def store_file(session: str) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_-]", "", session or "") or "default"
    return store_dir() / f"{safe}.json"


def strip_bold(t: str) -> str:
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", t)
    return re.sub(r"__(.+?)__", r"\1", t)


def trim_edges(t: str) -> str:
    return re.sub(r"^\n+|\s+$", "", t)


def blocks_of(answer: str) -> list[str]:
    lines = answer.split("\n")
    out: list[str] = []
    i = 0
    while i < len(lines):
        f = FENCE.match(lines[i])
        end, body = -1, ""
        if f:
            mark = f.group(1)
            k = i + 1
            while k < len(lines):
                c = FENCE.match(lines[k])
                if c and c.group(1)[0] == mark[0] and len(c.group(1)) >= len(mark) and not c.group(2).strip():
                    break
                k += 1
            body = trim_edges("\n".join(lines[i + 1 : k]))
            end = min(k + 1, len(lines))
        elif re.match(r"^\s*>", lines[i]):
            k = i
            while k < len(lines) and re.match(r"^\s*>", lines[k]):
                k += 1
            body = strip_bold(trim_edges("\n".join(re.sub(r"^\s*>\s?", "", l) for l in lines[i:k])))
            end = k
        if end < 0 or len(body) < 3:
            i = i + 1 if end < 0 else end
            continue
        out.append(body)
        i = end
    return out[-MAX:]


def label(text: str) -> str:
    first = next((l.strip() for l in text.split("\n") if l.strip()), "")
    return first if len(first) <= 24 else first[:23] + "…"


def listing(blocks: list[str]) -> str:
    rows = [f"  {i + 1}  {label(b)}" for i, b in enumerate(blocks)]
    return "複製草稿（輸入 cp 編號）：\n" + "\n".join(rows)


def osc52(text: str) -> bool:
    # 透過 ssh 時沒有本機剪貼簿：用 OSC 52 讓終端機（iTerm2 等）放進本機剪貼簿
    import base64
    seq = "\033]52;c;" + base64.b64encode(text.encode()).decode() + "\a"
    if os.environ.get("TMUX"):
        seq = "\033Ptmux;" + seq.replace("\033", "\033\033") + "\033\\"
    for dev in tty_candidates():
        try:
            with open(dev, "w") as tty:
                tty.write(seq)
            return True
        except Exception:
            continue
    return False


def tty_candidates() -> list[str]:
    # hook 通常沒有控制終端機：沿著父行程往上找 Codex 所在的終端機
    out = ["/dev/tty"]
    pid = os.getppid()
    for _ in range(8):
        try:
            r = subprocess.run(["ps", "-o", "ppid=,tty=", "-p", str(pid)], capture_output=True, text=True, timeout=3)
            ppid, tty = (r.stdout.split() + ["", ""])[:2]
        except Exception:
            break
        if tty and tty not in ("?", "??", "-"):
            out.append(tty if tty.startswith("/dev/") else "/dev/" + tty)
            break
        if not ppid.isdigit() or int(ppid) <= 1:
            break
        pid = int(ppid)
    return out


def copy(text: str) -> bool:
    if os.environ.get("SSH_CONNECTION") or os.environ.get("SSH_TTY"):
        if osc52(text):
            return True
    for cmd in (["pbcopy"], ["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "-b", "-i"]):
        if shutil.which(cmd[0]):
            try:
                subprocess.run(cmd, input=text.encode(), check=True, timeout=5)
                return True
            except Exception:
                pass
    return osc52(text)


def on_stop(data: dict) -> dict:
    answer = data.get("last_assistant_message") or ""
    blocks = blocks_of(answer)
    if not blocks:  # 沒草稿的回答不清掉上一份清單
        return {}
    store_file(data.get("session_id", "")).write_text(json.dumps(blocks, ensure_ascii=False))
    return {"systemMessage": listing(blocks)}


def on_prompt(data: dict) -> dict:
    m = CP.match(data.get("prompt") or "")
    if not m:
        return {}
    f = store_file(data.get("session_id", ""))
    blocks = json.loads(f.read_text()) if f.exists() else []
    if not blocks:
        return {"decision": "block", "reason": "這個工作階段還沒有可複製的草稿或 code block。"}
    if not m.group(1):
        return {"decision": "block", "reason": listing(blocks)}
    n = int(m.group(1))
    if not 1 <= n <= len(blocks):
        return {"decision": "block", "reason": f"沒有第 {n} 段，只有 1～{len(blocks)}。"}
    if not copy(blocks[n - 1]):
        return {"decision": "block", "reason": "找不到剪貼簿指令（pbcopy／wl-copy／xclip），沒有複製。"}
    return {"decision": "block", "reason": f"已複製第 {n} 段：{label(blocks[n - 1])}"}


def main() -> None:
    try:
        data = json.load(sys.stdin)
    except Exception:
        return
    event = sys.argv[1] if len(sys.argv) > 1 else data.get("hook_event_name", "")
    out = on_stop(data) if event in ("stop", "Stop") else on_prompt(data)
    if out:
        print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
