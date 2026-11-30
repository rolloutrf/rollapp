"""Loopback-only migration rehearsal for the isolated Fintechnica lab VM."""

import hashlib
import http.client
import io
import json
import shutil
import socket
import sqlite3
import struct
import sys
import tempfile
import threading
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


LAB = 'fhmjqj6gcpboft52j7t0'
APP = Path('/opt/fintechnica-studio')
SEED = Path('/var/lib/fintechnica-studio')
ORIGIN = 'https://rehearsal.studio.invalid'
HOST = ORIGIN.removeprefix('https://')
DB = 'studio.sqlite3'
OMIT = {DB, f'{DB}-wal', f'{DB}-shm', f'{DB}-journal', 'elevenlabs-key'}
WAIT = 15


def emit(phase, **data):
    print(json.dumps({'phase': phase, **data}), flush=True)


def signature(path):
    info = path.stat()
    return info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inventory(root, omit):
    files = {}
    for path in root.rglob('*'):
        relative = path.relative_to(root)
        if relative.parts[0] in omit:
            continue
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise RuntimeError('Unexpected filesystem entry in transfer')
        if path.is_file():
            files[relative] = signature(path)
    return files


class Mirror:
    """Keep a verified warm copy and recheck only changed files at the fence."""

    def __init__(self, source, target, omit=()):
        self.source, self.target, self.omit = source, target, omit
        self.verified = {}

    def sync(self):
        current = inventory(self.source, self.omit)
        changed_bytes = 0
        for relative in self.verified.keys() - current.keys():
            (self.target / relative).unlink()
            del self.verified[relative]
        for relative, source_sig in current.items():
            source, target = self.source / relative, self.target / relative
            previous = self.verified.get(relative)
            if previous and target.exists() and previous[:2] == (source_sig, signature(target)):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            digest = sha256(source)
            if digest != sha256(target) or source_sig != signature(source):
                raise RuntimeError('File changed during copy or failed checksum')
            self.verified[relative] = source_sig, signature(target), digest
            changed_bytes += source_sig[1]
        if current != inventory(self.source, self.omit):
            raise RuntimeError('Source file inventory changed during verification')
        if current.keys() != inventory(self.target, self.omit).keys():
            raise RuntimeError('Target file inventory does not match')
        return changed_bytes


def connect_readonly(path):
    return sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=5)


def snapshot_db(source, target, timeout=8):
    deadline = time.monotonic() + timeout

    def progress(*_):
        if time.monotonic() > deadline:
            raise TimeoutError('SQLite backup exceeded deadline')

    with connect_readonly(source) as incoming, sqlite3.connect(target) as outgoing:
        incoming.backup(outgoing, pages=64, progress=progress, sleep=.05)
    with connect_readonly(target) as connection:
        assert connection.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        assert not connection.execute('PRAGMA foreign_key_check').fetchall()
        take_ids = [row[0] for row in connection.execute('SELECT id FROM takes')]
        assert all((target.parent / 'takes' / (key + '.wav')).is_file() for key in take_ids)
        return len(take_ids)


class Gate:
    def __init__(self, origin):
        self.origin = origin
        self.condition = threading.Condition()
        self.paused = False
        self.active = 0
        self.queued = 0

    def acquire(self):
        with self.condition:
            if self.paused:
                self.queued += 1
                self.condition.notify_all()
                try:
                    if not self.condition.wait_for(lambda: not self.paused, WAIT):
                        raise TimeoutError('Client wait budget exceeded')
                finally:
                    self.queued -= 1
            self.active += 1
            return self.origin

    def release(self):
        with self.condition:
            self.active -= 1
            self.condition.notify_all()

    def freeze(self):
        with self.condition:
            self.paused = True
            self.condition.notify_all()
            if not self.condition.wait_for(lambda: self.active == 0, WAIT):
                raise TimeoutError('Source requests did not drain')

    def resume(self, origin=None):
        with self.condition:
            if origin:
                self.origin = origin
            self.paused = False
            self.condition.notify_all()

    def wait_for(self, predicate):
        with self.condition:
            assert self.condition.wait_for(predicate, 5)


