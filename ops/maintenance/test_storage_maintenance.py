"""Synthetic-only maintenance guard tests; never use live paths or delete runner files."""
import importlib.util
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("maintenance", Path(__file__).with_name("tradeos-storage-maintenance.py"))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)

class GuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.base = self.root / "runner"
        self.base.mkdir()
        self.proc = self.root / "proc"
        self.proc.mkdir()
        self.roots = [self.base / "bin.1.2.3", self.base / "externals.1.2.3"]
        for root in self.roots:
            root.mkdir()
            (root / "sample").write_text("synthetic")
            old = time.time() - 15 * 86400
            os.utime(root, (old, old))
        self.enterContext(patch.object(M, "BASE", self.base))
        self.enterContext(patch.object(M, "pathlib", SimpleNamespace(Path=lambda p: self.proc if str(p)=="/proc" else Path(p))))
        self.run = self.enterContext(patch.object(M, "run", return_value=""))
        self.delete = self.enterContext(patch.object(M.shutil, "rmtree"))
        # Restore the real cleanup function before TemporaryDirectory cleanup.

    def test_safe_synthetic_pair(self):
        self.assertTrue(M.safe_pair(self.roots))
        self.delete.assert_not_called()

    def test_mount_rejected(self):
        self.run.return_value = str(self.roots[0] / "mounted") + "\n"
        self.assertFalse(M.safe_pair(self.roots))

    def test_recent_directory_rejected(self):
        os.utime(self.roots[0], None)
        self.assertFalse(M.safe_pair(self.roots))

    def test_hardlink_rejected(self):
        os.link(self.roots[0] / "sample", self.root / "alias")
        self.assertFalse(M.safe_pair(self.roots))

    def test_external_symlink_rejected(self):
        (self.base / "still-referenced").symlink_to(self.roots[0] / "sample")
        self.assertFalse(M.safe_pair(self.roots))

    def test_symlink_escaping_candidate_rejected(self):
        (self.roots[0] / "escape").symlink_to(self.root)
        os.utime(self.roots[0], (time.time()-15*86400,)*2)
        self.assertFalse(M.safe_pair(self.roots))

    def test_process_reference_rejected(self):
        pid = self.proc / "123"
        pid.mkdir()
        (pid / "fd").mkdir()
        (pid / "cwd").symlink_to(self.roots[0])
        self.assertFalse(M.safe_pair(self.roots))

    def test_current_version_identity_requires_matching_pair(self):
        (self.base / "bin").symlink_to(self.roots[0])
        (self.base / "externals").symlink_to(self.roots[1])
        self.assertEqual(M.current(), (1, 2, 3))
        (self.base / "externals").unlink()
        (self.base / "externals").symlink_to(self.roots[0])
        with self.assertRaises(RuntimeError):
            M.current()

    def test_runner_busy_or_ambiguous_rejected(self):
        self.run.return_value = '{"runners":[{"name":"lightworld-vps-tradeos-staging","status":"online","busy":true}]}'
        self.assertFalse(M.idle())
        self.run.return_value = '{"runners":[]}'
        self.assertFalse(M.idle())
        self.run.return_value = '{"runners":[{"name":"lightworld-vps-tradeos-staging","status":"online","busy":false}]}'
        self.assertTrue(M.idle())

if __name__ == "__main__":
    unittest.main()
