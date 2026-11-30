#!/usr/bin/env python3
"""Root-only backup evidence verification; explicit --replicate is opt-in."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import subprocess
import tempfile
import fcntl
import ipaddress
import selectors
import time

CONFIG = Path("/etc/lightworld/tradeos-offsite")
LOCK = Path("/var/lock/lightworld-deploy/tradeos-staging-backup.lock")
RESTIC = "/usr/bin/restic"
FILES = {"globals.sql", "tradeos_staging.dump", "tradeos_account_ctrl_test.dump", "tradeos_settings_v2_test.dump"}
def checked(path, directory=False):
    s = path.lstat()
    if s.st_uid != 0 or s.st_mode & 0o077 or not (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode)):
        raise ValueError("Untrusted backup path")
    if not directory and s.st_nlink != 1:
        raise ValueError("Unexpected backup hardlink")
    return s

def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()

def small_json(path):
    if checked(path).st_size > 8192:
        raise ValueError("Unexpected evidence size")
    result = json.loads(path.read_text())
    if not isinstance(result, dict):
        raise ValueError("Invalid evidence object")
    return result

def configuration():
    # Deliberately support only operator-approved SFTP with pinned SSH host key.
    # No shell evaluation, dynamic commands, local repository or provider secrets
    # accepted from an environment variable or CLI argument.
    for parent in CONFIG.parents:
        st=parent.lstat()
        if not stat.S_ISDIR(st.st_mode) or st.st_uid!=0 or st.st_mode & 0o022:
            raise ValueError("Untrusted configuration parent")
    checked(CONFIG, True)
    repo_file = CONFIG / "repository"
    password_file = CONFIG / "password"
    approval_file = CONFIG / "approval.json"
    if not 0 < checked(repo_file).st_size <= 1024 or not 0 < checked(password_file).st_size <= 4096:
        raise ValueError("Invalid offsite configuration")
    repo = repo_file.read_text().strip()
    match = re.fullmatch(r"sftp:([A-Za-z0-9_][A-Za-z0-9_.-]*)@([A-Za-z0-9][A-Za-z0-9.-]*):(/[A-Za-z0-9_./-]+)", repo)
    if not match or any(part in (".", "..", "") for part in match[3].split("/")[1:]):
        raise ValueError("Expected approved independent SFTP repository")
    host = match[2].lower()
    if host == "localhost" or host.endswith(".localhost") or "." not in host:
        raise ValueError("Invalid remote host")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None and not address.is_global:
        raise ValueError("Nonpublic remote address")
    approval = small_json(approval_file)
    if (approval.get("scope") != "tradeos-africa/staging" or
        approval.get("repositorySha256") != sha256(repo_file) or
        approval.get("independentHostConfirmed") is not True or
        approval.get("recoveryKeyEscrowConfirmed") is not True):
        raise ValueError("Independent offsite authorization required")
    # Enforce strict host key checking with a dedicated known_hosts file, never
    # inherit the operator's SSH config, agent, or restic command overrides.
    known_hosts = CONFIG / "known_hosts"
    key = CONFIG / "ssh_key"
    if not 0 < checked(known_hosts).st_size <= 65536 or not 0 < checked(key).st_size <= 65536:
        raise ValueError("Missing dedicated SSH trust material")
    binding = hashlib.sha256((sha256(repo_file)+sha256(approval_file)+sha256(known_hosts)+sha256(key)+sha256(password_file)).encode()).hexdigest()
    env = {"PATH":"/usr/bin:/bin", "HOME":"/root", "LANG":"C",
           "RESTIC_REPOSITORY":repo, "RESTIC_PASSWORD_FILE":str(password_file)}
    ssh = "/usr/bin/ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="+str(known_hosts)+" -o GlobalKnownHostsFile=/dev/null -o IdentitiesOnly=yes -o ConnectTimeout=15 -i "+str(key)+" -s "+match[1]+"@"+host+" sftp"
    return env, ["-o","sftp.command="+ssh], binding

def evidence(root, now, include_batch=False):
    checked(root, True)
    candidates = sorted((p for p in root.iterdir() if re.fullmatch(r"\d{8}T\d{6}Z", p.name)), reverse=True)
    if not candidates:
        raise ValueError("No completed local backup")
    backup = candidates[0]
    checked(backup, True)
    stamp = dt.datetime.strptime(backup.name, "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
    age = (now - stamp).total_seconds()
    if age < 0:
        raise ValueError("Backup clock mismatch")
    report_file = backup / "restore-status.json"
    report = small_json(report_file)
    if report.get("databaseCount") != 3 or report.get("isolatedRestoresVerified") != 3 or report.get("sourceDatabasesModified") is not False or report.get("financialTablesVerified") != 5 or report.get("migrationRows") not in (60, 64, 81):
        raise ValueError("Restore report incomplete")
    sums = backup / "SHA256SUMS"
    if checked(sums).st_size > 8192:
        raise ValueError("Unexpected checksum size")
    seen = set()
    for line in sums.read_text().splitlines():
        m = re.fullmatch(r"([0-9a-f]{64})  ([a-zA-Z0-9_.-]+)", line)
        if not m or m[2] not in FILES or m[2] in seen:
            raise ValueError("Invalid backup inventory")
        seen.add(m[2])
        file = backup / m[2]
        size = checked(file).st_size
        if size <= 0 or size > 3 * 1024**3:
            raise ValueError("Invalid backup size")
        digest = hashlib.sha256()
        with file.open("rb") as f:
            for block in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != m[1]:
            raise ValueError("Backup digest mismatch")
    if seen != FILES:
        raise ValueError("Incomplete backup inventory")
    result = {"checksumsVerified": True, "isolatedRestoresVerified": 3, "migrationRows": report["migrationRows"], "ageSeconds": age, "offsiteVerified": False, "fresh": age <= 3600}
    # A local status flag is never evidence of independent retrieval.
    try:
        _, _, binding = configuration()
        receipt = small_json(backup / "offsite-receipt.json")
        when = dt.datetime.fromisoformat(receipt["verifiedAt"])
        elapsed = (now-when).total_seconds()
        result["offsiteVerified"] = (
            result["fresh"] and stamp <= when and 0 <= elapsed <= 3600 and
            receipt.get("scope") == "tradeos-africa/staging" and
            receipt.get("batch") == backup.name and
            receipt.get("configurationBinding") == binding and
            receipt.get("manifestSha256") == sha256(sums) and
            receipt.get("restoreReportSha256") == sha256(report_file) and
            re.fullmatch(r"[0-9a-f]{64}", receipt.get("snapshotId","")) is not None and
            receipt.get("retrievedFiles") == sorted(FILES | {"SHA256SUMS","restore-status.json"})
        )
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return (result, backup) if include_batch else result

def retrieve_digest(args, env, size, timeout=300):
    # Stream remote bytes into the digest, never persist retrieved archives
    # or allow an untrusted size to consume disk or unbounded memory.
    deadline=time.monotonic()+timeout
    digest=hashlib.sha256()
    total=0
    process=subprocess.Popen(args,env=env,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,start_new_session=True)
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout,selectors.EVENT_READ)
            while True:
                remaining=deadline-time.monotonic()
                if remaining<=0 or not selector.select(remaining):
                    raise ValueError("Remote retrieval timeout")
                block=os.read(process.stdout.fileno(),1024*1024)
                if not block: break
                total+=len(block)
                if total>size:
                    raise ValueError("Remote archive size mismatch")
                digest.update(block)
        if process.wait(timeout=max(0.1,deadline-time.monotonic()))!=0:
            raise ValueError("Remote retrieval failed")
        if total!=size:
            raise ValueError("Remote archive size mismatch")
        return digest.hexdigest()
    finally:
        if process.poll() is None:
            import signal
            try: os.killpg(process.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            process.wait(timeout=5)
        process.stdout.close()

# Leave a two-minute margin below the enclosing activation adapter's
# 960-second process timeout. Never start another transfer after expiration.
REPLICATION_BUDGET_SECONDS = 840

def remaining_budget(deadline, cap):
    remaining=deadline-time.monotonic()
    if remaining<=0:
        raise ValueError("Offsite replication deadline exceeded")
    return min(cap,remaining)

def replicate(root, now):
    deadline=time.monotonic()+REPLICATION_BUDGET_SECONDS
    env, opts, binding = configuration()
    before, batch = evidence(root, now, True)
    if not before["fresh"]:
        raise ValueError("Fresh verified local restore required")
    names = sorted(FILES | {"SHA256SUMS","restore-status.json"})
    expected = {name:sha256(batch/name) for name in names}
    # Backup only six explicit root-private files from this exact batch.
    # An exact snapshot ID, never 'latest', is required for each retrieval.
    proc = subprocess.run([RESTIC,*opts,"backup","--json","--quiet","--tag","tradeos-staging",*(str(batch/name) for name in names)],
                          env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=remaining_budget(deadline,600), check=True)
    if len(proc.stdout) > 1024*1024:
        raise ValueError("Oversized restic result")
    summaries = [line for line in map(json.loads,proc.stdout.splitlines()) if line.get("message_type")=="summary"]
    if len(summaries) != 1 or not re.fullmatch(r"[0-9a-f]{64}",summaries[0].get("snapshot_id","")):
        raise ValueError("Missing exact restic snapshot")
    snapshot = summaries[0]["snapshot_id"]
    for name in names:
        size=(batch/name).stat().st_size
        actual=retrieve_digest([RESTIC,*opts,"--no-cache","dump",snapshot,str(batch/name)],env,size,timeout=remaining_budget(deadline,300))
        if actual!=expected[name]:
            raise ValueError("Remote archive checksum mismatch")
    remaining_budget(deadline,840)
    finished=dt.datetime.now(dt.timezone.utc)
    after, latest=evidence(root,finished,True)
    if latest != batch or not after["fresh"] or configuration()[2] != binding or any(sha256(batch/n)!=expected[n] for n in names):
        raise ValueError("Backup or authorization changed during replication")
    remaining_budget(deadline,840)
    receipt={"scope":"tradeos-africa/staging","batch":batch.name,"configurationBinding":binding,
             "manifestSha256":expected["SHA256SUMS"],"restoreReportSha256":expected["restore-status.json"],
             "snapshotId":snapshot,"retrievedFiles":names,"verifiedAt":finished.isoformat()}
    # Atomic durable root-private receipt; never modify the local restore report.
    fd, tmp = tempfile.mkstemp(prefix=".offsite-receipt.",dir=batch)
    try:
        with os.fdopen(fd,"w") as handle:
            json.dump(receipt,handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp,batch/"offsite-receipt.json")
        directory=os.open(batch,os.O_DIRECTORY)
        try: os.fsync(directory)
        finally: os.close(directory)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
    return evidence(root,finished)


if __name__ == "__main__":
    try:
        if os.geteuid() != 0 or sys.argv[1:] not in ([],["--replicate"]):
            raise ValueError("Root-only fixed backup path")
        root=Path("/home/lightworld/backups/tradeos-staging-databases")
        now=dt.datetime.now(dt.timezone.utc)
        if sys.argv[1:]:
            # The same lock as the existing backup service prevents a new
            # backup from replacing the selected batch during retrieval.
            checked(LOCK)
            with LOCK.open("rb") as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                result=replicate(root,now)
        else:
            result=evidence(root,now)
        print(json.dumps(result))
        if sys.argv[1:] and not result["offsiteVerified"]:
            sys.exit(65)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        print('{"checksumsVerified":false,"fresh":false,"offsiteVerified":false}')
        sys.exit(65)
