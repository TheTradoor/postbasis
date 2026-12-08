"""Exercise the distributed source archive, website links and artifact failures."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from urllib.parse import unquote, urlparse
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
ARCHIVE = ROOT / f'public/downloads/postbasis-v{VERSION}-source.zip'


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def source_matches(path, name, expected, measured_release):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() == expected:
        return True
    # Application-only releases retain the original measured binary and record.
    # Allow only the two root package-version fields to change. Every dependency,
    # integrity value and other lockfile byte must reproduce the original hash.
    if name != 'package-lock.json':
        return False
    lock = json.loads(data)
    if lock.get('version') != VERSION or lock.get('packages', {}).get('', {}).get('version') != VERSION:
        return False
    lock['version'] = measured_release
    lock['packages']['']['version'] = measured_release
    original = (json.dumps(lock, indent=2, ensure_ascii=False) + '\n').encode()
    return hashlib.sha256(original).hexdigest() == expected


def run(command, cwd, expected_error=None):
    result = subprocess.run(command, cwd=cwd, text=True, capture_output=True, timeout=120)
    output = result.stdout + result.stderr
    if expected_error is None:
        require(result.returncode == 0, f'{command} failed:\n{output[-6000:]}')
    else:
        require(result.returncode != 0 and expected_error in output,
                f'{command} did not reject {expected_error}:\n{output[-6000:]}')


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.ids, self.references = set(), []
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get('id'):
            require(attrs['id'] not in self.ids, f'duplicate HTML id: {attrs["id"]}')
            self.ids.add(attrs['id'])
        for key in ('href', 'src'):
            if attrs.get(key):
                self.references.append(attrs[key])


def check_website(root):
    root = root.resolve()
    pages = {p: Page(p.read_text()) for p in root.rglob('*.html')}
    require(len(pages) >= 8, 'website pages are missing')
    references = 0

    def check(source, href):
        nonlocal references
        url = urlparse(href)
        if url.scheme or url.netloc:
            return
        path = unquote(url.path)
        target = (root / path.lstrip('/') if path.startswith('/')
                  else source.parent / path) if path else source
        target = target.resolve()
        require(target.is_relative_to(root), f'{source}: reference escapes site: {href}')
        if target.is_dir():
            target /= 'index.html'
        references += 1
        require(target.is_file(), f'{source.relative_to(root)}: missing {href}')
        if url.fragment and target.suffix == '.html':
            require(unquote(url.fragment) in pages[target].ids,
                    f'{source.relative_to(root)}: missing anchor {href}')

    for path, page in pages.items():
        for href in page.references:
            check(path, href)
    for path in root.rglob('*.css'):
        for match in re.finditer(r'url\(\s*[\"\']?([^\)\"\']+)[\"\']?\s*\)', path.read_text()):
            check(path, match.group(1).strip())
    return len(pages), references


def extract_source(path, destination):
    with ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), 'duplicate source archive entries')
        for entry in archive.infolist():
            name = PurePosixPath(entry.filename)
            require(not name.is_absolute() and name.parts[0] == 'postbasis'
                    and '..' not in name.parts, f'unsafe archive entry: {name}')
            require((entry.external_attr >> 16) & 0o170000 != 0o120000,
                    f'symlink in source archive: {name}')
            require(not any(p in name.parts for p in ['node_modules', '.lake', '.wrangler', '.vercel', 'target', 'dist', '.git'])
                    and not name.name.endswith('-keypair.json')
                    and not name.name.startswith('.env'), f'private/build material in source archive: {name}')
        archive.extractall(destination)
    return destination / 'postbasis'


pages, references = check_website(ROOT / 'dist')

def historical_error(expected):
    return {
        'Browser CI source changed': 'Historical browser CI evidence changed',
        'Browser CI device template changed': 'Historical browser CI evidence changed',
        'Isolated devnet device template changed': 'Historical isolated devnet evidence changed',
        'Mobile browser run has not passed': 'Historical mobile evidence changed',
        'Mobile browser source changed': 'Historical mobile evidence changed',
        'Mobile device template changed': 'Historical mobile evidence changed',
    }.get(expected, expected)

browser_bundles = {}
for name in ['browser-ci', 'lean-isolated-browser-devnet', 'mobile-browser-ci']:
    evidence_path = ROOT / f'public/evidence/{name}.json'
    if evidence_path.exists():
        evidence = json.loads(evidence_path.read_text())
        if evidence.get('release') in [VERSION, '0.16.0']:
            for bundle, expected in evidence['bundleHashes'].items():
                require(bundle in ['devices.js', 'role-worker.js'], 'unexpected browser bundle in evidence')
                require(hashlib.sha256((ROOT / 'dist' / bundle).read_bytes()).hexdigest() == expected,
                        f'{name}: shipped browser bundle differs from evidence: {bundle}')
                if bundle in browser_bundles:
                    require(browser_bundles[bundle] == expected, 'browser evidence records disagree')
                browser_bundles[bundle] = expected
evidence_rejections = 0
with tempfile.TemporaryDirectory(prefix='postbasis-release-') as temporary:
    extracted = extract_source(ARCHIVE, Path(temporary))
    for name in ['services/devnet-reader/worker.mjs', 'services/devnet-reader/lib/reader.mjs',
                 'services/devnet-reader/package.json', 'services/devnet-reader/package-lock.json',
                 'services/monitor-scheduler/worker.mjs', 'services/monitor-scheduler/auth.mjs']:
        require((extracted / name).read_bytes() == (ROOT / name).read_bytes(),
                f'hosted monitor source missing or changed in archive: {name}')
    # Reuse already installed, lockfile-pinned dependencies. No network access or
    # local compiler caches are needed to rebuild the distributed website.
    require((ROOT / 'node_modules').is_dir(), 'run npm ci before the release check')
    os.symlink(ROOT / 'node_modules', extracted / 'node_modules', target_is_directory=True)
    require(not (extracted / 'target').exists(), 'archive unexpectedly contains a Rust build')
    require(not list((extracted / 'public/downloads').glob('*.so'))
            and not list((extracted / 'public/downloads').glob('*.zip')),
            'archive unexpectedly embeds generated binaries or nested source packages')
    for generator in ['lean-transfer-fixtures.mjs', 'lean-lifecycle-fixtures.mjs', 'lean-initialize-fixtures.mjs']:
        run(['node', 'scripts/' + generator], extracted)
    for record_name in ['lean-transfer', 'lean-lifecycle', 'lean-initialize']:
        record = json.loads((extracted / ('public/evidence/' + record_name + '.json')).read_text())
        for name, expected in record['sourceHashes'].items():
            require(source_matches(extracted / name, name, expected, record['release']),
                    f'archive source differs from {record_name} evidence: {name}')
    lock_path = extracted / 'package-lock.json'
    original_lock = lock_path.read_bytes()
    changed_lock = json.loads(original_lock)
    changed_lock['packages']['']['dependencies']['@noble/post-quantum'] = '0.0.0'
    lock_path.write_text(json.dumps(changed_lock, indent=2) + '\n')
    require(not source_matches(lock_path, 'package-lock.json', record['sourceHashes']['package-lock.json'], record['release']),
            'changed dependency incorrectly accepted as release metadata')
    lock_path.write_bytes(original_lock)
    run(['npm', 'run', 'release:build'], extracted)
    rebuilt_pages, rebuilt_references = check_website(extracted / 'dist')
    require((pages, references) == (rebuilt_pages, rebuilt_references), 'rebuilt website reference coverage differs')
    for bundle, expected in browser_bundles.items():
        require(hashlib.sha256((extracted / 'dist' / bundle).read_bytes()).hexdigest() == expected,
                f'rebuilt browser bundle differs from tested production bundle: {bundle}')
    with ZipFile(extracted / f'public/downloads/postbasis-v{VERSION}-source.zip') as rebuilt:
        for name in ['postbasis_vault.so', 'postbasis_lean_probe.so',
                     'postbasis_lean_verifier.so', 'postbasis_lean_transfer.so', 'postbasis_lean_lifecycle.so', 'postbasis_lean_vault.so']:
            expected = (ROOT / 'public/downloads' / name).read_bytes()
            require((extracted / 'dist/downloads' / name).read_bytes() == expected,
                    f'rebuilt website binary differs: {name}')
            require(rebuilt.read('postbasis/artifacts/' + name) == expected,
                    f'rebuilt archive binary differs: {name}')

    # Public browser evidence must never survive a failed run or source drift.
    ci_path = extracted / 'public/evidence/browser-ci.json'
    if ci_path.exists():
        ci_original = ci_path.read_bytes()
        for mutate, expected in [
            (lambda item: item.update(status='failed'), 'Incomplete browser CI evidence'),
            (lambda item: item['sourceHashes'].update({'src/devices.mjs': '0' * 64}), 'Browser CI source changed'),
            (lambda item: item.update(deviceTemplateSha256='0' * 64), 'Browser CI device template changed'),
        ]:
            changed = json.loads(ci_original)
            mutate(changed)
            ci_path.write_text(json.dumps(changed))
            run(['node', 'scripts/roles-page.mjs'], extracted, expected if changed.get('release') == VERSION else historical_error(expected))
            evidence_rejections += 1
        ci_path.write_bytes(ci_original)

    isolated_path = extracted / 'public/evidence/lean-isolated-browser-devnet.json'
    if isolated_path.exists():
        isolated_original = isolated_path.read_bytes()
        for mutate, expected in [
            (lambda item: item.update(status='interrupted'), 'Isolated devnet run has not passed'),
            (lambda item: item['transactions'].__setitem__(1, item['transactions'][0]), 'Duplicate transaction receipts'),
            (lambda item: item.update(deviceTemplateSha256='0' * 64), 'Isolated devnet device template changed'),
        ]:
            changed = json.loads(isolated_original)
            mutate(changed)
            isolated_path.write_text(json.dumps(changed))
            run(['node', 'scripts/roles-page.mjs'], extracted, expected if changed.get('release') == VERSION else historical_error(expected))
            evidence_rejections += 1
        isolated_path.write_bytes(isolated_original)

    mobile_path = extracted / 'public/evidence/mobile-browser-ci.json'
    if mobile_path.exists():
        mobile_original = mobile_path.read_bytes()
        for mutate, expected in [
            (lambda item: item.update(status='failed'), 'Mobile browser run has not passed'),
            (lambda item: item['sourceHashes'].update({'src/device-resume.mjs': '0' * 64}), 'Mobile browser source changed'),
            (lambda item: item.update(deviceTemplateSha256='0' * 64), 'Mobile device template changed'),
        ]:
            changed = json.loads(mobile_original)
            mutate(changed)
            mobile_path.write_text(json.dumps(changed))
            run(['node', 'scripts/roles-page.mjs'], extracted, expected if changed.get('release') == VERSION else historical_error(expected))
            evidence_rejections += 1
        mobile_path.write_bytes(mobile_original)

    fuzz_path = extracted / 'public/evidence/differential-fuzz.json'
    fuzz_original = fuzz_path.read_bytes()
    for mutate, expected in [
        (lambda item: item.update(status='failed'), 'Fuzz campaign has not passed'),
        (lambda item: item['sourceHashes'].update({'protocol/tests/lean_fuzz.rs': '0' * 64}), 'Fuzz source or binary changed'),
        (lambda item: item['records'].update({'lifecycle-fuzz': '0' * 64}), 'Fuzz record changed'),
    ]:
        changed = json.loads(fuzz_original)
        mutate(changed)
        fuzz_path.write_text(json.dumps(changed))
        run(['node', 'scripts/verify-fuzz.mjs'], extracted, expected)
        evidence_rejections += 1
    fuzz_path.write_bytes(fuzz_original)

    binary = extracted / 'public/downloads/postbasis_lean_vault.so'
    original = binary.read_bytes()
    altered = bytearray(original)
    altered[-1] ^= 1
    binary.write_bytes(altered)
    # An intact fallback exists. The modified preferred candidate must still fail.
    run(['npm', 'run', 'build'], extracted, 'binary hash differs from evidence')
    run([sys.executable, 'scripts/package-source.py'], extracted, 'binary hash differs from evidence')
    binary.write_bytes(original[:-1])
    run(['node', 'scripts/release-artifacts.mjs'], extracted, 'binary size differs from evidence')
    binary.unlink()
    (extracted / 'artifacts/postbasis_lean_vault.so').unlink()
    run(['node', 'scripts/release-artifacts.mjs'], extracted, 'release binary is missing')
    binary.write_bytes(original)
    record_path = extracted / 'public/evidence/lean-initialize.json'
    record = json.loads(record_path.read_text())
    record['status'] = 'failed'
    record_path.write_text(json.dumps(record))
    run(['node', 'scripts/release-artifacts.mjs'], extracted, 'evidence has not passed')

print(f'PASS release archive rebuild; {pages} pages, {references} local references, '
      f'six identical binaries, {len(browser_bundles)} identical browser bundles, '
      f'five artifact rejection checks and {evidence_rejections} evidence rejection checks.')
