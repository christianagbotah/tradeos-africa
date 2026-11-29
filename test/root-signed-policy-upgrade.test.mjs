import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const file=new URL('../ops/release/upgrade-root-signed-policy.sh',import.meta.url);
const s=readFileSync(file,'utf8'),sha='a'.repeat(40);
test('candidate policy upgrade parses and rejects malformed or unapproved requests before I/O',()=>{
 assert.equal(spawnSync('/bin/bash',['-n',file.pathname]).status,0);
 for(const args of [[],['activate','/tmp',sha,sha],['other','/tmp',sha,sha,'--check'],['intake','relative',sha,sha,'--check'],['activate','/tmp',sha,'b'.repeat(40),'--upgrade'],['intake','/tmp',sha,sha,'--delete']]){
  const r=spawnSync('/bin/bash',[file.pathname,...args],{encoding:'utf8',timeout:3000});assert.equal(r.status,64,r.stderr);
 }
});
test('both toolsets have fixed scope, versioned historical rollback and ordered locks',()=>{
 assert.ok(s.includes('CURRENT="$ROOT/tradeos-signed-$kind"'));
 assert.ok(s.includes('BACKUP="$ROOT/tradeos-signed-$kind-policy-rollback-$old"'));
 assert.ok(s.includes('ENTRY_BACKUP="/usr/local/sbin/.lightworld-tradeos-signed-$kind-policy-rollback-$old"'));
 assert.ok(s.includes('proposed-expansion-0070.mjs proposed-expansion-0081.mjs'));
 assert.ok(s.indexOf('flock -n "$global_fd"')<s.indexOf('flock -n "$app_fd"'));
 assert.ok(s.indexOf('flock -n "$app_fd"')<s.indexOf('mv -T -- "$CURRENT" "$BACKUP"'));
 assert.doesNotMatch(s,/rm -rf|rm -f|pm2 |systemctl |apply-migrations|activate_release_target/);
});
test('exact source and byte identity, recovery and retained old tools are mandatory',()=>{
 assert.match(s,/previous source not ancestor/);assert.match(s,/not exact current main/);
 assert.match(s,/installed tool differs from recorded source/);assert.match(s,/candidate bytes differ from exact source/);
 assert.match(s,/sha256sum -c --strict --status SHA256SUMS/);
 assert.match(s,/unresolved previous policy upgrade/);assert.match(s,/trap restore_old EXIT/);
 assert.ok(s.includes('verify_toolset "$BACKUP" "$ENTRY_BACKUP"'));
 assert.match(s,/no_activation=true/);
});
