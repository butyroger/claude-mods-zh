"""Run with kitty +runpy 'import runpy; runpy.run_path("plugins/next-steps-zh/tests/kitty_steps_test.py")'."""
import json
from pathlib import Path
import runpy
import tempfile
import time
from types import SimpleNamespace

draft = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'codex/kitty_steps.py'))['draft']
rows = ['下一步（只輸入數字送出）：', '  1  甲', '  2  乙', '  3  丙', '  0  全部照做', '', '› ']
screen = SimpleNamespace(cursor=SimpleNamespace(x=2, y=6), line=rows.__getitem__)
with tempfile.TemporaryDirectory() as d:
    folder = Path(d)
    state = folder / 'session.json'
    items = ['甲', '乙', '丙']
    state.write_text(json.dumps(dict(items=items, at=time.time())))
    (folder / 'writing.json').write_text('{')
    assert [draft(str(i), screen, folder) for i in (1, 2, 3)] == items
    assert draft('0', screen, folder) == '以下全部照做：1  甲　2  乙　3  丙'
    rows[-1] = '›'
    assert draft('0', screen, folder) == '以下全部照做：1  甲　2  乙　3  丙'
    assert [draft(str(i), screen, folder) for i in (1, 2, 3)] == items
    screen.cursor.x = 3
    rows[-1] = '› 0'
    assert draft('0', screen, folder) is None
    screen.cursor.x = 2
    rows[-1] = '› '
    rows.insert(-1, '─' * 80)
    screen.cursor.y += 1
    assert [draft(str(i), screen, folder) for i in (1, 2, 3)] == items
    assert draft('0', screen, folder) == '以下全部照做：1  甲　2  乙　3  丙'
    rows[-2] = '另一則訊息'
    assert draft('1', screen, folder) is None
    rows[-2] = '─' * 80
    screen.cursor.x = 3
    rows[-1] = '› 1'
    assert draft('1', screen, folder) is None
    screen.cursor.x = 2
    rows[-1] = '› '
    rows[2] = '  2  另一個對話'
    assert draft('1', screen, folder) is None
    rows[2] = '  2  乙'
    state.write_text(json.dumps(dict(items=items, at=time.time()-21601)))
    assert draft('1', screen, folder) is None
print('kitty next-steps OK')
