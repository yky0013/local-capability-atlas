"""Inventory local command files and declared API interfaces without executing them."""
from __future__ import annotations

import ast
import collections
import datetime as dt
import hashlib
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import re
import struct
import sys
import tomllib
from urllib.parse import urlsplit
import zipfile
from native_scan import cached_header, read_batch

ROOT = Path(__file__).resolve().parent
COMMAND = re.compile(r"[\w][\w.+@-]{0,100}\Z", re.UNICODE)
METHOD = re.compile(r"(?:mcp__|web__|clock__|image_gen__)[a-zA-Z0-9_]{1,145}\Z")
ENV_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]{1,79}\Z")
PACKAGE = re.compile(r"(?:@[a-z0-9_.-]+/)?[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\Z")
CLI_HELP = {
    'git': ('开发工具', '管理 Git 仓库、分支和提交。'), 'rg': ('开发工具', '用 ripgrep 搜索文件和文本。'),
    'codex': ('AI 工具', '从命令行使用 Codex。'), 'claude': ('AI 工具', '从命令行使用 Claude Code。'),
    'dsh': ('AI 工具', 'DeepSeek Harness 的命令入口。'), 'uv': ('开发工具', '管理 Python 环境、依赖和工具。'),
    'uvx': ('开发工具', '通过 uv 的工具环境调用命令。'), 'node': ('运行环境', '运行 JavaScript。'),
    'npm': ('开发工具', '管理 Node.js 包和项目脚本。'), 'npx': ('开发工具', '查找并运行 Node.js 包提供的命令。'),
    'python': ('运行环境', '运行 Python 脚本或模块。'), 'pip': ('开发工具', '管理 Python 包。'),
    'ffmpeg': ('多媒体', '转码、剪辑和处理音视频。'), 'ffprobe': ('多媒体', '读取媒体容器与音视频流信息。'),
    'pdftotext': ('文档与文献', '从 PDF 提取文本。'), 'pdftoppm': ('文档与文献', '将 PDF 页面渲染为位图。'),
    'paper-search': ('文档与文献', '从命令行使用本机文献检索工具。'), 'editppt': ('文档与文献', '操作可编辑幻灯片重建工具。'),
    'blender': ('科学可视化', 'Blender 的建模与后台渲染入口。'), 'comsolbatch': ('科学计算', 'COMSOL 模型的批处理入口。'),
    'comsolcompile': ('科学计算', '编译 COMSOL Java 模型。'), 'comsolmphserver': ('科学计算', 'COMSOL 的客户端／服务器启动入口。'),
    'alipay-bot': ('应用工具', '本机安装的支付宝机器人命令行入口。'), 'yt-dlp': ('多媒体', '处理媒体下载任务。'),
}
BUNDLED_COMSOL = ('comsol', 'comsolbatch', 'comsolcompile', 'comsolmphserver', 'comsolclusterbatch', 'comsolmethodexec')
ALIASES = {'winget', 'wsl', 'python', 'python3', 'codex', 'wt'}
APP_GROUPS = ('daybreak_defense_factory', 'codex_document_control', 'safety_settings', 'writing_style',
              'google_calendar', 'chatgpt_space', 'google_drive', 'hugging_face', 'plugin_management',
              'automations', 'github', 'gmail', 'sites', 'data', 'health', 'hotline', 'wallet')
IMPORT_ALIASES = {'beautifulsoup4':'bs4', 'scikit-learn':'sklearn', 'pillow':'PIL', 'pyyaml':'yaml',
                  'biopython':'Bio', 'opencv-python':'cv2', 'scikit-image':'skimage', 'pymupdf':'pymupdf'}

def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        return default

def stable_id(kind, identity):
    return kind + '-' + hashlib.sha256(identity.encode('utf-8')).hexdigest()[:20]

class Inventory:
    def __init__(self):
        self.rows = {'cli': {}, 'api': {}}

    def add(self, kind, identity, name, category, group, identifier, summary, status, evidence, *, session=False):
        row = self.rows[kind].setdefault(identity, {
            'id': stable_id(kind, identity), 'entryType': kind, 'identity': identity, 'name': name,
            'category': category, 'group': group, 'identifier': identifier, 'summary': summary,
            'status': status, 'observation': 'session' if session else 'host', 'evidence': [],
        })
        if evidence not in row['evidence']:
            row['evidence'].append(evidence)
        return row

    def items(self, kind):
        return sorted(self.rows[kind].values(), key=lambda r: (r['category'], r['name'].casefold(), r['id']))

