"""Local face embeddings, never writes camera frames to disk."""
from pathlib import Path
import base64
import binascii
import threading
import numpy as np

MODELS = Path(__file__).resolve().parent / 'models'
THRESHOLD = 0.50  # conservative demo value; must be calibrated before real use

class FaceError(ValueError):
    pass

class FaceEngine:
    def __init__(self):
        self.lock = threading.Lock()
        self.detector = self.recognizer = None

    def _load(self):
        if self.detector is not None:
            return
        import cv2
        detector = MODELS / 'face_detection_yunet_2023mar.onnx'
        recognizer = MODELS / 'face_recognition_sface_2021dec.onnx'
        if not detector.is_file() or not recognizer.is_file():
            raise FaceError('Модели не установлены. Запустите python setup_models.py.')
        self.detector = cv2.FaceDetectorYN.create(str(detector), '', (320, 320), .9, .3, 20)
        self.recognizer = cv2.FaceRecognizerSF.create(str(recognizer), '')

    def embedding(self, data):
        return self.sample(data)[0]

    def sample(self, data):
        """Return an embedding and a simple landmark-based horizontal pose score."""
        import cv2
        try:
            raw = base64.b64decode(data, validate=True)
            if len(raw) > 900_000:
                raise ValueError()
            image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        except (ValueError, binascii.Error, cv2.error):
            raise FaceError('Некорректный кадр камеры.') from None
        if image is None or max(image.shape[:2]) > 1600 or min(image.shape[:2]) < 160:
            raise FaceError('Некорректный размер кадра.')
        with self.lock:
            self._load()
            h, w = image.shape[:2]
            self.detector.setInputSize((w, h))
            _, faces = self.detector.detect(image)
            if faces is None or len(faces) != 1:
                raise FaceError('В кадре должно быть ровно одно лицо.')
            if min(faces[0][2:4]) < 85:
                raise FaceError('Подойдите ближе к камере.')
            aligned = self.recognizer.alignCrop(image, faces[0])
            feature = self.recognizer.feature(aligned).reshape(-1)
            # YuNet eye and nose landmarks. Projection along the eye line is
            # resilient to in-plane head tilt; this is a heuristic, not a 3D proof.
            yaw = nose_offset(faces[0])
        return normalize(feature), yaw


def normalize(v):
    v = np.asarray(v, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(v))
    if v.size != 128 or not np.isfinite(v).all() or norm < 1e-6:
        raise FaceError('Не удалось получить биометрический шаблон.')
    return v / norm


def similarity(a, b):
    return float(np.clip(np.dot(normalize(a), normalize(b)), -1, 1))


def enrollment_template(samples):
    if len(samples) != 3:
        raise FaceError('Необходимо три кадра.')
    if any(similarity(a,b) < THRESHOLD for i,a in enumerate(samples) for b in samples[i+1:]):
        raise FaceError('Кадры не соответствуют одному лицу. Повторите регистрацию.')
    return normalize(np.mean(samples, axis=0))

def nose_offset(face):
    eyes=np.asarray(face[4:8],dtype=np.float64).reshape(2,2)
    nose=np.asarray(face[8:10],dtype=np.float64)
    eyes=eyes[np.argsort(eyes[:,0])]
    axis=eyes[1]-eyes[0]
    span=float(np.dot(axis,axis))
    if span<100 or not np.isfinite(span):
        raise FaceError('Лицо слишком далеко или не видно обоих глаз.')
    return float(np.dot(nose-eyes.mean(axis=0),axis)/span)

def pose_matches(pose, baseline, yaw):
    if not np.isfinite(yaw):
        return False
    if pose=='center':
        return abs(yaw)<=0.24 if baseline is None else abs(yaw-baseline)<=0.13
    if baseline is None: return False
    delta=yaw-baseline
    return delta>=0.18 if pose=='left' else delta<=-0.18