class Proxy(BaseHTTPRequestHandler):
    """Bounded loopback test proxy. Do not deploy as a production edge."""

    max_request_bytes = 2 * 1024 * 1024

    def open_upstream(self, port):
        return http.client.HTTPConnection('127.0.0.1', port, timeout=WAIT)

    def relay(self):
        gate = self.server.gate
        self.connection.settimeout(WAIT + 5)
        length = int(self.headers.get('Content-Length', 0))
        if self.headers.get('Transfer-Encoding') or length > self.max_request_bytes:
            self.send_error(413)
            return
        body = self.rfile.read(length) if length else None
        try:
            label, port = gate.acquire()
        except TimeoutError:
            self.send_error(504)
            return
        try:
            upstream = self.open_upstream(port)
            try:
                headers = {key: value for key, value in self.headers.items()
                           if key.lower() not in {'connection', 'transfer-encoding', 'keep-alive'}}
                upstream.request(self.command, self.path, body, headers)
                response = upstream.getresponse()
                data = response.read()
                self.send_response(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in {'connection', 'transfer-encoding', 'server', 'date',
                                           'content-length', 'x-rehearsal-origin'}:
                        self.send_header(key, value)
                self.send_header('Content-Length', str(len(data)))
                self.send_header('X-Rehearsal-Origin', label)
                self.end_headers()
                self.wfile.write(data)
            finally:
                upstream.close()
        finally:
            gate.release()

    do_GET = relay
    do_POST = relay

    def log_message(self, *_):
        pass


def request(port, path, *, cookie=None, payload=None, audio=None, text_hash=None, status=200):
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
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=WAIT + 2)
    try:
        connection.request('POST' if body is not None else 'GET', path, body, headers)
        response = connection.getresponse()
        content = response.read()
        if response.status != status:
            raise RuntimeError(f'Unexpected status {response.status}, expected {status}')
        value = json.loads(content) if response.getheader('Content-Type', '').startswith('application/json') else content
        return value, dict(response.getheaders()), time.monotonic() - start
    finally:
        connection.close()


def serve(server):
    threading.Thread(target=server.serve_forever, kwargs={'poll_interval': .05}, daemon=True).start()
    return server.server_address[1]


def background_idle(server):
    with server.speech_jobs.lock, server.voice_exports.lock, server.source_sync_lock:
        if (any(job['status'] == 'running' for job in server.speech_jobs.jobs.values())
                or server.voice_exports.active
                or any(job['status'] == 'pending' for job in server.source_sync_jobs.values())
                or server.obsidian_sync is not None):
            raise RuntimeError('Background writers have not drained or cannot be fenced')


def wave_data():
    buffer = io.BytesIO()
    with wave.open(buffer, 'wb') as wav:
        wav.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
        wav.writeframes(struct.pack('<hhhh', 4500, 0, -4500, 0) * 4000)
    return buffer.getvalue()