def console_exe(path):
    """Read only the Windows PE subsystem field. GUI programs do not become CLIs by extension."""
    try:
        with path.open('rb') as stream:
            if stream.read(2) != b'MZ':
                return False
            stream.seek(60)
            offset, = struct.unpack('<I', stream.read(4))
            if offset > 16 * 1024 * 1024:
                return False
            stream.seek(offset)
            if stream.read(4) != b'PE\0\0':
                return False
            stream.seek(offset + 92)
            return stream.read(2) == b'\x03\x00'
    except (OSError, ValueError, struct.error):
        return False

def local_dir(text):
    if not text:
        return None
    path = Path(os.path.expandvars(str(text).strip().strip('"')))
    if not path.is_absolute() or str(path).startswith(('\\\\', '//')):
        return None
    return path

def list_dir(path):
    try:
        return sorted(path.iterdir(), key=lambda p: p.name.casefold())
    except OSError:
        return []

def win_sources():
    """Read registered program locations and persistent PATH, never arbitrary config values."""
    paths, apps = [], collections.defaultdict(list)
    if os.name != 'nt':
        return paths, apps
    import winreg
    for hive, key in [(winreg.HKEY_LOCAL_MACHINE, r'SYSTEM\CurrentControlSet\Control\Session Manager\Environment'),
                      (winreg.HKEY_CURRENT_USER, 'Environment')]:
        try:
            with winreg.OpenKey(hive, key) as handle:
                paths.extend(winreg.QueryValueEx(handle, 'Path')[0].split(os.pathsep))
        except OSError:
            pass
    def subkeys(hive, path):
        try:
            with winreg.OpenKey(hive, path) as handle:
                return [winreg.EnumKey(handle, i) for i in range(winreg.QueryInfoKey(handle)[0])]
        except OSError:
            return []
    for version in subkeys(winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Comsol'):
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, 'SOFTWARE\\Comsol\\' + version) as k:
                folder = local_dir(winreg.QueryValueEx(k, 'COMSOLROOT')[0])
                if folder:
                    apps['COMSOL'].append(folder)
        except OSError:
            pass
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for folder in (r'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', r'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'):
            for key in subkeys(hive, folder):
                try:
                    with winreg.OpenKey(hive, folder + '\\' + key) as k:
                        name = winreg.QueryValueEx(k, 'DisplayName')[0]
                        if name not in ('Zotero', 'Blender', 'DeepSeek Harness'):
                            continue
                        loc = local_dir(winreg.QueryValueEx(k, 'InstallLocation')[0])
                        if loc and loc not in apps[name]:
                            apps[name].append(loc)
                except OSError:
                    continue
    return paths, apps

def add_cli(inv, path, source, category, explicit=False):
    suffix = path.suffix.lower()
    if suffix not in ('.exe', '.com', '.cmd', '.bat', '.ps1'):
        return
    name = path.stem.casefold()
    if not COMMAND.fullmatch(name):
        return
    alias = False
    try:
        if not path.is_file():
            return
        if suffix == '.exe' and not explicit and not console_exe(path):
            alias = name in ALIASES and path.parent.name.casefold() == 'windowsapps'
            if not alias:
                return
    except OSError:
        return
    category, summary = CLI_HELP.get(name, (category, '命令行入口。可在详情中查看安装位置与来源。'))
    if name.startswith('comsol'):
        category = '科学计算'
    identifier = name if source == 'PATH' else path.as_posix()
    row = inv.add('cli', name, name, category, source, identifier, summary,
                  '执行别名已发现' if alias else '命令文件已发现', source + ' · ' + path.as_posix())
    if row['status'] == '执行别名已发现' and not alias:
        row['status'] = '命令文件已发现'

