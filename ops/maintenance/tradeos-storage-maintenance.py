#!/usr/bin/python3
"""Bounded TradeOS maintenance: only verified superseded runner distribution files.
Never delete runtime releases, worktrees, databases, archives or credentials here."""
import fcntl,json,os,pathlib,re,shutil,stat,subprocess,time
BASE=pathlib.Path("/opt/github-runners/christianagbotah/tradeos-africa/staging")
LOCK=pathlib.Path("/var/lock/lightworld-deploy")
ROOT=pathlib.Path("/home/lightworld/releases/tradeos-staging")
REPO="christianagbotah/tradeos-africa"
def run(args):
 return subprocess.check_output(args,text=True,timeout=30,stderr=subprocess.DEVNULL)
def log(**v):print(json.dumps(v,sort_keys=True),flush=True)
def bytes_free():return shutil.disk_usage("/").free
def locks():
 if LOCK.is_symlink() or LOCK.stat().st_uid!=0 or LOCK.stat().st_mode&0o022:raise RuntimeError("untrusted lock directory")
 out=[]
 for name in ("heavy-deploy.lock","tradeos-africa.staging.lock"):
  fd=os.open(LOCK/name,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
  if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_uid!=0:raise RuntimeError("untrusted lock")
  fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);out.append(fd)
 return out
def idle():
 v=json.loads(run(["gh","api","repos/"+REPO+"/actions/runners"]))
 found=[r for r in v["runners"] if r["name"]=="lightworld-vps-tradeos-staging"]
 return len(found)==1 and found[0]["status"]=="online" and found[0]["busy"] is False
def current():
 b=(BASE/"bin").resolve(strict=True); e=(BASE/"externals").resolve(strict=True)
 v=b.name.removeprefix("bin.")
 if b.parent!=BASE or e!=BASE/("externals."+v) or not re.fullmatch(r"\d+\.\d+\.\d+",v):raise RuntimeError("unknown runner identity")
 return tuple(map(int,v.split(".")))
def safe_pair(roots):
 def inside(v):return any(v==str(r) or v.startswith(str(r)+"/") for r in roots)
 if any(inside(m) for m in run(["findmnt","-rn","-o","TARGET"]).splitlines()):return False
 for r in roots:
  if r.is_symlink() or r.resolve(strict=True)!=r or not r.is_dir() or time.time()-r.stat().st_mtime<14*86400:return False
  dev=r.stat().st_dev
  for d,ds,fs in os.walk(r,followlinks=False):
   for n in ds+fs:
    p=pathlib.Path(d)/n;s=p.lstat()
    if s.st_dev!=dev:return False
    if stat.S_ISREG(s.st_mode):
     if s.st_nlink!=1:return False
    elif stat.S_ISLNK(s.st_mode):
     if not str(p.resolve()).startswith(str(r)+"/"):return False
    elif not stat.S_ISDIR(s.st_mode):return False
 for d,ds,fs in os.walk(BASE,followlinks=False):
  if inside(d):ds[:]=[];continue
  for n in ds+fs:
   p=pathlib.Path(d)/n
   if p.is_symlink() and inside(str(p.resolve())):return False
 for pid in pathlib.Path("/proc").iterdir():
  if not pid.name.isdigit():continue
  try:
   entries=[pid/x for x in ("cwd","exe","root")]+list((pid/"fd").iterdir())
   for p in entries:
    try:
     if inside(os.readlink(p)):return False
    except FileNotFoundError:pass
   if any(any(str(r)+"/" in l for r in roots) for l in (pid/"maps").read_text().splitlines()):return False
   if any(str(r).encode() in (pid/"cmdline").read_bytes() for r in roots):return False
  except (FileNotFoundError,ProcessLookupError):continue
  except PermissionError:return False
 return True
def older_pairs(active):
 out=[]
 for b in sorted(BASE.glob("bin.*")):
  m=re.fullmatch(r"bin\.(\d+\.\d+\.\d+)",b.name)
  if not m:continue
  v=m[1]
  if tuple(map(int,v.split(".")))>=active:continue
  roots=[b,BASE/("externals."+v)]
  if all(r.is_dir() for r in roots):out.append((v,roots))
 return out
def main():
 if os.getuid()!=0 or BASE.resolve(strict=True)!=BASE:raise RuntimeError("untrusted runner path")
 before=bytes_free()
 held=locks()
 log(event="start",available_bytes=before)
 active=current()
 candidates=older_pairs(active)
 # With no older pair, inventory is read-only; runner administration permission is unnecessary.
 if not candidates:log(event="no_candidates",reason="no older runner distribution pair")
 elif not idle():log(event="hold",reason="runner busy or unavailable");return
 # One pair maximum per run. Only older official versioned distributions.
 for v,roots in candidates:
  release=json.loads(run(["gh","api","repos/actions/runner/releases/tags/v"+v]))
  assets=[a for a in release.get("assets",[]) if a.get("name")=="actions-runner-linux-x64-"+v+".tar.gz" and re.fullmatch(r"sha256:[a-f0-9]{64}",a.get("digest") or "")]
  if len(assets)!=1 or release.get("tag_name")!="v"+v:continue
  if not safe_pair(roots) or not idle() or current()!=active:continue
  # Runner-owned version trees only; no following symlinks and no shell.
  for r in roots:shutil.rmtree(r);log(event="removed_runner_distribution",path=str(r),recoverable_digest=assets[0]["digest"])
  break
 # Audit, not deletion authority: every runtime and dirty/local source remains protected.
 log(event="release_inventory",entries=sorted(x.name for x in ROOT.iterdir()))
 log(event="worktree_inventory",data=run(["git","-C","/home/lightworld/src/tradeos-africa","worktree","list","--porcelain"]))
 log(event="finish",available_bytes=bytes_free(),net_available_change=bytes_free()-before)
if __name__=="__main__":
 try:main()
 except BlockingIOError:log(event="hold",reason="deployment lock busy")
 except Exception as e:log(event="hold",reason=type(e).__name__);raise SystemExit(1)
