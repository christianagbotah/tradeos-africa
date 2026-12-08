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
    def enter_patch(self, context):
        value = context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)
        return value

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
        self.enter_patch(patch.object(M, "BASE", self.base))
        self.enter_patch(patch.object(M, "pathlib", SimpleNamespace(Path=lambda p: self.proc if str(p)=="/proc" else Path(p))))
        self.run = self.enter_patch(patch.object(M, "run", return_value=""))
        self.delete = self.enter_patch(patch.object(M.shutil, "rmtree"))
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

    def test_no_older_pair_skips_runner_permission_and_never_deletes(self):
        with patch.object(M.os, "getuid", return_value=0), patch.object(M, "locks"), patch.object(M, "current", return_value=(1,2,3)), patch.object(M, "ROOT", self.root), patch.object(M, "idle", side_effect=AssertionError("unexpected runner API")), patch.object(M, "log") as log:
            M.main()
            self.assertTrue(any(c.kwargs.get("event")=="no_candidates" for c in log.call_args_list))
            self.assertTrue(any(c.kwargs.get("event")=="finish" for c in log.call_args_list))
        self.delete.assert_not_called()

    def test_older_pair_still_requires_runner_permission(self):
        with patch.object(M.os, "getuid", return_value=0), patch.object(M, "locks"), patch.object(M, "current", return_value=(1,2,4)), patch.object(M, "idle", side_effect=PermissionError("synthetic denied")) as idle:
            with self.assertRaises(PermissionError):
                M.main()
            idle.assert_called_once()
        self.delete.assert_not_called()

    def test_incomplete_pair_not_candidate(self):
        (self.base / "bin.1.2.2").mkdir()
        self.assertEqual(M.older_pairs((1,2,3)), [])
        self.assertEqual(M.older_pairs((1,2,4)), [("1.2.3",self.roots)])

if __name__ == "__main__":
    unittest.main()
