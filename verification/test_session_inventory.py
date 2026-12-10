import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from session_inventory import find_session, read_catalog


class SessionInventoryTests(unittest.TestCase):
    def test_selects_exact_current_thread_and_never_guesses_another_chat(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            expected = root / 'rollout-2026-11-10-thread-current.jsonl'
            expected.touch()
            (root / 'rollout-2026-11-11-other-thread.jsonl').touch()
            self.assertEqual(find_session(root, 'thread-current'), expected)
            self.assertIsNone(find_session(root, 'absent-thread'))
            self.assertIsNone(find_session(root, None))

    def test_uses_latest_injected_catalog_and_expands_aliases(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / 'current.jsonl'
            def entry(name):
                text = ('### Skill roots\n- `r0` = `C:/skills`\n'
                        '### Available skills\n- ' + name + ': description (file: r0/' + name + '/SKILL.md)')
                return {'type': 'response_item', 'timestamp': '2026-11-10T00:00:00Z',
                        'payload': {'role': 'developer', 'content': [{'text': text}]}}
            path.write_text('\n'.join(json.dumps(entry(n)) for n in ['old', 'new']) + '\n{"partial":', encoding='utf-8')
            catalog, observed = read_catalog(path)
            self.assertEqual([s['name'] for s in catalog], ['new'])
            self.assertEqual(catalog[0]['path'], 'C:/skills/new/SKILL.md')
            self.assertEqual(observed, '2026-11-10T00:00:00Z')


if __name__ == '__main__':
    unittest.main()