def run(root):
    from secrets import token_urlsafe

    sys.path.insert(0, str(APP))
    from server import Handler, Studio, make_server

    Handler.log_message = lambda *_: None
    password = token_urlsafe(32)
    left, right = root / 'source', root / 'target'
    starting = time.monotonic()
    for name in ('course', 'data'):
        (left / name).mkdir(parents=True)
        (right / name).mkdir(parents=True)
    seed_media = Mirror(SEED / 'data', left / 'data', OMIT).sync()
    Mirror(SEED / 'course', left / 'course').sync()
    seed_takes = snapshot_db(SEED / 'data' / DB, left / 'data' / DB)
    emit('seed', bytes=seed_media, take_references=seed_takes, seconds=round(time.monotonic() - starting, 2))

    def backend(directory):
        studio = Studio(directory / 'course', directory / 'data')
        return make_server(studio, 0, password, ORIGIN, allow_source_upload=True)

    source = backend(left)
    source_port = serve(source)
    edge = ThreadingHTTPServer(('127.0.0.1', 0), Proxy)
    gate = edge.gate = Gate(('source', source_port))
    port = serve(edge)
    target = None
    try:
        _, headers, _ = request(port, '/api/login', payload={'password': password})
        cookie = headers['Set-Cookie'].split(';', 1)[0]
        state, _, _ = request(port, '/api/state', cookie=cookie)
        lecture, = [x for x in state['lectures'] if x['path'] == 'Cascade QA 2026-11-30.md' and not x['missing']]
        path = '/api/lectures/' + lecture['id']
        block, _, _ = request(port, path + '/paragraphs', cookie=cookie,
                              payload={'text': 'Audio written at fence'}, status=201)
        row = next(x for x in request(port, path, cookie=cookie)[0]['paragraphs'] if x['id'] == block['id'])
        media = Mirror(left / 'data', right / 'data', OMIT)
        course = Mirror(left / 'course', right / 'course')
        starting = time.monotonic()
        preseed = media.sync()
        course.sync()
        emit('warm_copy', bytes=preseed, files=len(media.verified), seconds=round(time.monotonic() - starting, 2), source_serving=True)

        def add(source_text):
            return request(port, path + '/paragraphs', cookie=cookie, payload={'text': source_text}, status=201)

        # An active job must prevent the switch. A waiting write resumes on the source.
        with source.speech_jobs.lock:
            source.speech_jobs.jobs['rehearsal-fault'] = {'status': 'running'}
        with ThreadPoolExecutor(max_workers=1) as pool:
            gate.freeze()
            pending = pool.submit(add, 'Write during aborted cutover')
            try:
                gate.wait_for(lambda: gate.queued >= 1)
                try:
                    background_idle(source)
                except RuntimeError:
                    pass
                else:
                    raise AssertionError('Active speech job did not block migration')
            finally:
                gate.resume()
                with source.speech_jobs.lock:
                    del source.speech_jobs.jobs['rehearsal-fault']
            aborted, abort_headers, _ = pending.result(timeout=5)
            assert abort_headers['X-Rehearsal-Origin'] == 'source'
        emit('abort', active_background_job_blocked=True, queued_write_origin='source')

        # Hold a real audio POST in flight until a second client has queued its write.
        entered = threading.Event()
        release = threading.Event()
        add_take = source.studio.add_take

        def held_take(*args, **kwargs):
            entered.set()
            assert release.wait(5)
            return add_take(*args, **kwargs)

        source.studio.add_take = held_take
        observed = []
        stop_poll = threading.Event()

        def poll():
            while not stop_poll.is_set():
                try:
                    result, headers, elapsed = request(port, '/api/session', cookie=cookie)
                    assert result['authenticated']
                    observed.append((headers['X-Rehearsal-Origin'], elapsed))
                except Exception as exc:
                    observed.append(('error', type(exc).__name__))
                stop_poll.wait(.04)

        def cutover():
            nonlocal target
            beginning = time.monotonic()
            try:
                gate.freeze()
                background_idle(source)
                changed = media.sync() + course.sync()
                takes = snapshot_db(left / 'data' / DB, right / 'data' / DB)
                assert not (right / 'data' / 'elevenlabs-key').exists()
                target = backend(right)
                target_port = serve(target)
                assert request(target_port, '/api/session', cookie=cookie)[0]['authenticated']
                assert time.monotonic() - beginning < WAIT - 2
                gate.resume(('target', target_port))
                return changed, takes, time.monotonic() - beginning
            finally:
                if gate.origin[0] == 'source':
                    gate.resume()

        with ThreadPoolExecutor(max_workers=4) as pool:
            reader = pool.submit(poll)
            try:
                upload = pool.submit(request, port, '/api/paragraphs/' + row['id'] + '/takes', cookie=cookie,
                                     audio=wave_data(), text_hash=row['hash'], status=201)
                assert entered.wait(5)
                moved = pool.submit(cutover)
                gate.wait_for(lambda: gate.paused)
                pending = pool.submit(add, 'Write queued during successful cutover')
                try:
                    gate.wait_for(lambda: gate.queued >= 2)
                finally:
                    release.set()
                completed, origin, _ = upload.result(timeout=WAIT)
                assert completed['selected'] and origin['X-Rehearsal-Origin'] == 'source'
                changed, takes, pause = moved.result(timeout=WAIT)
                queued, origin, wait = pending.result(timeout=WAIT)
                assert origin['X-Rehearsal-Origin'] == 'target'
                time.sleep(.35)
            finally:
                release.set()
                stop_poll.set()
                reader.result(timeout=WAIT + 2)

        state, _, _ = request(port, path, cookie=cookie)
        assert {aborted['id'], block['id'], queued['id']} <= {item['id'] for item in state['paragraphs']}
        wavefile = f"takes/{completed['id']}.wav"
        wav, origin, _ = request(port, '/' + wavefile.replace('takes/', 'audio/'), cookie=cookie)
        assert origin['X-Rehearsal-Origin'] == 'target'
        assert hashlib.sha256(wav).hexdigest() == sha256(left / 'data' / wavefile)
        with connect_readonly(left / 'data' / DB) as old, connect_readonly(right / 'data' / DB) as new:
            assert old.execute('SELECT id FROM paragraphs WHERE id=?', (queued['id'],)).fetchone() is None
            assert new.execute('SELECT id FROM paragraphs WHERE id=?', (queued['id'],)).fetchone()
        failures = [item for item in observed if item[0] == 'error']
        assert not failures
        assert {'source', 'target'} <= {item[0] for item in observed}
        emit('cutover', delta_bytes=changed, gate_seconds=round(pause, 3), queued_write_seconds=round(wait, 3),
             verified_take_references=takes, reader_requests=len(observed), request_errors=len(failures),
             latest_audio_sha256_matches=True, existing_session_continued=True, source_contains_no_post_switch_write=True)
    finally:
        gate.resume()
        for server in (edge, source, target):
            if server:
                server.shutdown()
                server.server_close()
        for server in (source, target):
            if server:
                server.studio.db.close()


if __name__ == '__main__':
    if socket.gethostname() != LAB:
        raise SystemExit('This rehearsal only runs on the isolated Cascade Lake lab')
    with tempfile.TemporaryDirectory(prefix='studio-cutover-', dir='/var/tmp') as workspace:
        run(Path(workspace))
