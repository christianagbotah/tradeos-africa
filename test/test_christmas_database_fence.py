#!/usr/bin/env python3
"""Synthetic hosted PostgreSQL role fence rehearsal, never a VPS installer."""
import os
import re
import subprocess
import time
import secrets

assert os.environ.get("GITHUB_ACTIONS")=="true"
assert os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted"
assert os.environ.get("DATABASE_URL")=="postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci"
container=os.environ["QA_POSTGRES_CONTAINER"]
assert re.fullmatch(r"[a-f0-9]{64}",container)
# The CI service is a fresh disposable PostgreSQL instance, not the live
# dedicated cluster. Synthetic credentials are ephemeral, never logged.
runtime_pw=secrets.token_hex(24)
maintenance_pw=secrets.token_hex(24)
def env(password,role=None,app=None):
    e={"PATH":os.environ["PATH"],"PGPASSWORD":password,"PGCONNECT_TIMEOUT":"3"}
    if role:e["PGOPTIONS"]="-c role="+role
    if app:e["PGAPPNAME"]=app
    return e
def psql(user,password,database,statement,role=None,ok=True):
    p=subprocess.run(["psql","-X","-At","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","5432","-U",user,"-d",database,"-c",statement],env=env(password,role),capture_output=True,text=True,timeout=15)
    if ok:assert p.returncode==0,"Synthetic database command failed"
    else:assert p.returncode!=0,"Unexpected database access"
    return p.stdout.strip()
def admin(statement):return psql("tradeos","tradeos","tradeos_ci",statement)
def runtime(statement,ok=True):return psql("qa_tradeos_runtime",runtime_pw,"qa_tradeos_fence",statement,ok=ok)
def maintenance(statement,ok=True):return psql("qa_tradeos_maintenance",maintenance_pw,"qa_tradeos_fence",statement,role="qa_tradeos_runtime",ok=ok)

assert admin("SELECT count(*) FROM pg_roles WHERE rolname IN ('qa_tradeos_runtime','qa_tradeos_maintenance')")=="0"
assert admin("SELECT count(*) FROM pg_database WHERE datname IN ('qa_tradeos_fence','qa_tradeos_unrelated')")=="0"
admin("CREATE ROLE qa_tradeos_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+runtime_pw+"'")
admin("CREATE ROLE qa_tradeos_maintenance LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT PASSWORD '"+maintenance_pw+"'")
admin("GRANT qa_tradeos_runtime TO qa_tradeos_maintenance WITH INHERIT FALSE, SET TRUE")
admin("CREATE DATABASE qa_tradeos_fence OWNER qa_tradeos_runtime")
admin("CREATE DATABASE qa_tradeos_unrelated")
admin("REVOKE CONNECT ON DATABASE qa_tradeos_fence FROM PUBLIC")
admin("GRANT CONNECT ON DATABASE qa_tradeos_fence TO qa_tradeos_maintenance")
admin("REVOKE CONNECT ON DATABASE qa_tradeos_unrelated FROM PUBLIC")
runtime("CREATE TABLE canonical_sales(id integer PRIMARY KEY, amount integer NOT NULL)")
runtime("INSERT INTO canonical_sales VALUES (1,1000)")
# Old application session remains open even after NOLOGIN; demonstrate why
# explicit session drain is mandatory. No real transaction is interrupted.
old=subprocess.Popen(["psql","-X","-At","-h","127.0.0.1","-p","5432","-U","qa_tradeos_runtime","-d","qa_tradeos_fence","-c","SELECT pg_sleep(60)"],env=env(runtime_pw,app="qa_old_runtime"),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(40):
        if admin("SELECT count(*) FROM pg_stat_activity WHERE usename='qa_tradeos_runtime' AND application_name='qa_old_runtime'")=="1":break
        time.sleep(.1)
    else:raise AssertionError("Old session did not connect")
    admin("ALTER ROLE qa_tradeos_runtime NOLOGIN")
    runtime("SELECT 1",ok=False)
    assert admin("SELECT count(*) FROM pg_stat_activity WHERE usename='qa_tradeos_runtime'")=="1"
    assert admin("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='qa_tradeos_runtime' AND datname='qa_tradeos_fence' AND application_name='qa_old_runtime'")=="t"
    old.wait(timeout=10);assert old.returncode!=0
    assert admin("SELECT count(*) FROM pg_stat_activity WHERE usename='qa_tradeos_runtime'")=="0"
    # Maintenance login has explicit SET ROLE membership, no cluster admin.
    assert maintenance("SELECT session_user || ':' || current_user")=="qa_tradeos_maintenance:qa_tradeos_runtime"
    assert maintenance("SELECT count(*) FROM canonical_sales")=="1"
    maintenance("CREATE TABLE durable_internal_receipts(id integer PRIMARY KEY)")
    maintenance("INSERT INTO durable_internal_receipts VALUES(1)")
    maintenance("CREATE ROLE qa_forbidden_superuser SUPERUSER",ok=False)
    psql("qa_tradeos_maintenance",maintenance_pw,"qa_tradeos_unrelated","SELECT 1",ok=False)
    # A PostgreSQL restart must not clear the persistent NOLOGIN state.
    subprocess.run(["docker","restart",container],check=True,stdout=subprocess.DEVNULL,timeout=45)
    for _ in range(40):
        try:
            if admin("SELECT 1")=="1":break
        except (AssertionError,subprocess.TimeoutExpired):time.sleep(.25)
    else:raise AssertionError("Disposable database did not restart")
    assert admin("SELECT rolcanlogin FROM pg_roles WHERE rolname='qa_tradeos_runtime'")=="f"
    runtime("SELECT 1",ok=False)
    assert maintenance("SELECT count(*) FROM durable_internal_receipts")=="1"
    assert maintenance("SELECT count(*) FROM canonical_sales WHERE id=1 AND amount=1000")=="1"
    # Synthetic approved reopen only after maintenance closes. Disable the
    # maintenance login before enabling the runtime role.
    admin("ALTER ROLE qa_tradeos_maintenance NOLOGIN")
    admin("REVOKE qa_tradeos_runtime FROM qa_tradeos_maintenance")
    maintenance("SELECT 1",ok=False)
    assert admin("SELECT count(*) FROM pg_stat_activity WHERE usename='qa_tradeos_maintenance'")=="0"
    admin("ALTER ROLE qa_tradeos_runtime LOGIN")
    assert runtime("SELECT count(*) FROM durable_internal_receipts")=="1"
    assert runtime("SELECT count(*) FROM canonical_sales WHERE amount=1000")=="1"
    print("Synthetic PostgreSQL fence: new runtime logins denied, old session drained, scoped maintenance SET ROLE succeeds, superuser/unrelated access denied, hold survives restart, controlled reopen preserves sale and receipt.")
finally:
    if old.poll() is None:
        old.terminate();old.wait(timeout=5)