def scan_python(inv, folder, label, headers=None, metrics=None):
    def module_exists(name):
        return (folder/name).is_dir() or (folder/(name+'.py')).is_file() or any(folder.glob(name+'.*.pyd'))
    for dist in metadata.distributions(path=[str(folder)]):
        try:
            # Keep importlib's discovery order and its handling of non-filesystem or
            # unusual distributions. The Go cache only replaces two header reads.
            pair = cached_header(dist,folder,headers)
            if metrics is not None:
                name = 'goHeaders' if pair is not None else 'pythonHeaders'
                metrics[name] = metrics.get(name,0) + 1
            if pair is not None:
                pkg, version = pair
            else:
                message = dist.metadata
                pkg, version = message.get('Name') or '', message.get('Version') or ''
            if not PACKAGE.fullmatch(pkg):
                continue
            if not re.fullmatch(r'[\w.+!-]{0,64}', version):
                version = ''
            modules = (dist.read_text('top_level.txt') or '').splitlines()
            norm = re.sub(r'[-_.]+', '-', pkg).lower()
            candidates = modules or [IMPORT_ALIASES.get(norm, norm.replace('-', '_'))]
            modules = sorted({m for m in candidates if re.fullmatch(r'[A-Za-z_]\w*', m) and not m.startswith('_')
                              and m.lower() not in ('tests','test','examples','docs') and module_exists(m)})
            if not modules:
                continue
            inv.add('api', 'python/'+norm, pkg, 'Python 包接口', 'Python', 'import '+', '.join(modules),
                    '本机 Python 包的模块入口。', '包与模块已发现，导入未验证',
                    label+' · '+folder.as_posix()+' · '+pkg+' '+version)
        except (OSError, ValueError, UnicodeError):
            continue

def scan_runtime(inv, manifest, *, backend='auto', worker_root=ROOT, metrics=None):
    seen_python = set()
    python_sites = []
    for entry in manifest.get('environments', []):
        label = str(entry['name'])
        py = local_dir(entry.get('python'))
        if py and py.is_file():
            for path in list_dir(py.parent):
                add_cli(inv, path, label, '技能运行环境')
            site = py.parent.parent/'Lib/site-packages'
            if site.is_dir() and site not in seen_python:
                seen_python.add(site)
                python_sites.append((site,label))
        node_root = local_dir(entry.get('runtime') or entry.get('cwd'))
        if entry.get('node') and node_root:
            for path in list_dir(node_root/'node_modules/.bin'):
                add_cli(inv, path, label, '技能运行环境')
            for pkg in entry.get('packages', {}):
                if not PACKAGE.fullmatch(pkg):
                    continue
                p = node_root/'node_modules'/pkg/'package.json'
                info = load_json(p, {})
                if info.get('name') == pkg and (info.get('main') or info.get('module') or info.get('exports') or (p.parent/'index.js').is_file()):
                    inv.add('api', 'node/'+pkg, pkg, 'Node.js 包接口', 'Node.js', pkg, '已登记 Node.js 环境中的程序包入口。',
                            '包元数据已发现，加载未验证', label+' · '+p.as_posix())
    site = Path(sys.prefix)/'Lib/site-packages'
    if site.is_dir() and site not in seen_python:
        python_sites.append((site,'采集器 Python'))
    batch = read_batch(worker_root,[s for s,_ in python_sites],backend)
    if metrics is not None:
        metrics.update(engine='go' if batch is not None else 'python', sites=len(python_sites))
    for index,(folder,label) in enumerate(python_sites):
        scan_python(inv,folder,label,None if batch is None else batch[index],metrics)

def host_only(url):
    try:
        parsed = urlsplit(url)
        host = parsed.hostname
        if parsed.scheme not in ('http', 'https') or not host or not re.fullmatch(r'[A-Za-z0-9.:\-]+',host):
            return ''
        if ':' in host:
            host = '['+host+']'
        return parsed.scheme+'://'+host+((':'+str(parsed.port)) if parsed.port else '')
    except (ValueError, TypeError):
        return ''

def add_http(inv, key, name, identifier, evidence, status='有本地配置，连通性与权限未验证', category='HTTP 服务'):
    inv.add('api', 'service/'+key, name, category, '服务配置', identifier,
            '详情记录本机登记依据和可确认的服务标识。', status, evidence)

