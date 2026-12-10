"""Build the optional native reader for the local platform using an existing Go toolchain."""
from pathlib import Path
import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from native_scan import relative_worker


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--go',default=shutil.which('go'),help='Path to go, if it is not on PATH')
    args=parser.parse_args()
    relative=relative_worker()
    if not args.go or not relative:
        parser.error('Install Go 1.21+ or pass --go on a supported desktop platform.')
    target=ROOT/relative
    target.parent.mkdir(parents=True,exist_ok=True)
    env={**os.environ,'CGO_ENABLED':'0','GOWORK':'off','GOTOOLCHAIN':'local','GOPROXY':'off','GOSUMDB':'off'}
    os_name,arch=target.parent.name.split('-')
    env.update(GOOS=os_name,GOARCH=arch)
    with tempfile.TemporaryDirectory(dir=target.parent,prefix='build-') as tmp:
        binary=Path(tmp)/target.name
        subprocess.run([args.go,'test','-mod=readonly','./...'],cwd=ROOT/'native/pkgscan',env=env,check=True)
        subprocess.run([args.go,'build','-mod=readonly','-trimpath','-buildvcs=false','-ldflags=-s -w -buildid=',
                        '-o',str(binary),'.'],cwd=ROOT/'native/pkgscan',env=env,check=True)
        print('SHA256',hashlib.sha256(binary.read_bytes()).hexdigest())
        os.replace(binary,target)
    subprocess.run([target,'--version'],check=True)
    print('Built',relative)


if __name__=='__main__':
    main()
