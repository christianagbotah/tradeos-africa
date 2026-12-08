import hashlib
import importlib.util
import io
from pathlib import Path
import unittest

path=Path(__file__).parents[1]/"ops/release/verify-tradeos-remote-backup.py"
spec=importlib.util.spec_from_file_location("remote_backup",path)
tool=importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

class OffsiteVerificationTests(unittest.TestCase):
    def test_only_approved_sftp_shape(self):
        self.assertEqual(tool.validate_repository("sftp:backup@storage.example.org:/backup/tradeos"),
                         "sftp:backup@storage.example.org:/backup/tradeos")
        for repo in ["local:/tmp","sftp:backup@localhost:/x","sftp:backup@127.0.0.1:/x",
                     "sftp:backup@vps.lightworldtech.com:/x","sftp:backup@remote.example:/x/../y",
                     "sftp:backup@remote.example:/x;command","rclone:local:/backup"]:
            with self.subTest(repo=repo),self.assertRaises(ValueError):
                tool.validate_repository(repo)
    def test_content_checks_fail_closed(self):
        data=b"synthetic TradeOS archive"
        expected=(len(data),hashlib.sha256(data).hexdigest())
        tool.verify_stream(io.BytesIO(data),expected)
        for bad in (b"",data+b"x",b"x"+data[1:]):
            with self.assertRaises(ValueError):
                tool.verify_stream(io.BytesIO(bad),expected)
    def test_exact_snapshot_scope(self):
        batch=Path("/home/lightworld/backups/tradeos-staging-databases/20261208T003453Z")
        tool.verify_snapshot_scope({"paths":[str(batch)]},batch)
        for bad in ({"paths":[str(batch.parent)]},{"paths":[str(batch),"/etc"]},{},[]):
            with self.assertRaises(ValueError):
                tool.verify_snapshot_scope(bad,batch)

if __name__=="__main__":
    unittest.main()