def scan_paper_services(inv, home):
    site = home/'AppData/Roaming/uv/tools/paper-search-mcp/Lib/site-packages'
    roots = [site]
    for link in sorted(site.glob('__editable__*paper_search*.pth')):
        for line in link.read_text(encoding='utf-8-sig',errors='replace').splitlines():
            folder = local_dir(line)
            if folder:
                roots.append(folder)
    platforms = {'crossref':('Crossref','api.crossref.org'), 'pubmed':('PubMed','eutils.ncbi.nlm.nih.gov'),
        'pmc':('PubMed Central','eutils.ncbi.nlm.nih.gov'), 'openalex':('OpenAlex','api.openalex.org'),
        'arxiv':('arXiv','export.arxiv.org'), 'europepmc':('Europe PMC','www.ebi.ac.uk'),
        'zenodo':('Zenodo','zenodo.org'), 'core':('CORE','api.core.ac.uk'), 'doaj':('DOAJ','doaj.org'),
        'hal':('HAL','api.archives-ouvertes.fr'), 'elsevier':('Elsevier','api.elsevier.com'),
        'unpaywall':('Unpaywall','api.unpaywall.org'), 'biorxiv':('bioRxiv','api.biorxiv.org'),
        'medrxiv':('medRxiv','api.biorxiv.org'), 'wos':('Web of Science','api.clarivate.com'),
        'ieee':('IEEE Xplore','ieeexploreapi.ieee.org'), 'openaire':('OpenAIRE','api.openaire.eu')}
    for root in roots:
        for key, (title, host) in platforms.items():
            module = root/'paper_search_mcp/academic_platforms'/(key+'.py')
            if not module.is_file():
                continue
            try:
                tree = ast.parse(module.read_text(encoding='utf-8-sig'))
            except (OSError, SyntaxError, UnicodeError):
                continue
            origins = {host_only(n.value) for n in ast.walk(tree) if isinstance(n,ast.Constant) and isinstance(n.value,str) and n.value.startswith(('https://','http://'))}
            origin = next((scheme+host for scheme in ('https://','http://') if scheme+host in origins),None)
            if origin:
                add_http(inv,key,title+' API',origin,'已安装的 paper-search 适配器 · '+module.as_posix(),'检索适配器已发现，访问权限未验证')

