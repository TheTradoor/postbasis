import json
import subprocess
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
subprocess.run(['node', str(root / 'scripts/release-artifacts.mjs')], cwd=root, check=True)
version = json.loads((root / 'package.json').read_text())['version']
output = root / f'public/downloads/postbasis-v{version}-source.zip'
output.parent.mkdir(parents=True, exist_ok=True)
roots = ['src', 'protocol', 'tests', 'scripts', 'docs', 'licenses', 'public', '.github', 'formal', 'examples', 'lean', 'services']
files = ['README.md', 'CHANGELOG.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE', 'Cargo.toml', 'Cargo.lock', 'package.json', 'package-lock.json', '.gitignore']
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for name in files:
        path = root / name
        if path.exists(): archive.write(path, 'postbasis/' + name)
    for name in roots:
        for path in sorted((root / name).rglob('*')):
            if not path.is_file(): continue
            relative = path.relative_to(root)
            # Generated downloads are rebuilt; the recorded walkthrough cannot
            # be regenerated from source and must travel with the website.
            if relative.parts[:2] == ('public', 'downloads') and relative.suffix != '.mp4': continue
            if any(part in relative.parts for part in ['target', '.lake', '.wrangler', '.vercel', '__pycache__', 'node_modules']) or path.name.endswith('-keypair.json') or path.name.startswith('.env'): continue
            archive.write(path, 'postbasis/' + str(relative))
    for name in ['postbasis_vault.so', 'postbasis_lean_probe.so', 'postbasis_lean_verifier.so', 'postbasis_lean_transfer.so', 'postbasis_lean_lifecycle.so', 'postbasis_lean_vault.so']:
        archive.write(root / 'public/downloads' / name, 'postbasis/artifacts/' + name)
print(f'Packaged {output.name}: {output.stat().st_size} bytes')
