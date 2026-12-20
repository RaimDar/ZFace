"""Install official exact Zillions 0.19.0 planner locally, not the wallet extension."""
import hashlib, io, os, tarfile, urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parent
URL='https://github.com/anoma/zillions/releases/download/zillions-keychain-v0.19.0/zcore-pkg.tar.gz'
DIGEST='7490df3f971b132d47a290c642f0ad1b94ef8cf9a70b2a9f15e000f44b753f5b'
FILES={'zcore.js':'31f17318fd5e3e143b8f33bdcb66b1ad734224f27e342e5b46d272c2914a794e','zcore_bg.wasm':'877c822707798cff3accb6e1935b00c7ef44fa2b486cf6e4dc270bbbf1bc715f'}
def installed():
    directory=ROOT/'static'/'zcore'
    return all((directory/f).is_file() and hashlib.sha256((directory/f).read_bytes()).hexdigest()==digest for f,digest in FILES.items())
def install():
    if installed():print('Official zcore verified.');return
    print('Downloading official Zillions zcore 0.19.0 (~8 MB)...')
    with urllib.request.urlopen(URL,timeout=60) as response:
        archive=response.read(10*1024*1024)
    if hashlib.sha256(archive).hexdigest()!=DIGEST:raise RuntimeError('Release SHA-256 mismatch. Nothing installed.')
    directory=ROOT/'static'/'zcore';directory.mkdir(exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive),mode='r:gz') as t:
        for f,digest in FILES.items():
            item=t.extractfile('pkg/'+f)
            if item is None:raise RuntimeError('Missing official file.')
            b=item.read()
            if hashlib.sha256(b).hexdigest()!=digest:raise RuntimeError('Official file SHA-256 mismatch.')
            temp=directory/(f+'.part');temp.write_bytes(b);os.replace(temp,directory/f)
    print('Official zcore installed and verified.')
if __name__=='__main__':install()
