import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const workflow = readFileSync(new URL('../.github/workflows/android-update-channel.yml', import.meta.url), 'utf8');
const [build, publication] = workflow.split('\n  publish:\n');
const before = (a,b) => { assert.ok(publication.includes(a), a); assert.ok(publication.includes(b), b); assert.ok(publication.indexOf(a)<publication.indexOf(b), `${a} must precede ${b}`); };
test('artifact-only qualification is the default and publication needs explicit approval', () => {
  assert.match(build, /publish_preview:[\s\S]*?type: boolean\s+required: true\s+default: false/);
  assert.match(build, /if: github.ref == 'refs\/heads\/main'/);
  assert.match(publication, /if: github.ref == 'refs\/heads\/main' && inputs.publish_preview == true/);
  assert.match(build, /environment: android-preview-signing/);
  assert.match(publication, /environment: android-preview-signing/);
  assert.doesNotMatch(build, /gh release create|releases\/\$id/);
});
test('signing identity, package, version and checksums precede artifact upload', () => {
  const upload = build.indexOf('actions/upload-artifact@');
  assert.ok(upload>0);
  for (const value of ['Verify package version and pinned certificate','verify --print-certs','certificate SHA-256 digest','versionCode=','sha256sum TradeOS-Africa-Update.apk']) {
    assert.ok(build.indexOf(value)>=0 && build.indexOf(value)<upload,value);
  }
  assert.doesNotMatch(build, /keytool\s+-genkey/);
});
test('public release requires checksum, draft metadata, and fresh source checks', () => {
  before('sha256sum -c SHA256SUMS.txt','gh release create');
  before('gh release create','--method PATCH');
  before('.digest==$apk','.id|select');
  before('.digest==$sums','.id|select');
  before('.id|select','--method PATCH');
  assert.equal(publication.match(/git\/ref\/heads\/main/g)?.length,2);
  assert.ok(publication.lastIndexOf('git/ref/heads/main')<publication.indexOf('--method PATCH'));
  assert.ok(publication.lastIndexOf('git/ref/heads/main')>publication.indexOf('gh release create'));
  assert.match(publication, /--draft --prerelease/);
});