def scan_services(inv, home, apps, env):
    config_path = home/'.codex/config.toml'
    if config_path.is_file():
        cfg = tomllib.loads(config_path.read_text(encoding='utf-8-sig'))
        current = cfg.get('model_provider')
        providers = cfg.get('model_providers', {})
        for name in set(providers) | ({current} if isinstance(current, str) else set()):
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,64}', name):
                continue
            origin = host_only(providers.get(name,{}).get('base_url',''))
            add_http(inv, 'model/'+name, name+' 模型接口', origin or name, 'Codex · config.toml · '+('当前 model_provider' if name == current else 'model_providers'),
                     '提供方已登记，独立 API 权限未验证', '模型服务')
        for name, service in cfg.get('mcp_servers',{}).items():
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', name):
                continue
            origin = host_only(service.get('url',''))
            if origin:
                add_http(inv,'mcp/'+name,name+' HTTP 服务',origin,'Codex · config.toml · mcp_servers.'+name,
                         '配置已禁用' if service.get('enabled') is False else 'HTTP 地址已配置，调用未验证')
            command = local_dir(service.get('command'))
            if command and command.is_file():
                add_cli(inv,command,'MCP 启动配置','工具服务')
    for folder in apps.get('Zotero',[]):
        if (folder/'zotero.exe').is_file():
            add_http(inv,'zotero-local','Zotero 本机 API','http://127.0.0.1:23119/api/',
                     '桌面程序 · '+(folder/'zotero.exe').as_posix(),'桌面程序已发现，HTTP 服务状态未验证')
    for file in ('credentials.json','kaggle.json','access_token'):
        if (home/'.kaggle'/file).is_file():
            add_http(inv,'kaggle','Kaggle API','Kaggle','Kaggle 本地账户配置文件存在','发现配置文件，账户权限未验证')
            break
    # Only retain variable NAMES. Never store their contents, credentials from files, or raw provider URLs.
    for var in sorted(env):
        if ENV_NAME.fullmatch(var) and re.search(r'_(?:API|API_KEY|API_TOKEN|API_BASE|BASE_URL|API_ENDPOINT)$',var,re.I) and env.get(var):
            upper = var.upper()
            add_http(inv,'env/'+upper,upper,upper,'已定义环境变量名 · '+upper,'仅发现变量，服务地址与权限不确定','环境变量线索')
    paper_cfg = home/'.config/paper-search-mcp/.env'
    if paper_cfg.is_file():
        services = {'PAPER_SEARCH_MCP_ELSEVIER_API_KEY':('elsevier','Elsevier'),
                    'PAPER_SEARCH_MCP_UNPAYWALL_EMAIL':('unpaywall','Unpaywall')}
        for line in paper_cfg.read_text(encoding='utf-8-sig',errors='replace').splitlines():
            match = re.match(r'^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$',line)
            if match and match[1] in services and match[2].strip().strip('"\'') and not match[2].lstrip().startswith('#'):
                key, title = services[match[1]]
                add_http(inv,key,title+' API',title,'paper-search-mcp 配置项 · '+match[1])
    for folder in apps.get('COMSOL',[]):
        for name in BUNDLED_COMSOL:
            add_cli(inv,folder/'bin/win64'/(name+'.exe'),'COMSOL 注册安装目录','科学计算',True)
        for jar in sorted((folder/'plugins').glob('com.comsol.api_*.jar')):
            try:
                with zipfile.ZipFile(jar) as archive:
                    archive.getinfo('com/comsol/model/Model.class')
                    archive.getinfo('com/comsol/model/util/ModelUtil.class')
                inv.add('api','java/comsol-model','COMSOL Java API','软件 SDK','COMSOL','com.comsol.model.util.ModelUtil',
                        '从 Java 访问 COMSOL 模型与 ModelUtil。','API 类文件已发现，模型调用未验证',jar.as_posix())
            except (KeyError, OSError, zipfile.BadZipFile):
                continue
    for folder in apps.get('Blender',[]):
        add_cli(inv,folder/'blender.exe','Blender 注册安装目录','科学可视化',True)
        for module in sorted(folder.glob('*/scripts/modules/bpy/__init__.py')):
            inv.add('api','blender/bpy','Blender Python API','软件 SDK','Blender','import bpy',
                    '在 Blender 的 Python 环境中访问场景与渲染功能。','安装目录含 bpy，场景调用未验证',module.as_posix())
    for folder in apps.get('DeepSeek Harness',[]):
        add_cli(inv,folder/'resources/runtime/cli/bin/dsh.cmd','DeepSeek Harness 注册安装目录','AI 工具')
    for profile in ('desktop','headless'):
        settings = home/'.dsh/profiles'/profile/'cordis.patch.yml'
        if settings.is_file():
            model_block = False
            for line in settings.read_text(encoding='utf-8-sig',errors='replace').splitlines():
                if line.startswith('-'):
                    model_block = False
                if re.fullmatch(r'  name:\s*[\x27"]?@deepseek-ai/dsh-agent-default-model[\x27"]?\s*',line):
                    model_block = True
                match = re.fullmatch(r'    provider:\s*[\x27"]?([a-zA-Z][\w.-]{0,47})[\x27"]?\s*',line)
                if model_block and match:
                    provider = match[1]
                    add_http(inv,'dsh/'+provider,'DSH 模型接口 · '+provider,provider,
                             'DSH '+profile+' 配置 · dsh-agent-default-model.provider',
                             '已登记提供方标识，实际端点和权限不确定','模型服务')
    add_cli(inv,home/'.local/share/alipay-bot-cli/runtime/alipay-bot.exe','本机用户工具','应用工具',True)

def scan_methods(inv, source):
    for wire in source.get('names', []):
        if not isinstance(wire, str) or not METHOD.fullmatch(wire):
            continue
        parts = wire.split('__')
        if len(parts) == 3 and parts[0] == 'mcp':
            namespace, operation = parts[1:]
            group = namespace
            category = 'MCP 工具接口'
            if namespace == 'codex_apps':
                group = next((g for g in APP_GROUPS if operation.startswith(g+'_')),namespace)
                if group != namespace:
                    operation = operation[len(group)+1:]
                category = '应用连接器接口'
        elif len(parts) == 2:
            group, operation = parts
            category = '内置工具接口'
        else:
            continue
        inv.add('api','method/'+wire,group+'.'+operation,category,group,wire,
                group+' 提供的 '+operation+' 接口。','会话清单已列出，业务调用未验证',
                '会话工具目录 · '+wire,session=True)

