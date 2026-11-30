"""Test-only two-VM rehearsal: real Caddy HTTPS ingress and pinned private HTTPS transport."""

import argparse
import hashlib
import hmac
import http.client
import io
import json
import os
import socket
import sqlite3
import ssl
import struct
import sys
import tempfile
import threading
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from urllib.parse import quote, unquote

from rehearse import (APP, DB, LAB, OMIT, WAIT, Gate, Proxy, background_idle, connect_readonly,
                      emit, inventory, serve, sha256, signature)


SOURCE = 'fhmpv57vu2u73bjvkcsj'
TARGET_IP = '10.253.253.4'
TARGET_PORT = 8443
SOURCE_DATA = Path('/var/lib/fintechnica-studio')
HOST = 'xn--d1aizef8e.xn--80ajibkpb2bpo.xn--p1ai'
ORIGIN = 'https://' + HOST
CONTROL = '/_studio_transfer/'
FIXTURE = 'HTTPS cutover rehearsal.md'
CHUNK = 1024 * 1024


def backend(root, password):
    sys.path.insert(0, str(APP))
    from server import Handler, Studio, make_server

    Handler.log_message = lambda *_: None
    studio = Studio(root / 'course', root / 'data')
    studio.sync()
    return make_server(studio, 0, password, ORIGIN, allow_source_upload=True)


def close(server):
    server.shutdown()
    server.server_close()
    if hasattr(server, 'studio'):
        server.studio.db.close()


class CrossProxy(Proxy):
    max_request_bytes = 64 * CHUNK

    def open_upstream(self, port):
        if port == TARGET_PORT:
            return http.client.HTTPSConnection(TARGET_IP, port, timeout=WAIT, context=self.server.trust)
        return super().open_upstream(port)


