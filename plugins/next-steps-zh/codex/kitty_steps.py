"""Kitty no-UI kitten. Expand visible Codex suggestions into an editable draft."""
import json
import os
from pathlib import Path
import re
import time

from kittens.tui.handler import result_handler


def main(args):
    pass


def draft(key, screen, directory):
    cursor = screen.cursor
    line = str(screen.line(cursor.y))
    # Kitty omits undrawn trailing cells when Codex positions the cursor with an escape.
    if not re.fullmatch(r"\s*› ", line[:cursor.x].ljust(cursor.x)):
        return
    # A dim placeholder is allowed, but never replace or prepend to existing input.
    if line[cursor.x:].strip() and not screen.line(cursor.y).cursor_from(cursor.x).dim:
        return
    # Match the displayed menu against fresh Stop output. Never paste terminal text.
    text = "\n".join(str(screen.line(i)) for i in range(max(0, cursor.y - 16), cursor.y))
    if "下一步（" not in text:
        return
    # Codex can draw a horizontal rule directly above the composer.
    text = re.sub(r"(?:^|\n)[ ─━]+\s*\Z", "", text)
    menu = re.sub(r"[\s│└]+", "", text.rsplit("下一步（", 1)[1])
    states = sorted(directory.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in states[:32]:
        try:
            state = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        if not isinstance(state, dict):
            continue
        items = state.get("items")
        if not (isinstance(items, list) and 1 <= len(items) <= 3
                and all(isinstance(s, str) and s.isprintable() for s in items)
                and isinstance(state.get("at"), (int, float))
                and 0 <= time.time() - state["at"] < 21600):
            continue
        rows = [f"{n}  {s}" for n, s in enumerate(items, 1)]
        expected = re.sub(r"[\s│└]+", "", "".join(rows))
        if len(items) > 1:
            expected += "0全部照做"
        if not menu.endswith(expected):
            continue
        n = int(key)
        if n == 0 and len(items) > 1:
            return "以下全部照做：" + "　".join(rows)
        if 1 <= n <= len(items):
            return items[n - 1]


@result_handler(no_ui=True)
def handle_result(args, answer, target_window_id, boss):
    window = boss.window_id_map.get(target_window_id)
    if not window:
        return
    key = args[1]
    message = None
    try:
        if (window.screen.cursor.x in (2, 3, 4) and
                os.path.basename(window.child.get_foreground_exe() or "") == "codex"):
            home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))
            message = draft(key.removeprefix("kp_"), window.screen, home / "plugins/data/next-steps-zh-claude-mods-zh")
    except (ValueError, OSError, KeyError, TypeError, AttributeError):
        pass
    if message:
        window.paste_text(message)
    else:
        window.send_key(key)
