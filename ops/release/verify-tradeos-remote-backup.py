#!/usr/bin/env python3
"""TradeOS-only remote recovery evidence. Review proposal; never authorizes cutover."""
import argparse
import datetime as dt
import hashlib
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT=Path("/home/lightworld/backups/tradeos-staging-databases")
CONFIG=Path("/etc/lightworld/tradeos-offsite.json")
PASSWORD=Path("/etc/lightworld/tradeos-offsite-password")
APPROVAL=Path("/etc/lightworld/tradeos-offsite-approved-repository.sha256")
ESCROW=Path("/etc/lightworld/tradeos-offsite-recovery-key-escrow-confirmed")
RESTIC="/usr/bin/restic"
ID=re.compile(r"[a-f0-9]{64}")
STAMP=re.compile(r"\d{8}T\d{6}Z")
FILES=("globals.sql","tradeos_staging.dump","tradeos_account_ctrl_test.dump","tradeos_settings_v2_test.dump","SHA256SUMS","restore-status.json")
spec=importlib.util.spec_from_file_location("local_backup",Path(__file__).with_name("check-root-backup-evidence.py"))
local=importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)

def validate_repository(value):
    # Initial supported backend is SSH/SFTP with an independently approved
    # host, verified host key and dedicated restricted remote backup account.
    if not isinstance(value,str) or len(value)>512:
        raise ValueError("Invalid repository")
    match=re.fullmatch(r"sftp:([a-zA-Z0-9_-]+)@([a-zA-Z0-9.-]+):(/[a-zA-Z0-9_./-]+)",value)
    if not match:
        raise ValueError("Expected approved SFTP repository")
    host=match[2].lower().rstrip(".")
    if host in ("localhost","vps.lightworldtech.com") or ".." in match[3].split("/") or host.endswith(".localhost"):
        raise ValueError("Unsafe repository destination")
    try:
        address=ipaddress.ip_address(host)
    except ValueError:
        if "." not in host:
            raise ValueError("Require independent host address")
    else:
        if address.is_loopback or address.is_unspecified or address.is_link_local:
            raise ValueError("Local destination not permitted")
    return value

def repository_environment():
    if local.checked(CONFIG).st_size>4096:
        raise ValueError("Invalid configuration size")
    config=json.loads(CONFIG.read_text())
    if not isinstance(config,dict) or set(config)!={"repository"}:
        raise ValueError("Invalid configuration")
    repo=validate_repository(config["repository"])
    if not 0<local.checked(PASSWORD).st_size<=4096:
        raise ValueError("Missing recovery key")
    if local.checked(APPROVAL).st_size!=65 or APPROVAL.read_text()!=hashlib.sha256(repo.encode()).hexdigest()+"\n":
        raise ValueError("Independent destination approval missing")
    if local.checked(ESCROW).st_size>256 or ESCROW.read_text()!="INDEPENDENT_RECOVERY_KEY_ESCROW_VERIFIED\n":
        raise ValueError("Independent recovery key escrow missing")
    return {"PATH":"/usr/bin:/bin","HOME":"/root","LANG":"C","RESTIC_REPOSITORY":repo,
            "RESTIC_PASSWORD_FILE":str(PASSWORD),"RESTIC_CACHE_DIR":"/var/cache/restic"}

def local_batch(now):
    report=local.evidence(ROOT,now)
    if not report["fresh"]:
        raise ValueError("Local backup expired")
    batches=sorted((p for p in ROOT.iterdir() if STAMP.fullmatch(p.name)),reverse=True)
    batch=batches[0]
    local.checked(batch,True)
    return batch

def fingerprint(file):
    size=local.checked(file).st_size
    digest=hashlib.sha256()
    with file.open("rb") as stream:
        for block in iter(lambda:stream.read(1024*1024),b""):
            digest.update(block)
    return (size,digest.hexdigest())

def verify_stream(stream,expected):
    size=0
    digest=hashlib.sha256()
    for block in iter(lambda:stream.read(1024*1024),b""):
        size+=len(block)
        if size>expected[0]:
            raise ValueError("Remote file exceeds expected size")
        digest.update(block)
    if (size,digest.hexdigest())!=expected:
        raise ValueError("Remote backup differs from tested local archive")

def verify_snapshot_scope(meta,batch):
    if not isinstance(meta,dict) or meta.get("paths")!=[str(batch)]:
        raise ValueError("Snapshot scope mismatch")

def read_remote(env,snapshot,batch):
    if not ID.fullmatch(snapshot):
        raise ValueError("Require exact full snapshot ID")
    common=["/usr/bin/timeout","300",RESTIC,"--no-lock","--no-cache"]
    meta=subprocess.run(common+["cat","snapshot",snapshot],env=env,stdin=subprocess.DEVNULL,
                        stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=True,timeout=305)
    if len(meta.stdout)>16384:
        raise ValueError("Unexpected snapshot metadata")
    verify_snapshot_scope(json.loads(meta.stdout),batch)
    expected={name:fingerprint(batch/name) for name in FILES}
    for name in FILES:
        with subprocess.Popen(common+["dump",snapshot,str(batch/name)],env=env,stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as process:
            try:
                verify_stream(process.stdout,expected[name])
                if process.wait(timeout=5)!=0:
                    raise ValueError("Remote read failed")
            except BaseException:
                process.kill()
                process.wait()
                raise
    if any(fingerprint(batch/name)!=expected[name] for name in FILES):
        raise ValueError("Local evidence changed during verification")
    return {"snapshotId":snapshot,"backupBatch":batch.name,"filesReadBack":len(FILES),
            "remoteContentVerified":True,"independentRecoveryDrillRequired":True,
            "offsiteVerified":False,"authorizedToDeploy":False}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["audit","verify"])
    parser.add_argument("--snapshot")
    args=parser.parse_args()
    if os.geteuid()!=0:
        raise ValueError("Root-only operator")
    now=dt.datetime.now(dt.timezone.utc)
    if args.action=="audit":
        if args.snapshot:
            raise ValueError("Audit accepts no snapshot")
        try:
            report=local.evidence(ROOT,now)
        except (OSError,ValueError,KeyError):
            report={"checksumsVerified":False,"fresh":False}
        try:
            repository_environment()
            configured=True
        except (OSError,ValueError,KeyError):
            configured=False
        print(json.dumps({"localBackup":report,"approvedRemoteConfiguration":configured,
                          "remoteContentVerified":False,"offsiteVerified":False,"authorizedToDeploy":False}))
        return
    if not args.snapshot:
        raise ValueError("Exact snapshot ID required")
    result=read_remote(repository_environment(),args.snapshot,local_batch(now))
    # A remote byte read-back is not independent disaster recovery. Never
    # modify local restore-status.json, the installed gate or a live database.
    print(json.dumps(result))

if __name__=="__main__":
    try:
        main()
    except (OSError,ValueError,KeyError,subprocess.SubprocessError):
        print('{"remoteContentVerified":false,"offsiteVerified":false,"authorizedToDeploy":false}',file=sys.stderr)
        sys.exit(65)
