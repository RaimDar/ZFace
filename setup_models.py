"""Download the official OpenCV Zoo ONNX models to the local application."""
from pathlib import Path
from urllib.request import urlopen
import shutil
import hashlib

ROOT=Path(__file__).resolve().parent/'models'
FILES=[('face_detection_yunet','face_detection_yunet_2023mar.onnx','8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'),('face_recognition_sface','face_recognition_sface_2021dec.onnx','0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79')]
ROOT.mkdir(exist_ok=True)
for folder,name,expected in FILES:
    dest=ROOT/name
    if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest()==expected:
        print('OK:',name); continue
    url=f'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/{folder}/{name}'
    tmp=dest.with_suffix('.part')
    print('Downloading:',name,flush=True)
    try:
        with urlopen(url,timeout=90) as response,tmp.open('wb') as out:
            shutil.copyfileobj(response,out)
        if hashlib.sha256(tmp.read_bytes()).hexdigest()!=expected:
            raise RuntimeError('Model checksum mismatch; do not use this download')
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)
print('Models ready.')