def method_snapshot(data_dir):
    """Use the latest dated session manifest; a background scan cannot renew its observation."""
    specific = load_json(data_dir/'session-api-methods.json',{})
    meta = load_json(data_dir/'session-tools-meta.json',{})
    legacy = load_json(data_dir/'session-tools-final.json',[])
    candidates = [specific, {'capturedAt':meta.get('capturedAt'),'names':[r.get('name') for r in legacy if isinstance(r,dict)]}]
    dated = []
    for source in candidates:
        if not isinstance(source.get('names'),list) or not any(isinstance(n,str) and METHOD.fullmatch(n) for n in source['names']):
            continue
        try:
            date = dt.datetime.fromisoformat(source['capturedAt'].replace('Z','+00:00'))
            if date.tzinfo is not None:
                dated.append((date,source))
        except (AttributeError, KeyError, ValueError):
            continue
    return max(dated,key=lambda pair:pair[0])[1] if dated else {}

def collect(data_dir, env=None, *, backend='auto', worker_root=ROOT, metrics=None):
    env = dict(os.environ) if env is None else env
    home = Path.home()
    paths, apps = win_sources()
    inv = Inventory()
    seen = set()
    for raw in env.get('PATH',env.get('Path','')).split(os.pathsep) + paths:
        folder = local_dir(raw)
        if not folder or folder in seen or '/.codex/tmp/' in folder.as_posix().lower():
            continue
        seen.add(folder)
        category = 'Windows 系统命令' if folder.is_relative_to(Path(env.get('SystemRoot','C:/Windows'))) else 'PATH 命令'
        for path in list_dir(folder):
            add_cli(inv,path,'PATH',category)
    manifest = load_json(home/'.codex/skill-runtimes/manifest.json',{})
    scan_runtime(inv, manifest, backend=backend, worker_root=worker_root, metrics=metrics)
    scan_paper_services(inv,home)
    scan_services(inv,home,apps,env)
    helper = load_json(data_dir/'auto-update-config.json', {})
    port = helper.get('port')
    if isinstance(port,int) and 0 < port < 65536:
        add_http(inv,'atlas-loopback','能力图谱本机更新 API','http://127.0.0.1:'+str(port)+'/health',
                 '本工程的服务端口和 /health 路由','本机服务已配置，运行状态未验证')
    methods = method_snapshot(data_dir)
    scan_methods(inv,methods)
    offset = int(env.get('ATLAS_UTC_OFFSET_MINUTES','540'))
    return {'version':1,'capturedAt':dt.datetime.now(dt.timezone(dt.timedelta(minutes=offset))).isoformat(),
            'methodsObservedAt':methods.get('capturedAt'),'cli':inv.items('cli'),'api':inv.items('api')}

def attach(atlas, inventory):
    atlas['environment'] = inventory
    atlas['summary'].update(cliCommands=len(inventory['cli']),apiEntries=len(inventory['api']))

def validate(inventory):
    if inventory.get('version') != 1 or not inventory.get('capturedAt'):
        raise ValueError('环境目录缺少采集信息')
    all_ids = set()
    for kind in ('cli','api'):
        for row in inventory[kind]:
            if row['entryType'] != kind or row['id'] != stable_id(kind,row['identity']) or row['id'] in all_ids or not row['evidence']:
                raise ValueError('环境条目标识或来源无效')
            if row['observation'] == 'session' and not inventory.get('methodsObservedAt'):
                raise ValueError('会话接口清单缺少观察时间')
            all_ids.add(row['id'])

if __name__ == '__main__':
    import argparse
    from time import perf_counter
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend',choices=('auto','go','python'),default='auto')
    parser.add_argument('--worker-root',type=Path,default=ROOT,help='Fixed atlas installation used by a staged refresh')
    parser.add_argument('--stats-json',action='store_true',help='Print only non-sensitive timing and reader counts')
    args = parser.parse_args()
    data = ROOT/'data'
    metrics = {}
    start = perf_counter()
    inventory = collect(data,backend=args.backend,worker_root=args.worker_root,metrics=metrics)
    validate(inventory)
    (data/'environment-catalog.json').write_text(json.dumps(inventory,ensure_ascii=False,indent=2),encoding='utf-8')
    metrics['elapsedMs'] = round((perf_counter()-start)*1000,1)
    if not args.stats_json:
        print('Discovered',len(inventory['cli']),'CLI commands and',len(inventory['api']),'API entries.')
    print(json.dumps(metrics))
