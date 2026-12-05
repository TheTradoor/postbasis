import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text())['version']
output = root / f'public/downloads/postbasis-v{version}-source.zip'
output.parent.mkdir(parents=True, exist_ok=True)
roots = ['src', 'protocol', 'tests', 'scripts', 'docs', 'licenses', 'public', '.github', 'formal', 'examples', 'lean']
files = ['README.md', 'CHANGELOG.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE', 'Cargo.toml', 'Cargo.lock', 'package.json', 'package-lock.json', '.gitignore']
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for name in files:
        path = root / name
        if path.exists(): archive.write(path, 'postbasis/' + name)
    for name in roots:
        for path in sorted((root / name).rglob('*')):
            if not path.is_file(): continue
            relative = path.relative_to(root)
            if relative.parts[:2] == ('public', 'downloads'): continue
            if any(part in relative.parts for part in ['target', '.lake', '__pycache__']) or path.name.endswith('-keypair.json'): continue
            archive.write(path, 'postbasis/' + str(relative))
    archive.write(root / 'target/deploy/postbasis_vault.so', 'postbasis/artifacts/postbasis_vault.so')
    for name in ['postbasis_lean_probe.so', 'postbasis_lean_verifier.so', 'postbasis_lean_transfer.so']:
        archive.write(root / 'public/downloads' / name, 'postbasis/artifacts/' + name)
print(f'Packaged {output.name}: {output.stat().st_size} bytes')
