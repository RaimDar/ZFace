"""Separate possession credential and encrypted biometric template."""
import hashlib, hmac, json, os, secrets, sqlite3
from datetime import datetime, timezone
from pathlib import Path
from cryptography.fernet import Fernet
import numpy as np

class Store:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        master = self.directory / 'master.key'
        try:
            fd = os.open(master, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'wb') as f:
                f.write(Fernet.generate_key())
        except FileExistsError:
            pass
        self.cipher = Fernet(master.read_bytes())
        self.db = self.directory / 'zface.sqlite3'
        with self.connect() as conn:
            conn.execute('CREATE TABLE IF NOT EXISTS owner (singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL, digest TEXT NOT NULL, template BLOB NOT NULL)')
            # New table only: existing owner rows and keys remain compatible.
            conn.execute('CREATE TABLE IF NOT EXISTS access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, action TEXT NOT NULL)')
            conn.execute('CREATE TABLE IF NOT EXISTS zillions_test_binding (singleton INTEGER PRIMARY KEY CHECK(singleton=1), fingerprint TEXT NOT NULL)')
            conn.execute('CREATE TABLE IF NOT EXISTS zillions_binding (singleton INTEGER PRIMARY KEY CHECK(singleton=1), fingerprint TEXT NOT NULL)')
            conn.execute('CREATE TABLE IF NOT EXISTS testnet_tracking (digest TEXT PRIMARY KEY, updated TEXT NOT NULL, payload BLOB NOT NULL)')
        if os.name != 'nt':
            self.db.chmod(0o600)

    def connect(self):
        return sqlite3.connect(self.db, timeout=5)

    def enrolled(self):
        with self.connect() as conn:
            return conn.execute('SELECT 1 FROM owner').fetchone() is not None

    def enroll(self, vector):
        ident = secrets.token_hex(16)
        # Random entropy, not the publicly observable face, supplies key strength.
        token = hmac.new(secrets.token_bytes(32), np.asarray(vector,dtype='<f4').tobytes(), hashlib.sha256).hexdigest()
        digest = hashlib.sha256(token.encode('ascii')).hexdigest()
        protected = self.cipher.encrypt(json.dumps({'id':ident,'vector':vector.tolist()}).encode())
        with self.connect() as conn:
            conn.execute('INSERT INTO owner VALUES (1, ?, ?, ?)', (ident, digest, protected))
        return {'format':'ZFace-key-v1','id':ident,'key':token}

    def template_for(self, key):
        if not isinstance(key,dict) or key.get('format') != 'ZFace-key-v1':
            return None
        ident, token = key.get('id'), key.get('key')
        if not isinstance(ident,str) or not isinstance(token,str) or len(ident)!=32 or len(token)!=64:
            return None
        try:
            bytes.fromhex(ident); bytes.fromhex(token)
            digest = hashlib.sha256(token.encode('ascii')).hexdigest()
        except (ValueError, UnicodeError):
            return None
        with self.connect() as conn:
            row = conn.execute('SELECT id,digest,template FROM owner').fetchone()
        if row is None or not (hmac.compare_digest(row[0], ident) and hmac.compare_digest(row[1], digest)):
            return None
        record = json.loads(self.cipher.decrypt(row[2]))
        if record['id'] != ident:
            return None
        return np.asarray(record['vector'], dtype=np.float32)

    def zillions_bound(self,network='mainnet'):
        table='zillions_test_binding' if network=='testnet' else 'zillions_binding'
        with self.connect() as conn:
            return conn.execute(f'SELECT 1 FROM {table} WHERE singleton=1').fetchone() is not None

    def zillions_check(self, fingerprint, bind=False,network='mainnet'):
        table='zillions_test_binding' if network=='testnet' else 'zillions_binding'
        # Serialize first binding so two simultaneous requests cannot replace it.
        with self.connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            row = conn.execute(f'SELECT fingerprint FROM {table} WHERE singleton=1').fetchone()
            if row is None:
                if not bind:
                    return 'unbound'
                conn.execute(f'INSERT INTO {table} VALUES(1, ?)', (fingerprint,))
                return 'match'
            return 'match' if hmac.compare_digest(row[0], fingerprint) else 'mismatch'

    def zillions_unbind(self,network='mainnet'):
        table='zillions_test_binding' if network=='testnet' else 'zillions_binding'
        with self.connect() as conn:
            conn.execute(f'DELETE FROM {table} WHERE singleton=1')

    def log(self, action):
        # Fixed event names only; no file keys, photos, addresses, amounts or request bodies.
        allowed={'registered','login_success','login_failed','login_limited','challenge_expired','logout','idle_lock','session_expired','payment_prepared','payment_failed','testnet_sign_authorized','testnet_submitted'}
        if action not in allowed:raise ValueError('Unknown audit event')
        with self.connect() as conn:
            conn.execute('INSERT INTO access_log(timestamp,action) VALUES (?,?)',(datetime.now(timezone.utc).isoformat(timespec='seconds'),action))
            conn.execute('DELETE FROM access_log WHERE id NOT IN (SELECT id FROM access_log ORDER BY id DESC LIMIT 200)')

    def audit(self):
        with self.connect() as conn:
            return [{'timestamp':row[0],'action':row[1]} for row in conn.execute('SELECT timestamp,action FROM access_log ORDER BY id DESC LIMIT 200')]


    def save_tracking(self, result):
        # Opt-in, encrypted local snapshots, no raw tx or wallet credentials.
        digest=hashlib.sha256(result['txid'].encode('ascii')).hexdigest()
        payload=self.cipher.encrypt(json.dumps(result,separators=(',',':')).encode())
        with self.connect() as conn:
            conn.execute('INSERT INTO testnet_tracking(digest,updated,payload) VALUES (?,?,?) ON CONFLICT(digest) DO UPDATE SET updated=excluded.updated,payload=excluded.payload',(digest,result['checked_at'],payload))
            conn.execute('DELETE FROM testnet_tracking WHERE digest NOT IN (SELECT digest FROM testnet_tracking ORDER BY updated DESC,rowid DESC LIMIT 50)')

    def tracked(self):
        with self.connect() as conn:
            rows=conn.execute('SELECT payload FROM testnet_tracking ORDER BY updated DESC,rowid DESC LIMIT 50').fetchall()
        return [json.loads(self.cipher.decrypt(row[0])) for row in rows]

    def clear_tracking(self):
        with self.connect() as conn:
            conn.execute('DELETE FROM testnet_tracking')
