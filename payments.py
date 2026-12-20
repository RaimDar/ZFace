"""Local receive QR and Testnet payment request preparation. No signing or broadcasting."""
import base64
import hashlib
import io
import re
from decimal import Decimal

BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
MAX_ZEC = Decimal('21000000')

def valid_address(address, network):
    """Validate network and checksum, not spendability or full UA receiver structure."""
    if not isinstance(address, str) or not 20 <= len(address) <= 512 or not address.isascii():
        return False
    if network not in ('mainnet','testnet'):
        return False
    if address.startswith(('t1','t3','tm','t2')):
        try:
            n=0
            for c in address: n=n*58+BASE58.index(c)
            data=n.to_bytes((n.bit_length()+7)//8,'big')
            data=b'\x00'*(len(address)-len(address.lstrip('1')))+data
            prefixes={'mainnet':(b'\x1c\xb8',b'\x1c\xbd'),'testnet':(b'\x1d\x25',b'\x1c\xba')}
            return len(data)==26 and data[:2] in prefixes[network] and hashlib.sha256(hashlib.sha256(data[:-4]).digest()).digest()[:4]==data[-4:]
        except ValueError: return False
    if address.lower()!=address and address.upper()!=address: return False
    a=address.lower()
    at=a.rfind('1')
    if at<1 or len(a)-at-1<7:return False
    hrp=a[:at]
    expected={'mainnet':{'zs':1,'u':0x2bc830a3},'testnet':{'ztestsapling':1,'utest':0x2bc830a3}}[network].get(hrp)
    if expected is None:return False
    try: values=[BECH.index(c) for c in a[at+1:]]
    except ValueError: return False
    chk=1
    for v in [ord(c)>>5 for c in hrp]+[0]+[ord(c)&31 for c in hrp]+values:
        top=chk>>25;chk=((chk&0x1ffffff)<<5)^v
        for i,g in enumerate((0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3)):
            if (top>>i)&1:chk^=g
    if chk!=expected:return False
    # Sapling payload is exactly 43 bytes encoded into 69 groups; trailing padding must be zero.
    if hrp in ('zs','ztestsapling') and (len(values)!=75 or values[-7]&1):return False
    return True

def normalized_amount(amount, optional=False):
    if optional and not amount:return ''
    if not isinstance(amount,str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,8})?',amount):
        raise ValueError('Введите сумму ZEC с точностью до 8 знаков после точки.')
    n=Decimal(amount)
    if not 0<n<=MAX_ZEC:raise ValueError('Сумма должна быть больше нуля и не превышать 21 000 000 ZEC.')
    return format(n,'.8f')

def payment_request(address, amount, network, optional=False):
    if not valid_address(address,network):raise ValueError('Адрес не соответствует сети или имеет неверную контрольную сумму.')
    if not address.startswith(('t1','t3','tm','t2')):address=address.lower()
    amount=normalized_amount(amount,optional)
    return {'network':network,'recipient':address,'amount':amount,'uri':'zcash:'+address+('?'+'amount='+amount if amount else '')}

def qr_png(payload):
    import cv2
    import numpy as np
    import segno
    import zxingcpp
    # QR encoder handles long Unified Addresses. Four-module quiet zone and
    # medium error correction. Verify the exact payload with a separate decoder.
    stream=io.BytesIO()
    try:
        qr=segno.make(payload,error='m',micro=False,boost_error=False)
        qr.save(stream,kind='png',scale=12,border=4,dark='black',light='white')
        raw=stream.getvalue()
        img=cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_GRAYSCALE)
        decoded=zxingcpp.read_barcode(img)
        if decoded is None or decoded.text!=payload:
            raise ValueError('QR не прошёл проверку декодирования.')
    except (ValueError,cv2.error,RuntimeError) as exc:
        raise ValueError('Не удалось создать читаемый QR-код.') from exc
    return 'data:image/png;base64,'+base64.b64encode(raw).decode('ascii')
