import asyncio

import pytest
from fastapi.testclient import TestClient

import app


@pytest.fixture
def call():
    with TestClient(app.app) as client:
        def post(action, who=None, status=200, **fields):
            if who:
                fields.update(key=who['key'], version=who['version'])
            response = client.post('/pickup', json=dict(action=action, **fields))
            assert response.status_code == status, response.status_code
            assert response.headers['cache-control'] == 'no-store'
            return response.json()
        yield post
    app.sessions.clear()
    app.invites.clear()


def parked(call):
    a = call('create', role='driver')
    b = call('join', key=a['invite'])
    b = call('door', b, door='A')
    a = call('door', a, door='A')
    return call('park', a), call('read', b)


def test_invite_and_roles(call):
    a = call('create', role='inside')
    b = call('join', key=a['invite'])
    assert b['role'] == 'driver' and b['key'] != a['key']
    call('join', key=a['invite'], status=410)
    call('park', a, status=403)
    call('move', a, status=403)
    call('rest', b, status=403)
    call('ready', b, status=403)
    call('read', key='wrong', status=410)
    call('door', b, door='unknown', status=422)
    call('create', role='inside', name='unexpected', status=422)


def test_retry_join(call):
    a = call('create', role='driver')
    claim = '1' * 32
    call('join', key=a['invite'], claim='bad', status=422)
    b = call('join', key=a['invite'], claim=claim)
    again = call('join', key=a['invite'], claim=claim)
    assert again['key'] == b['key'] and again['version'] == b['version']
    call('join', key=a['invite'], claim='2' * 32, status=410)
    call('join', key=a['invite'], status=410)
    call('read', key=a['invite'], status=410)
    call('end', a)
    call('join', key=a['invite'], claim=claim, status=410)


def test_stale_door_change_revokes_parking(call):
    a, b = parked(call)
    b['version'] -= 1
    changed = call('door', b, door='B')
    assert changed['doors'] == {'inside': 'B', 'driver': 'A'}
    assert not call('read', a)['valid_ms']


def test_mismatch_and_revision(call):
    a, b = parked(call)
    call('door', b, door='B')
    call('park', a, status=409)
    a = call('read', a)
    assert a['valid_ms'] == 0 and a['ready'] is None
    call('park', a, status=409)
    a = call('door', a, door='B')
    call('ready', call('read', b), status=409)


def test_rest_ready_and_move(call):
    a, b = parked(call)
    assert call('rest', b)['ready'] is False
    assert call('read', a)['ready'] is False
    call('ack', call('read', b), status=403)
    a = call('ack', call('read', a))
    assert call('read', b)['acknowledged']
    b = call('ready', call('read', b))
    assert not b['acknowledged']
    assert call('read', a)['ready'] is True
    assert call('move', a)['valid_ms'] == 0
    call('ready', b, status=409)
    assert call('read', b)['ready'] is None
    call('end', b)
    call('read', a, status=410)


def test_timeouts(call, monkeypatch):
    now = app.monotonic()
    monkeypatch.setattr(app, 'monotonic', lambda: now)
    a, b = parked(call)
    assert b['valid_ms'] == 120000
    b = call('ready', b)
    now += 120
    assert call('read', a)['ready'] is True
    assert call('read', b)['valid_ms'] == 0
    now += 1680
    call('read', a, status=410)


def test_late_rest_and_ack(call, monkeypatch):
    now = app.monotonic()
    monkeypatch.setattr(app, 'monotonic', lambda: now)
    a, b = parked(call)
    now += 110
    b = call('rest', b)
    now += 10
    a = call('read', a)
    assert a['expired'] and a['ready'] is False and a['inside_age'] == 10
    call('ack', a, status=409)
    a = call('park', a)
    assert not a['expired'] and a['ready'] is False
    now += 100
    a = call('ack', a)
    assert a['valid_ms'] == 120000
    call('ack', a, status=409)
    now += 20
    assert call('read', b)['valid_ms'] == 100000
    now += 100
    b = call('read', b)
    assert b['expired'] and b['acknowledged'] and b['ready'] is False
    assert not b['valid_ms']
    call('ready', b, status=409)
    call('park', call('read', a))
    assert call('ready', call('read', b))['ready']


def test_capacity(call, monkeypatch):
    monkeypatch.setattr(app, 'MAX_PER_ADDRESS', 1)
    a = call('create', role='inside')
    call('create', role='driver', status=429)
    monkeypatch.setattr(app, 'MAX_SESSIONS', 1)
    call('create', role='driver', status=503)
    b = call('join', key=a['invite'])
    call('end', b)
    assert call('create', role='driver')['invite']


def test_cleanup(monkeypatch):
    async def run():
        monkeypatch.setattr(app, 'TTL', 0)
        item = await app.pickup(app.Input(action='create', role='inside'), app.Request({'type':'http'}))
        await asyncio.sleep(.01)
        assert item['key'] not in app.sessions and item['invite'] not in app.invites
    asyncio.run(run())
