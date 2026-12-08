#!/usr/bin/env python3
"""Disposable unprivileged loopback Nginx rehearsal, not a production installer."""
import http.client
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SOURCE=Path(__file__).resolve().parents[1]/"ops/lightworld-vps/nginx/tradeos-maintenance-fence.server.conf"
class Upstream(BaseHTTPRequestHandler):
    hits=[]
    def do_GET(self):
        self.hits.append((self.command,self.path))
        self.send_response(200);self.end_headers();self.wfile.write(b"synthetic")
    do_POST=do_GET
    def log_message(self,*args):pass

class IngressFenceTest(unittest.TestCase):
    def test_fail_closed_for_all_routes_and_both_hosts(self):
        nginx=shutil.which("nginx")
        if not nginx:
            self.fail("Nginx required for actual fence rehearsal")
        with tempfile.TemporaryDirectory(prefix="tradeos-ingress-qa-") as tmp:
            d=Path(tmp)
            permit=d/"open-permit"
            original=SOURCE.read_text()
            self.assertEqual(original.count("/var/lib/lightworld-deploy/tradeos-staging-ingress-open"),1)
            (d/"guard.conf").write_text(original.replace("/var/lib/lightworld-deploy/tradeos-staging-ingress-open",str(permit)))
            upstream=ThreadingHTTPServer(("127.0.0.1",0),Upstream)
            thread=threading.Thread(target=upstream.serve_forever,daemon=True);thread.start()
            Upstream.hits.clear()
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
            location=f"location / {{ proxy_pass http://127.0.0.1:{upstream.server_port}; }}"
            callback=f"location = /v1/payments/hubtel/notifications {{ proxy_pass http://127.0.0.1:{upstream.server_port}; }}"
            (d/"nginx.conf").write_text(f"""pid {d}/nginx.pid;
error_log {d}/error.log;
events {{ worker_connections 64; }}
http {{
 access_log off;
 server {{ listen 127.0.0.1:{port}; server_name merchant.test;
 include {d}/guard.conf;
 {callback} {location} }}
 server {{ listen 127.0.0.1:{port}; server_name admin.test;
 include {d}/guard.conf;
 {location} }}
}}
""")
            args=[nginx,"-p",str(d)+"/","-c",str(d/"nginx.conf")]
            subprocess.run(args+["-t"],check=True,capture_output=True)
            process=subprocess.Popen(args+["-g","daemon off;"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            def request(host,method,path):
                conn=http.client.HTTPConnection("127.0.0.1",port,timeout=2)
                try:
                    conn.request(method,path,body=b"{}" if method=="POST" else None,headers={"Host":host})
                    response=conn.getresponse();response.read()
                    if response.status==503:
                        self.assertIn("no-store",response.getheader("Cache-Control",""))
                        self.assertEqual(response.getheader("Retry-After"),"60")
                    elif response.status==200:
                        self.assertNotIn("no-store",response.getheader("Cache-Control",""))
                    return response.status
                finally:conn.close()
            routes=[("merchant.test","GET","/"),("merchant.test","POST","/v1/sync"),("merchant.test","POST","/v1/payments/hubtel/notifications"),("admin.test","POST","/api/admin/session/login"),("admin.test","GET","/health")]
            try:
                for _ in range(50):
                    try:
                        if request(*routes[0])==503:break
                    except OSError:time.sleep(.05)
                for r in routes:self.assertEqual(request(*r),503,r)
                self.assertEqual(Upstream.hits,[])
                permit.mkdir()
                for r in routes:self.assertEqual(request(*r),503,r)
                permit.rmdir();permit.write_text("synthetic permit")
                for r in routes:self.assertEqual(request(*r),200,r)
                self.assertEqual(len(Upstream.hits),len(routes))
                permit.unlink()
                for r in routes:self.assertEqual(request(*r),503,r)
                self.assertEqual(len(Upstream.hits),len(routes))
                # Restarted Nginx must still deny absent permit.
                process.terminate();process.wait(timeout=5)
                process=subprocess.Popen(args+["-g","daemon off;"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                for _ in range(50):
                    try:
                        if request(*routes[0])==503:break
                    except OSError:time.sleep(.05)
                for r in routes:self.assertEqual(request(*r),503,r)
                self.assertEqual(len(Upstream.hits),len(routes))
            finally:
                if process.poll() is None:process.terminate();process.wait(timeout=5)
                upstream.shutdown();upstream.server_close();thread.join(timeout=5)
if __name__=="__main__":unittest.main()
