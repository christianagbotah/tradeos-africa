import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import subprocess
import shutil
import unittest
from unittest.mock import patch

MODULE = Path(__file__).resolve().parent.parent / "ops/release/check-root-backup-evidence.py"
spec = importlib.util.spec_from_file_location("backup_evidence", MODULE)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
NOW = dt.datetime(2026,11,25,12,0,tzinfo=dt.timezone.utc)

class BackupEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.backup = self.root / "20261125T115900Z"
        self.backup.mkdir(mode=0o700)
        lines = []
        for name in sorted(module.FILES):
            file = self.backup/name
            file.write_bytes(b"synthetic data")
            file.chmod(0o600)
            lines.append(hashlib.sha256(file.read_bytes()).hexdigest()+"  "+name)
        for name, data in (
            ("SHA256SUMS","\n".join(lines)+"\n"),
            ("restore-status.json",json.dumps({"databaseCount":3,"isolatedRestoresVerified":3,"migrationRows":60,"financialTablesVerified":5,"sourceDatabasesModified":False,"offsiteVerified":False})),
        ):
            file=self.backup/name
            file.write_text(data);file.chmod(0o600)
        # CI runs unprivileged. Only substitute ownership check for fixtures.
        original=module.checked
        def check_fixture(path,directory=False):
            if os.geteuid()==0:
                return original(path,directory)
            import stat
            s=path.lstat()
            if s.st_uid!=os.geteuid() or s.st_mode&0o077 or not (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode)):
                raise ValueError("Untrusted fixture")
            return s
        self.patch=patch.object(module,"checked",check_fixture)
        self.patch.start()
    def tearDown(self):
        self.patch.stop();self.temp.cleanup()
    def test_fresh_and_stale(self):
        self.assertTrue(module.evidence(self.root,NOW)["fresh"])
        self.assertFalse(module.evidence(self.root,NOW+dt.timedelta(hours=2))["fresh"])
        self.assertFalse(module.evidence(self.root,NOW)["offsiteVerified"])
    def test_corrupted_archive_rejected(self):
        (self.backup/"tradeos_staging.dump").write_bytes(b"tampered")
        with self.assertRaises(ValueError):module.evidence(self.root,NOW)
    def test_incomplete_restore_rejected(self):
        (self.backup/"restore-status.json").write_text("{}")
        with self.assertRaises(ValueError):module.evidence(self.root,NOW)
    def test_writable_backup_rejected(self):
        (self.backup/"tradeos_staging.dump").chmod(0o644)
        with self.assertRaises(ValueError):module.evidence(self.root,NOW)

    def test_exact_81_restore_count_and_partial_rejection(self):
        report = self.backup / "restore-status.json"
        data = json.loads(report.read_text())
        data["migrationRows"] = 81
        report.write_text(json.dumps(data))
        self.assertEqual(module.evidence(self.root,NOW)["migrationRows"],81)
        data["migrationRows"] = 80
        report.write_text(json.dumps(data))
        with self.assertRaises(ValueError):module.evidence(self.root,NOW)

    def fresh_fixture(self):
        now=dt.datetime.now(dt.timezone.utc)
        new=self.root/(now-dt.timedelta(seconds=10)).strftime("%Y%m%dT%H%M%SZ")
        self.backup.rename(new)
        self.backup=new
        return now

    def receipt(self, now, **overrides):
        data={"scope":"tradeos-africa/staging","batch":self.backup.name,
              "configurationBinding":"a"*64,"manifestSha256":module.sha256(self.backup/"SHA256SUMS"),
              "restoreReportSha256":module.sha256(self.backup/"restore-status.json"),
              "snapshotId":"b"*64,"retrievedFiles":sorted(module.FILES|{"SHA256SUMS","restore-status.json"}),
              "verifiedAt":now.isoformat()}
        data.update(overrides)
        f=self.backup/"offsite-receipt.json"
        f.write_text(json.dumps(data))
        f.chmod(0o600)

    def test_local_status_flag_is_not_offsite_proof(self):
        report=self.backup/"restore-status.json"
        data=json.loads(report.read_text())
        data["offsiteVerified"]=True
        report.write_text(json.dumps(data))
        with patch.object(module,"configuration",side_effect=ValueError("not configured")):
            self.assertFalse(module.evidence(self.root,NOW)["offsiteVerified"])

    def test_receipt_is_bound_to_batch_manifest_report_config_and_time(self):
        with patch.object(module,"configuration",return_value=({},[],"a"*64)):
            self.receipt(NOW)
            self.assertTrue(module.evidence(self.root,NOW)["offsiteVerified"])
            for key,value in [("batch","wrong"),("configurationBinding","x"*64),
                ("manifestSha256","0"*64),("restoreReportSha256","0"*64),
                ("snapshotId","latest"),("retrievedFiles",[]),("scope","other"),
                ("verifiedAt",(NOW+dt.timedelta(seconds=1)).isoformat()),
                ("verifiedAt",(NOW-dt.timedelta(hours=2)).isoformat())]:
                with self.subTest(key=key):
                    self.receipt(NOW,**{key:value})
                    self.assertFalse(module.evidence(self.root,NOW)["offsiteVerified"])
            self.receipt(NOW)
            report=self.backup/"restore-status.json"
            report.write_text(report.read_text()+" ")
            self.assertFalse(module.evidence(self.root,NOW)["offsiteVerified"])

    def test_missing_configuration_never_invokes_remote(self):
        with patch.object(module,"configuration",side_effect=ValueError("not configured")),patch.object(module.subprocess,"run") as run:
            with self.assertRaises(ValueError):
                module.replicate(self.root,NOW)
            run.assert_not_called()

    def test_exact_snapshot_and_all_files_retrieved(self):
        now=self.fresh_fixture()
        commands=[]
        snapshot="b"*64
        names=sorted(module.FILES|{"SHA256SUMS","restore-status.json"})
        def fake_run(args,**kwargs):
            commands.append(args)
            self.assertIn("backup",args)
            self.assertEqual(args[-6:],[str(self.backup/name) for name in names])
            return subprocess.CompletedProcess(args,0,stdout=json.dumps({"message_type":"summary","snapshot_id":snapshot}).encode()+b"\n")
        def fake_retrieve(args,env,size,timeout):
            self.assertGreater(timeout,0)
            self.assertLessEqual(timeout,300)
            commands.append(args)
            self.assertEqual(args[-2],snapshot)
            self.assertEqual(size,Path(args[-1]).stat().st_size)
            return module.sha256(Path(args[-1]))
        with patch.object(module,"configuration",return_value=({},[],"a"*64)),patch.object(module.subprocess,"run",side_effect=fake_run),patch.object(module,"retrieve_digest",side_effect=fake_retrieve):
            self.assertTrue(module.replicate(self.root,now)["offsiteVerified"])
            self.assertEqual(len(commands),7)
            self.assertTrue(module.evidence(self.root,dt.datetime.now(dt.timezone.utc))["offsiteVerified"])
            self.assertFalse(json.loads((self.backup/"restore-status.json").read_text())["offsiteVerified"])

    def test_shared_deadline_never_starts_another_transfer(self):
        now=self.fresh_fixture()
        def fake_run(args,**kwargs):
            self.assertGreater(kwargs["timeout"],0)
            self.assertLessEqual(kwargs["timeout"],600)
            return subprocess.CompletedProcess(args,0,stdout=json.dumps({"message_type":"summary","snapshot_id":"b"*64}).encode())
        elapsed=[100.0]
        def retrieve(args,env,size,timeout):
            self.assertLessEqual(timeout,300)
            elapsed[0]+=module.REPLICATION_BUDGET_SECONDS
            return module.sha256(Path(args[-1]))
        with patch.object(module,"configuration",return_value=({},[],"a"*64)),patch.object(module.time,"monotonic",side_effect=lambda:elapsed[0]),patch.object(module.subprocess,"run",side_effect=fake_run),patch.object(module,"retrieve_digest",side_effect=retrieve) as dump:
            with self.assertRaisesRegex(ValueError,"deadline exceeded"):
                module.replicate(self.root,now)
            self.assertEqual(dump.call_count,1)
            self.assertFalse((self.backup/"offsite-receipt.json").exists())

    def test_failed_retrieval_cannot_create_receipt(self):
        now=self.fresh_fixture()
        def fake_run(args,**kwargs):
            return subprocess.CompletedProcess(args,0,stdout=json.dumps({"message_type":"summary","snapshot_id":"b"*64}).encode())
        with patch.object(module,"configuration",return_value=({},[],"a"*64)),patch.object(module.subprocess,"run",side_effect=fake_run),patch.object(module,"retrieve_digest",return_value="0"*64):
            with self.assertRaises(ValueError):
                module.replicate(self.root,now)
            self.assertFalse((self.backup/"offsite-receipt.json").exists())

    @unittest.skipUnless(shutil.which("restic") and os.environ.get("TRADEOS_SYNTHETIC_RESTIC_TEST")=="1","optional isolated real Restic fixture")
    def test_real_restic_synthetic_round_trip_only(self):
        now=self.fresh_fixture()
        with tempfile.TemporaryDirectory() as repo:
            password=Path(repo)/"password"
            password.write_text("synthetic fixture only")
            env={"PATH":"/usr/bin:/bin","HOME":repo,"RESTIC_REPOSITORY":str(Path(repo)/"repo"),"RESTIC_PASSWORD_FILE":str(password)}
            subprocess.run([module.RESTIC,"init","--quiet"],env=env,check=True,stdout=subprocess.DEVNULL)
            # Substitute only the authorization configuration in this test;
            # the real production configuration rejects all local targets.
            with patch.object(module,"configuration",return_value=(env,[],"a"*64)):
                self.assertTrue(module.replicate(self.root,now)["offsiteVerified"])

    def test_bounded_stream_rejects_short_long_failure_and_timeout(self):
        import sys
        env={"PATH":"/usr/bin:/bin"}
        for code,size in [("print('a')",1),("print('a')",3),("raise SystemExit(1)",0),("import time; time.sleep(2)",0)]:
            with self.subTest(code=code),self.assertRaises(ValueError):
                module.retrieve_digest([sys.executable,"-c",code],env,size,timeout=0.4)
        self.assertEqual(module.retrieve_digest([sys.executable,"-c","print('a')"],env,2),hashlib.sha256(b"a\n").hexdigest())
