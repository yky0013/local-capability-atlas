"""Regression checks for local discovery, provenance and credential redaction."""
import json
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import environment_catalog as catalog
import update_engine

class EnvironmentCatalogTests(unittest.TestCase):
    def test_duplicate_commands_keep_all_locations_and_stable_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            inv = catalog.Inventory()
            for folder, suffix in [('one','.cmd'),('two','.ps1')]:
                path = root/folder/('sample'+suffix)
                path.parent.mkdir()
                path.write_text('this file must not be executed',encoding='utf8')
                catalog.add_cli(inv,path,'PATH','PATH 命令')
            [row] = inv.items('cli')
            self.assertEqual(row['id'], catalog.stable_id('cli','sample'))
            self.assertEqual(len(row['evidence']),2)

    def test_only_public_origins_and_variable_names_are_persisted(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            (home/'.codex').mkdir()
            (home/'.codex/config.toml').write_text(
                'model_provider="example"\n[model_providers.example]\nbase_url="https://user:PRIVATE_PASSWORD@domain.test:8443/PRIVATE_PATH?key=PRIVATE_QUERY"\n'
                '[mcp_servers.service]\nurl="https://domain.test/PRIVATE_MCP#PRIVATE_FRAGMENT"\n',encoding='utf8')
            file = home/'.config/paper-search-mcp/.env'
            file.parent.mkdir(parents=True)
            file.write_text('PAPER_SEARCH_MCP_ELSEVIER_API_KEY=PRIVATE_KEY\nPAPER_SEARCH_MCP_UNPAYWALL_EMAIL=PRIVATE_EMAIL\n',encoding='utf8')
            inv = catalog.Inventory()
            catalog.scan_services(inv,home,{}, {'SAMPLE_API_KEY':'PRIVATE_VALUE'})
            encoded = json.dumps(inv.items('api'))
            self.assertNotIn('PRIVATE_',encoded)
            self.assertIn('https://domain.test:8443', encoded)
            self.assertIn('SAMPLE_API_KEY',encoded)
            self.assertIn('ELSEVIER_API_KEY',encoded)
            self.assertEqual(catalog.host_only('file:///private/path'),'')
            self.assertEqual(catalog.host_only('https://domain.test:bad/private'),'')

    def test_registered_python_module_is_discovered_without_importing_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            info = root/'Fixture_Pkg-1.0.dist-info'
            info.mkdir();(info/'METADATA').write_text('Metadata-Version: 2.1\nName: Fixture-Pkg\nVersion: 1.0\n',encoding='utf8')
            (info/'top_level.txt').write_text('fixture_module\n',encoding='utf8')
            (root/'fixture_module.py').write_text('raise RuntimeError("must not import")',encoding='utf8')
            inv = catalog.Inventory()
            catalog.scan_python(inv,root,'fixture')
            self.assertEqual(inv.items('api')[0]['identifier'],'import fixture_module')
            self.assertEqual(inv.items('api')[0]['identity'],'python/fixture-pkg')

    def test_session_methods_keep_real_observation_and_distinguish_connectors(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            def save(name,value): (root/name).write_text(json.dumps(value),encoding='utf8')
            save('session-api-methods.json',{'capturedAt':'2026-02-02T01:00:00+00:00','names':['mcp__codex_apps__google_drive_list_files','invalid name']})
            save('session-tools-meta.json',{'capturedAt':'2026-01-01T00:00:00Z'})
            save('session-tools-final.json',[{'name':'mcp__example__old'}])
            record = catalog.method_snapshot(root)
            inv = catalog.Inventory();catalog.scan_methods(inv,record)
            [row]=inv.items('api')
            self.assertEqual((row['category'],row['group'],row['observation']),('应用连接器接口','google_drive','session'))
            save('session-tools-meta.json',{'capturedAt':'2026-03-01T00:00:00Z'})
            self.assertEqual(catalog.method_snapshot(root)['names'],['mcp__example__old'])

    def test_fingerprint_tracks_environment_changes_but_not_scan_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=pathlib.Path(tmp);root=base/'work/outputs/atlas';data=root/'data'
            data.mkdir(parents=True);(root/'src').mkdir()
            def scan(name,time):
                (data/'environment-catalog.json').write_text(json.dumps({'capturedAt':time,'cli':[name],'api':[]}),encoding='utf8')
                return update_engine.inputs_fingerprint(root,root,'unused',{})
            with patch('update_engine.pathlib.Path.home',return_value=base/'profile'):
                first=scan('cli-one','a')
                self.assertEqual(first,scan('cli-one','b'))
                self.assertNotEqual(first,scan('cli-two','b'))

if __name__=='__main__':
    unittest.main()
