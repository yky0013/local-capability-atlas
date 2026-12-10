"""Read only the selected chat's injected skill catalog, never other chat content."""
import json
import pathlib
import re


def find_session(root, thread_id):
    if not thread_id:
        return None
    matches = list(pathlib.Path(root).rglob(f'rollout-*-{thread_id}.jsonl'))
    return max(matches, key=lambda p: p.stat().st_mtime) if matches else None


def read_catalog(path):
    catalog, observed_at = [], None
    if path is None or not path.exists():
        return catalog, observed_at
    with path.open(encoding='utf-8') as stream:
        for raw in stream:
            try:
                obj = json.loads(raw)
            except json.JSONDecodeError:
                continue  # The live chat can still be appending its final line.
            payload = obj.get('payload', {})
            if obj.get('type') != 'response_item' or payload.get('role') != 'developer':
                continue
            for part in payload.get('content', []):
                text = part.get('text', '')
                if '### Available skills' not in text or '### Skill roots' not in text:
                    continue
                roots = dict(re.findall(r'- `(r\d+)` = `([^`]+)`', text))
                current = []
                for line in text.splitlines():
                    match = re.match(r'- (.+?): (.+) \(file: (.+)\)$', line)
                    if not match:
                        continue
                    name, description, source = match.groups()
                    for alias, base in roots.items():
                        if source.startswith(alias + '/'):
                            source = base + source[len(alias):]
                            break
                    current.append({'name': name, 'description': description, 'path': source})
                if current:
                    catalog, observed_at = current, obj.get('timestamp')
    return catalog, observed_at
