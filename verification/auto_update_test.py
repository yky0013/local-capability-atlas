import datetime as dt
import hashlib
import http.client
import json
import pathlib
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from update_engine import semantic_inventory, sync_translations, atomic_write, inputs_fingerprint, write_json
from auto_update_service import UpdateController,make_server


class AutomaticUpdateTests(unittest.TestCase):
    def finish(self, controller):
        deadline = time.monotonic() + 3
        while controller.snapshot()['phase'] == 'checking' and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertNotEqual(controller.snapshot()['phase'], 'checking')
        return controller.snapshot()

    def test_local_midnight_manual_checks_and_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            calls = []
            def run():
                calls.append(1)
                return {'revision':'same', 'changed':False}
            before = dt.datetime(2026,12,7,23,59,59).astimezone(dt.timezone.utc).isoformat()
            after = dt.datetime(2026,12,8,0,0,1).astimezone(dt.timezone.utc).isoformat()
            with patch('auto_update_service.now', return_value=before) as clock:
                helper = UpdateController(root, run)
                helper.start(manual=True)
                self.assertIsNone(self.finish(helper)['lastAutomaticDate'])
                helper.start()
                self.assertEqual(self.finish(helper)['lastAutomaticDate'], '2026-12-07')
                self.assertTrue(helper.start()['dailyLimitReached'])
                helper = UpdateController(root, run)
                self.assertTrue(helper.start()['dailyLimitReached'])
                for _ in range(2):
                    self.assertEqual(helper.start(manual=True)['phase'], 'checking')
                    self.finish(helper)
                self.assertTrue(helper.start()['dailyLimitReached'])
                self.assertEqual(len(calls), 4)
                clock.return_value = after
                helper.start()
                self.assertEqual(self.finish(helper)['lastAutomaticDate'], '2026-12-08')
                self.assertTrue(helper.start()['dailyLimitReached'])
                self.assertEqual(len(calls), 5)

    def test_failed_or_interrupted_auto_check_keeps_slot_and_allows_manual_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            def fail():
                raise RuntimeError('failed to refresh')
            helper = UpdateController(root, fail)
            helper.start()
            failed = self.finish(helper)
            self.assertEqual(failed['phase'], 'error')
            self.assertTrue(helper.start()['dailyLimitReached'])
            write_json(helper.status_file, {**failed, 'phase':'checking'})
            restarted = UpdateController(root, lambda: {'revision':'fixed', 'changed':False})
            skipped = restarted.start()
            self.assertEqual(skipped['phase'], 'error')
            self.assertTrue(skipped['dailyLimitReached'])
            self.assertEqual(restarted.start(manual=True)['phase'], 'checking')
            self.assertEqual(self.finish(restarted)['phase'], 'ready')

    def test_upgrade_counts_a_preexisting_check_and_failed_reservation_never_scans(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            checked = dt.datetime.now(dt.timezone.utc).isoformat()
            write_json(root/'data/auto-update-status.json', {'phase':'ready', 'checkedAt':checked})
            runner = unittest.mock.Mock()
            helper = UpdateController(root, runner)
            self.assertTrue(helper.start()['dailyLimitReached'])
            with patch('auto_update_service.write_json', side_effect=OSError()):
                self.assertEqual(helper.start(manual=True)['phase'], 'error')
            runner.assert_not_called()

    def test_server_is_loopback_only_and_rejects_untrusted_origins_or_tokens(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls=[];cfg={'port':0,'token':'test-token'}
            server=make_server(pathlib.Path(tmp),cfg,lambda:(calls.append(1) or {'revision':'one','changed':False}))
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            def request(headers,path='/api/check'):
                connection=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=3)
                connection.request('POST',path,body='{}',headers=headers)
                response=connection.getresponse();body=response.read();status=response.status;connection.close();return status
            try:
                self.assertEqual(server.server_address[0],'127.0.0.1')
                self.assertEqual(request({'Origin':'https://example.org','X-Atlas-Token':'test-token'}),403)
                self.assertEqual(request({'Origin':'null','X-Atlas-Token':'wrong'}),403)
                self.assertEqual(calls,[])
                self.assertEqual(request({'Origin':'null','X-Atlas-Token':'test-token'}),202)
                deadline=time.monotonic()+2
                while server.controller.snapshot()['phase']=='checking' and time.monotonic()<deadline:time.sleep(.01)
                self.assertEqual(calls,[1])
                headers={'Origin':'null','X-Atlas-Token':'test-token'}
                self.assertEqual(request(headers),200)
                self.assertEqual(request({'X-Atlas-Token':'wrong'},'/api/check/manual'),403)
                self.assertEqual(request(headers,'/api/check/manual'),202)
                self.finish(server.controller)
                self.assertEqual(calls,[1,1])
            finally:server.shutdown();server.server_close();thread.join()

    def test_generated_atlas_does_not_make_the_next_open_look_like_new_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=pathlib.Path(tmp);root=base/'workspace/outputs/atlas';(root/'data').mkdir(parents=True);(root/'src').mkdir()
            with patch('update_engine.pathlib.Path.home',return_value=base/'profile'):
                (root/'data/atlas.json').write_text(json.dumps({'skills':[{'links':[{'path':str(root/'old-link')}]}]}),encoding='utf-8')
                before=inputs_fingerprint(root,root,'unused',{})
                (root/'data/atlas.json').write_text(json.dumps({'skills':[{'links':[{'path':str(root/'new-link')}]}]}),encoding='utf-8')
                self.assertEqual(before,inputs_fingerprint(root,root,'unused',{}))

    def test_inventory_ignores_collection_time_but_tracks_real_changes(self):
        a={'result':{'data':[{'skills':[{'name':'one','path':'C:/one','enabled':True}]}]},'_capturedAt':'old'}
        b=json.loads(json.dumps(a));b['_capturedAt']='new'
        self.assertEqual(semantic_inventory(a,{}),semantic_inventory(b,{}))
        b['result']['data'][0]['skills'][0]['enabled']=False
        self.assertNotEqual(semantic_inventory(a,{}),semantic_inventory(b,{}))

    def test_matching_translation_survives_plugin_path_upgrade(self):
        old={'old-id':{'sourceSha256':'same','text':'中文\n','sha256':'zh'}}
        current={'skills':[{'id':'new-id','sha256':'same','lineCount':1},{'id':'changed','sha256':'different','lineCount':1}]}
        result=sync_translations(current,old)
        self.assertEqual(result['new-id']['text'],'中文\n')
        self.assertNotIn('changed',result)

    def test_no_scan_at_startup_and_concurrent_open_requests_share_one_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            started=threading.Event();release=threading.Event();calls=[]
            def run():
                calls.append(1);started.set();release.wait(3)
                return {'revision':'new','changed':True}
            controller=UpdateController(pathlib.Path(tmp),run)
            time.sleep(.04);self.assertEqual(calls,[])
            first=controller.start();self.assertTrue(started.wait(1))
            second=controller.start();self.assertEqual(first['runId'],second['runId'])
            release.set()
            deadline=time.monotonic()+2
            while controller.snapshot()['phase']=='checking' and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(calls,[1]);self.assertEqual(controller.snapshot()['phase'],'ready')

    def test_failed_update_preserves_old_page_and_reports_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);page=root/'打开分类网页.html';page.write_text('previous',encoding='utf-8')
            def fail():raise RuntimeError('validation failed')
            controller=UpdateController(root,fail);controller.start()
            deadline=time.monotonic()+2
            while controller.snapshot()['phase']=='checking' and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(controller.snapshot()['phase'],'error')
            self.assertEqual(page.read_text(encoding='utf-8'),'previous')

    def test_atomic_write_leaves_no_partial_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            page=pathlib.Path(tmp)/'page.html';page.write_bytes(b'old')
            atomic_write(page,b'new complete document')
            self.assertEqual(page.read_bytes(),b'new complete document')
            self.assertEqual([p.name for p in page.parent.iterdir()],['page.html'])


if __name__=='__main__':unittest.main()