class Receiver(Proxy):
    protocol_version = 'HTTP/1.1'
    max_request_bytes = 64 * CHUNK

    def reply(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorize(self):
        if hmac.compare_digest(self.headers.get('X-Transfer-Token', ''), self.server.token):
            return True
        self.close_connection = True
        self.reply(403, {'error': 'forbidden'})
        return False

    def path_parts(self):
        value = unquote(self.path.removeprefix(CONTROL + 'files/'), errors='strict')
        relative = PurePosixPath(value)
        if (len(relative.parts) < 2 or relative.parts[0] not in {'course', 'data'}
                or '..' in relative.parts or '\x00' in value or relative.as_posix() != value
                or (relative.parts[0] == 'data' and relative.parts[1] in OMIT - {DB})):
            raise ValueError('unsafe transfer path')
        return value, self.server.root.joinpath(*relative.parts)

    def do_PUT(self):
        if not self.path.startswith(CONTROL + 'files/') or not self.authorize():
            return
        self.connection.settimeout(60)
        try:
            key, target = self.path_parts()
            length = int(self.headers['Content-Length'])
            assert 0 <= length <= 512 * CHUNK and self.server.candidate is None
        except (AssertionError, KeyError, TypeError, ValueError):
            self.close_connection = True
            self.reply(400, {'error': 'invalid transfer request'})
            return
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as staging:
            temporary = Path(staging.name)
            try:
                while length:
                    block = self.rfile.read(min(length, CHUNK))
                    if not block:
                        raise EOFError('truncated transfer')
                    digest.update(block)
                    staging.write(block)
                    length -= len(block)
                actual = digest.hexdigest()
                if actual != self.headers.get('X-Content-SHA256'):
                    self.reply(422, {'error': 'checksum mismatch'})
                    return
                staging.flush()
                os.fsync(staging.fileno())
                os.replace(temporary, target)
                self.server.verified[key] = (actual, signature(target))
                self.reply(200, {'sha256': actual})
            finally:
                temporary.unlink(missing_ok=True)

    def do_DELETE(self):
        if not self.path.startswith(CONTROL + 'files/') or not self.authorize():
            return
        assert self.server.candidate is None
        key, target = self.path_parts()
        target.unlink(missing_ok=True)
        self.server.verified.pop(key, None)
        self.reply(200, {'removed': True})

    def do_POST(self):
        if not self.path.startswith(CONTROL):
            self.application()
            return
        if not self.authorize():
            return
        if self.path == CONTROL + 'stop':
            self.reply(200, {'stopping': True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if self.path != CONTROL + 'seal':
            self.reply(404, {'error': 'unknown operation'})
            return
        length = int(self.headers['Content-Length'])
        if not 0 < length <= CHUNK:
            self.close_connection = True
            self.reply(413, {'error': 'invalid manifest size'})
            return
        expected = json.loads(self.rfile.read(length))
        files = {path.as_posix(): sig for path, sig in inventory(self.server.root, ()).items()}
        verified = self.server.verified
        if (not expected.keys() == verified.keys() == files.keys()
                or any(verified[key] != (digest, files[key]) for key, digest in expected.items())):
            self.reply(422, {'error': 'manifest mismatch'})
            return
        with connect_readonly(self.server.root / 'data' / DB) as database:
            assert database.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert not database.execute('PRAGMA foreign_key_check').fetchall()
            takes = [row[0] for row in database.execute('SELECT id FROM takes')]
            assert all('data/takes/' + take + '.wav' in files for take in takes)
        self.server.candidate = backend(self.server.root, self.server.password)
        self.server.gate = Gate(('candidate', serve(self.server.candidate)))
        self.reply(200, {'files_verified': len(files), 'takes_verified': len(takes)})

    def do_GET(self):
        if self.path == CONTROL + 'ready' and self.authorize():
            self.reply(200, {'destination': socket.gethostname(), 'tls': self.connection.version()})
        elif not self.path.startswith(CONTROL):
            self.application()

    def application(self):
        if self.server.candidate is None:
            self.reply(503, {'error': 'candidate is offline'})
        else:
            self.relay()


class Remote:
    def __init__(self, trust, token):
        self.connection = http.client.HTTPSConnection(TARGET_IP, TARGET_PORT, timeout=60, context=trust)
        self.headers = {'X-Transfer-Token': token}
        self.verified = {}

    def call(self, method, path, body=None, **options):
        headers = self.headers | options.pop('headers', {})
        self.connection.request(method, CONTROL + path, body, headers)
        response = self.connection.getresponse()
        result = json.loads(response.read())
        if response.status != options.get('status', 200):
            raise RuntimeError(f'Transfer {method} returned HTTP {response.status}')
        return result

    def file(self, path, key, corrupt=False):
        before = signature(path)
        digest = sha256(path)
        headers = {'Content-Length': str(before[1]), 'X-Content-SHA256': '0' * 64 if corrupt else digest}
        with path.open('rb') as stream:
            result = self.call('PUT', 'files/' + quote(key), stream, headers=headers, status=422 if corrupt else 200)
        if corrupt:
            assert result['error'] == 'checksum mismatch'
        else:
            assert signature(path) == before and result['sha256'] == digest
            self.verified[key] = before, digest
        return before[1]

    def sync(self):
        warm = not self.verified
        files = {str(Path(area) / name): sig for area in ('course', 'data')
                 for name, sig in inventory(SOURCE_DATA / area, OMIT if area == 'data' else ()).items()}
        for key in sorted(self.verified.keys() - files.keys() - {'data/' + DB}):
            self.call('DELETE', 'files/' + quote(key))
            del self.verified[key]
        changed = 0
        for key, sig in sorted(files.items()):
            if key not in self.verified or self.verified[key][0] != sig:
                changed += self.file(SOURCE_DATA / key, key)
                if warm and len(self.verified) % 250 == 0:
                    emit('https_copy_progress', files=len(self.verified), total_files=len(files), bytes=changed)
        return changed

    def seal(self):
        manifest = json.dumps({key: value[1] for key, value in self.verified.items()})
        return self.call('POST', 'seal', manifest, headers={'Content-Type': 'application/json'})


class CaddyHTTPS(http.client.HTTPSConnection):
    def connect(self):
        sock = socket.create_connection(('127.0.0.1', 443), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=HOST)
        self.tls_version = self.sock.version()


def api(path, *, cookie=None, payload=None, audio=None, text_hash=None, status=200, connection=None):
    client = connection or CaddyHTTPS(HOST, timeout=WAIT + 5)
    headers = {'Host': HOST, 'Origin': ORIGIN, 'X-Studio-Request': '1'}
    if cookie:
        headers['Cookie'] = cookie
    body = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(payload).encode()
    if audio is not None:
        headers.update({'Content-Type': 'audio/wav', 'X-Text-Hash': text_hash})
        body = audio
    start = time.monotonic()
    try:
        client.request('POST' if body is not None else 'GET', path, body, headers)
        reply = client.getresponse()
        data = reply.read()
        if reply.status != status:
            raise RuntimeError(f'Application request returned HTTP {reply.status}, expected {status}')
        value = json.loads(data) if reply.getheader('Content-Type', '').startswith('application/json') else data
        return value, dict(reply.getheaders()), time.monotonic() - start
    finally:
        client.close()


def audio_sample(seconds):
    output = io.BytesIO()
    with wave.open(output, 'wb') as stream:
        stream.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
        stream.writeframes(struct.pack('<hhhh', 5000, 0, -5000, 0) * 4000 * seconds)
    return output.getvalue()


def source_run(password, trust, token):
    remote = Remote(trust, token)
    assert remote.call('GET', 'ready') == {'destination': LAB, 'tls': 'TLSv1.3'}
    fixture = SOURCE_DATA / 'course' / FIXTURE
    if not fixture.exists():
        fixture.write_text('# HTTPS rehearsal\n\nSynthetic audio for migration verification.\n', encoding='utf-8')
    source = backend(SOURCE_DATA, password)
    gate = Gate(('source', serve(source)))
    ingress = ThreadingHTTPServer(('127.0.0.1', 4317), CrossProxy)
    ingress.gate, ingress.trust = gate, trust
    serve(ingress)
    observed, stop = [], threading.Event()
    try:
        ingress_client = CaddyHTTPS(HOST, timeout=WAIT + 5)
        _, headers, _ = api('/api/login', payload={'password': password}, connection=ingress_client)
        assert ingress_client.tls_version in {'TLSv1.2', 'TLSv1.3'}
        cookie = headers['Set-Cookie'].split(';', 1)[0]
        emit('https_ingress', tls=ingress_client.tls_version, authenticated=True)
        state, _, _ = api('/api/state', cookie=cookie)
        lecture, = [value for value in state['lectures'] if value['path'] == FIXTURE]
        path = '/api/lectures/' + lecture['id']

        def write(text):
            return api(path + '/paragraphs', cookie=cookie, payload={'text': text}, status=201)

        def observe():
            while not stop.is_set():
                try:
                    value, reply, elapsed = api('/api/session', cookie=cookie)
                    assert value['authenticated']
                    observed.append((reply['X-Rehearsal-Origin'], elapsed))
                except Exception as error:
                    observed.append(('error', str(error)))
                stop.wait(.10)

        def run_cutover(corrupt):
            started = time.monotonic()
            try:
                gate.freeze()
                background_idle(source)
                delta = remote.sync()
                with tempfile.TemporaryDirectory(prefix='studio-https-db-') as temporary:
                    snapshot = Path(temporary) / DB
                    with connect_readonly(SOURCE_DATA / 'data' / DB) as before:
                        with sqlite3.connect(snapshot) as after:
                            before.backup(after, pages=64)
                    database_bytes = remote.file(snapshot, 'data/' + DB, corrupt)
                if corrupt:
                    return {'checksum_rejected': True, 'seconds': round(time.monotonic() - started, 3)}
                counts = remote.seal()
                assert api('/api/session', cookie=cookie, connection=http.client.HTTPSConnection(
                    TARGET_IP, TARGET_PORT, timeout=WAIT, context=trust))[0]['authenticated']
                assert time.monotonic() - started < WAIT - 2
                gate.resume(('target', TARGET_PORT))
                return {'bytes_delta': delta, 'database_bytes': database_bytes,
                        'seconds': round(time.monotonic() - started, 3), **counts}
            finally:
                if gate.origin[0] == 'source':
                    gate.resume()

        with ThreadPoolExecutor(max_workers=6) as pool:
            monitor = pool.submit(observe)
            try:
                started = time.monotonic()
                count = remote.sync()
                emit('https_warm_copy', bytes=count, files=len(remote.verified), seconds=round(time.monotonic()-started, 2))
                results = []
                original_take = source.studio.add_take
                for corrupt in (True, False):
                    entered, release = threading.Event(), threading.Event()

                    def held(*args, **kwargs):
                        entered.set()
                        assert release.wait(8)
                        return original_take(*args, **kwargs)

                    source.studio.add_take = held
                    block, _, _ = write('Audio submitted before HTTPS cutover')
                    row = next(b for b in api(path, cookie=cookie)[0]['paragraphs'] if b['id'] == block['id'])
                    wave_bytes = audio_sample(1 if corrupt else 96)
                    upload = pool.submit(api, '/api/paragraphs/' + row['id'] + '/takes', cookie=cookie,
                                         audio=wave_bytes, text_hash=row['hash'], status=201)
                    assert entered.wait(8)
                    moved = pool.submit(run_cutover, corrupt)
                    gate.wait_for(lambda: gate.paused)
                    pending = [pool.submit(write, f'Queued HTTPS write {corrupt} {i}') for i in range(2)]
                    try:
                        gate.wait_for(lambda: gate.queued >= 3)
                    finally:
                        release.set()
                    take, upload_headers, _ = upload.result(timeout=WAIT + 5)
                    assert take['selected'] and upload_headers['X-Rehearsal-Origin'] == 'source'
                    result = moved.result(timeout=WAIT + 5)
                    writes = [future.result(timeout=WAIT + 5) for future in pending]
                    label = 'source' if corrupt else 'target'
                    assert all(headers['X-Rehearsal-Origin'] == label for _, headers, _ in writes)
                    result |= {'queued_writes': len(writes), 'queued_origin': label,
                               'max_queued_seconds': round(max(i[2] for i in writes), 3),
                               'in_flight_upload_bytes': len(wave_bytes)}
                    results.append(([row[0]['id'] for row in writes], take['id']))
                    emit('https_rollback' if corrupt else 'https_cutover', **result)
            finally:
                stop.set()
                monitor.result(timeout=WAIT + 5)

        values, headers, _ = api(path, cookie=cookie)
        assert headers['X-Rehearsal-Origin'] == 'target'
        saved = {row['id'] for row in values['paragraphs']}
        for writes, take in results:
            assert set(writes) <= saved
            data, _, _ = api('/audio/' + take + '.wav', cookie=cookie)
            assert hashlib.sha256(data).hexdigest() == sha256(SOURCE_DATA / 'data' / 'takes' / (take + '.wav'))
        with connect_readonly(SOURCE_DATA / 'data' / DB) as database:
            assert all(database.execute('SELECT id FROM paragraphs WHERE id=?', (key,)).fetchone() is None
                       for key in results[1][0])
        assert not [row for row in observed if row[0] == 'error'], [row for row in observed if row[0] == 'error'][:3]
        assert {'source', 'target'} <= {row[0] for row in observed} | {headers['X-Rehearsal-Origin']}
        emit('https_verified', source=SOURCE, target=LAB, same_session=True, recordings_match_sha256=2,
             reader_requests=len(observed), reader_errors=0, queued_writes_preserved=4, single_writer=True)
    finally:
        close(ingress)
        close(source)
        remote.connection.close()


def target_run(password, token, location):
    with tempfile.TemporaryDirectory(prefix='studio-https-target-', dir='/var/tmp') as temporary:
        root = Path(temporary)
        server = ThreadingHTTPServer((TARGET_IP, TARGET_PORT), Receiver)
        server.root, server.token, server.password = root, token, password
        server.verified, server.candidate = {}, None
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_3
        tls.load_cert_chain(location / 'server.crt', location / 'server.key')
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        emit('https_receiver', target=LAB, port=TARGET_PORT)
        try:
            server.serve_forever(poll_interval=.1)
        finally:
            server.server_close()
            if server.candidate:
                close(server.candidate)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['source', 'target', 'stop'])
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    assert socket.gethostname() == (LAB if args.mode == 'target' else SOURCE)
    token = (args.directory / 'token').read_text().strip()
    assert len(token) == 64
    password = hashlib.sha256(('studio-test-session:' + token).encode()).hexdigest()
    os.environ.pop('ELEVENLABS_API_KEY', None)
    os.environ.pop('OBSIDIAN_VAULT_PATH', None)
    os.environ['YANDEX_SPEECHKIT_USE_METADATA'] = '0'
    if args.mode == 'target':
        target_run(password, token, args.directory)
    else:
        trust = ssl.create_default_context(cafile=args.directory / 'server.crt')
        trust.minimum_version = ssl.TLSVersion.TLSv1_3
        if args.mode == 'source':
            source_run(password, trust, token)
        else:
            assert Remote(trust, token).call('POST', 'stop', '')['stopping']


if __name__ == '__main__':
    main()
