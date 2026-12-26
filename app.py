"""Warm Door. One process, no database, no patient profiles."""
import asyncio
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ROOT = Path(__file__).parent
TTL, PARKED = 1800, 120
MAX_SESSIONS, MAX_PER_ADDRESS = 2000, 20


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.update({
        "Cache-Control": "no-store, no-transform" if request.url.path == "/" else "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff",
    })
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "Invalid request"}, status_code=422)


@app.get("/")
async def home():
    return FileResponse(ROOT / "index.html")


@app.get("/ui/{name}")
async def asset(name: Literal["app.js", "style.css", "lobby.svg", "icon.svg"]):
    return FileResponse(ROOT / name)


def token():
    return secrets.token_urlsafe(24)


@dataclass
class Pickup:
    host: str
    expires: float
    source: int
    invite: str = field(default_factory=token)
    claim: str | None = None
    guest: str | None = None
    inside_seen: float | None = None
    keys: dict = field(default_factory=dict)
    doors: dict = field(default_factory=lambda: {"inside": "", "driver": ""})
    ready: bool | None = None
    acknowledged: bool = False
    timer: asyncio.TimerHandle | None = None
    until: float = 0
    expired: bool = False
    version: int = 0

    def clear(self):
        self.acknowledged = False
        self.ready = None
        self.until = 0
        self.expired = False

    def close(self):
        if self.timer:
            self.timer.cancel()
        invites.pop(self.invite, None)
        for key in self.keys:
            sessions.pop(key, None)


sessions: dict[str, Pickup] = {}
invites: dict[str, Pickup] = {}


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["create", "join", "read", "door", "park", "ack", "move", "rest", "ready", "end"]
    key: str = ""
    claim: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    role: Literal["inside", "driver"] | None = None
    door: Literal["main", "east", "west", "A", "B", "C"] | None = None
    version: int | None = None


# Keep each state transition atomic on a single event loop.
@app.post("/pickup")
async def pickup(data: Input, request: Request):
    now = monotonic()
    action, key = data.action, data.key
    if action == "create":
        if not data.role:
            raise HTTPException(422)
        source = hash(request.client.host if request.client else "")
        if len(sessions) >= MAX_SESSIONS:
            raise HTTPException(503)
        if sum(r.source == source for r in invites.values()) >= MAX_PER_ADDRESS:
            raise HTTPException(429)
        room = Pickup(data.role, now + TTL, source)
        key = token()
        room.keys[key] = data.role
        sessions[key] = invites[room.invite] = room
        room.timer = asyncio.get_running_loop().call_later(TTL, room.close)
    else:
        room = (invites if action == "join" else sessions).get(key)
        if not room or now >= room.expires:
            raise HTTPException(410)
        if action == "join":
            if room.guest is None:
                room.claim = data.claim
                room.guest = token()
                room.keys[room.guest] = "driver" if room.host == "inside" else "inside"
                sessions[room.guest] = room
                room.version += 1
            elif not data.claim or data.claim != room.claim:
                raise HTTPException(410)
            key = room.guest

    role = room.keys[key]
    if room.until and now >= room.until:
        room.until = 0
        room.expired = True
        room.version += 1

    if action == "end":
        room.close()
        return {"ended": True}
    if action in ("park", "ack", "move") and role != "driver":
        raise HTTPException(403)
    if action in ("ready", "rest") and role != "inside":
        raise HTTPException(403)
    if action not in ("create", "join", "read"):
        # Revoking a signal always wins over a stale confirmation.
        if action not in ("rest", "move", "door") and data.version != room.version:
            raise HTTPException(409)
        if action == "door":
            if not data.door:
                raise HTTPException(422)
            if room.doors[role] != data.door:
                room.doors[role] = data.door
                room.clear()
        elif action == "move":
            room.clear()
        elif action == "rest":
            if not room.until:
                raise HTTPException(409)
            room.ready = False
            room.acknowledged = False
        else:
            if not room.doors["inside"] or room.doors["inside"] != room.doors["driver"]:
                raise HTTPException(409)
            if action == "park":
                if room.until:
                    raise HTTPException(409)
                room.until = now + PARKED
                room.expired = False
            elif not room.until:
                raise HTTPException(409)
            elif action == "ack":
                if room.ready is not False or room.acknowledged:
                    raise HTTPException(409)
                room.acknowledged = True
                room.until = now + PARKED
            else:
                room.acknowledged = False
                room.ready = True
        room.version += 1

    if role == "inside":
        room.inside_seen = now
    return dict(key=key, role=role, invite=None if room.guest else room.invite, doors=room.doors,
                expired=room.expired,
                inside_age=None if room.inside_seen is None else int(now - room.inside_seen),
                ready=room.ready, acknowledged=room.acknowledged, version=room.version,
                valid_ms=max(0, int((room.until - now) * 1000)),
                session_ms=int((room.expires - now) * 1000))
