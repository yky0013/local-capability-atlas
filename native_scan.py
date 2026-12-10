"""Optional local Go metadata reader; the ordinary Python scanner is always available."""
import json
from pathlib import Path
import platform
import subprocess
import sys


def relative_worker():
    os_name = {'win32': 'windows', 'darwin': 'darwin', 'linux': 'linux'}.get(sys.platform)
    arch = {'x86_64': 'amd64', 'amd64': 'amd64', 'arm64': 'arm64', 'aarch64': 'arm64'}.get(platform.machine().lower())
    if not os_name or not arch:
        return None
    exe = 'atlas-pkgscan.exe' if os_name == 'windows' else 'atlas-pkgscan'
    return Path('native')/'bin'/f'{os_name}-{arch}'/exe


def valid_header(record):
    return (isinstance(record,dict) and isinstance(record.get('name'),str)
            and isinstance(record.get('version'),str) and type(record.get('size')) is int
            and type(record.get('modified_ns')) is int)


def cached_header(dist, folder, headers):
    if headers is None:
        return None
    location = getattr(dist,'_path',None)
    if not isinstance(location,Path) or location.parent != folder:
        return None
    entry = headers.get(location.name)
    if entry is None:
        return None
    try:
        stamp = (location/'METADATA').stat()
    except OSError:
        return None
    if (stamp.st_size,stamp.st_mtime_ns) != (entry['size'],entry['modified_ns']):
        return None
    return entry['name'],entry['version']


def read_batch(root, folders, backend='auto'):
    if backend not in ('auto','go','python'):
        raise ValueError('Unknown metadata backend')
    relative = relative_worker()
    if not folders or backend == 'python':
        return None
    worker = Path(root)/relative if relative else None
    if worker is not None and worker.is_file():
        try:
            request = json.dumps({'protocol':1,'sites':[str(folder) for folder in folders]}).encode()
            proc = subprocess.run([str(worker)], input=request, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  timeout=20 if backend=='go' else 5, check=True,
                                  creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            response = json.loads(proc.stdout)
            sites = response['sites']
            if response['protocol'] == 1 and isinstance(sites,list) and len(sites) == len(folders) and all(
                isinstance(site,dict) and all(valid_header(record) for record in site.values()) for site in sites
            ):
                return sites
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            pass
    if backend == 'go':
        raise RuntimeError('Go 元数据读取器未安装或未能完成读取。')
    return None
