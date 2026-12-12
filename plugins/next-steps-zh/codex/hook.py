#!/usr/bin/env python3
"""next-steps-zh 的 Codex 版：Codex 不跑 Claude Code 的 TSX mod，改用 command hooks。

- Stop：回答完用 Haiku（`claude -p --model haiku`）想 2～3 個下一步，列在畫面上。
- UserPromptSubmit：只輸入 `1`～`3` 就照做那一條，輸入 `0` 全部照做；
  其他輸入照常送出，並收起建議。

語言：環境變數 NEXT_STEPS_LANGUAGE，空白＝繁體中文（台灣）。
沒有 claude 指令（或逾時）時安靜略過，不影響 Codex。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

MAX_ITEMS = 3
MAX_CHARS = 60
MAX_KEPT = 120
MIN_ANSWER = 20
HISTORY = 6
STALE_SEC = 6 * 3600


def store_dir() -> Path:
    base = os.environ.get("PLUGIN_DATA") or os.environ.get("CLAUDE_PLUGIN_DATA")
    d = Path(base) if base else Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")) / "next-steps-zh"
    d.mkdir(parents=True, exist_ok=True)
    return d


def state_file(session: str) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_-]", "", session or "") or "default"
    return store_dir() / f"{safe}.json"


def load(session: str) -> dict:
    f = state_file(session)
    try:
        return json.loads(f.read_text())
    except Exception:
        return {"history": [], "items": [], "at": 0}


def save(session: str, st: dict) -> None:
    st["history"] = st.get("history", [])[-HISTORY:]
    state_file(session).write_text(json.dumps(st, ensure_ascii=False))


def all_of(items: list[str]) -> str:
    return "以下全部照做：\n" + "\n".join(f"{i + 1}. {t}" for i, t in enumerate(items))


def find_claude() -> str | None:
    for c in (shutil.which("claude"), str(Path.home() / ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"):
        if c and os.access(c, os.X_OK):
            return c
    return None


def parse_steps(text: str) -> list[str]:
    body = re.sub(r"```[a-z]*\n?", "", text, flags=re.I).strip()
    lines = body.split("\n")
    if body.startswith(("[", "{")):
        try:
            o = json.loads(body)
            arr = o if isinstance(o, list) else next((v for v in o.values() if isinstance(v, list)), [])
            lines = [x for x in arr if isinstance(x, str)]
        except Exception:
            pass
    out: list[str] = []
    for line in lines:
        clean = line.replace("**", "")
        clean = re.sub(r"^\s*(?:[-*•]|\d+[.):])\s*", "", clean)
        clean = re.sub(r"^[\"'`]+|[\"'`,]+$", "", clean)
        clean = re.sub(r"\s*—\s*", ", ", clean)
        clean = re.sub(r"\.$", "", clean).strip()
        if not clean or clean.endswith((":", "：")) or len(clean) > MAX_KEPT:
            continue
        if re.match(r"^(none|no |nothing|here are|here's|sure)", clean, re.I) or re.fullmatch(r"[\[\]{}]", clean):
            continue
        if clean.lower() not in (o.lower() for o in out):
            out.append(clean)
        if len(out) == MAX_ITEMS:
            break
    return out


def suggest(history: list[dict], answer: str) -> list[str]:
    claude = find_claude()
    if not claude:
        return []
    language = os.environ.get("NEXT_STEPS_LANGUAGE", "").strip() or "Traditional Chinese as used in Taiwan (繁體中文)"
    system = (
        "You predict what a person will type next to their coding assistant, after reading a transcript of their session. "
        f"Give 2 or 3 short, concrete follow-up prompts, each an instruction in the imperative, under {MAX_CHARS} characters, "
        "specific to what just happened (name the file, test or feature). Plain words, no em dashes, no numbering, no quotes. "
        "One per line and nothing else. If nothing sensible follows, reply with the single word NONE.\n"
        "Example reply:\nRun the login tests again\nAdd the same check to signup.ts\nOpen a draft PR"
        f"\nWrite every line in {language}. Keep file names, commands and code identifiers as they are."
    )
    transcript = "\n".join(f"[{h['role']}] {h['text'][:800]}" for h in history)
    prompt = (
        f"<transcript>\n{transcript}\n</transcript>\n\n<latest_reply>\n{answer[:2000]}\n</latest_reply>\n\n"
        "Write the follow-up prompts the person is likely to send next: the lines only, not a reply to the transcript."
    )
    try:
        r = subprocess.run(
            [claude, "-p", "--model", "haiku", "--no-session-persistence", "--tools", "",
             "--setting-sources", "", "--strict-mcp-config", "--system-prompt", system],
            input=prompt, capture_output=True, text=True, timeout=20, cwd=str(Path.home()),
        )
    except Exception:
        return []
    return parse_steps(r.stdout) if r.returncode == 0 else []


def on_stop(data: dict) -> dict:
    if data.get("stop_hook_active"):
        return {}
    session = data.get("session_id", "")
    answer = (data.get("last_assistant_message") or "").strip()
    st = load(session)
    if len(answer) < MIN_ANSWER:
        return {}
    st.setdefault("history", []).append({"role": "assistant", "text": answer[:800]})
    items = suggest(st["history"][:-1], answer)
    st.update(items=items, at=time.time())
    save(session, st)
    if not items:
        return {}
    rows = [f"  {i + 1}  {t}" for i, t in enumerate(items)]
    if len(items) > 1:
        rows.append("  0  全部照做")
    return {"systemMessage": "下一步（只輸入數字送出）：\n" + "\n".join(rows)}


def on_prompt(data: dict) -> dict:
    session = data.get("session_id", "")
    prompt = (data.get("prompt") or "").strip()
    if re.fullmatch(r"/?cp\s*\d*", prompt, re.I):  # draft-copy 的複製指令，不送給模型，建議留著
        return {}
    st = load(session)
    items = st.get("items") or []
    fresh = items and time.time() - st.get("at", 0) < STALE_SEC
    out: dict = {}
    if fresh and re.fullmatch(r"[0-9]", prompt):
        n = int(prompt)
        text = all_of(items) if n == 0 and len(items) > 1 else (items[n - 1] if 1 <= n <= len(items) else "")
        if text:
            out = {"hookSpecificOutput": {
                "hookEventName": "UserPromptSubmit",
                "additionalContext": f"使用者只輸入「{prompt}」，意思是選了上一則回答後列出的下一步建議，請把它當成使用者的指示照做：\n{text}",
            }}
            prompt = text
    st.setdefault("history", []).append({"role": "person", "text": prompt[:800]})
    st["items"] = []  # 送出後就收起
    save(session, st)
    return out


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
