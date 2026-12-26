# Warm Door

A two-person winter pickup prototype. The person inside can ask for more time after treatment. A parked driver can send back “Take your time. I’ll wait.” The reply is never automatic.

[Try Warm Door](https://warmdoor.ai-ve.uk/) in two separate browser profiles or on two devices. Use the sample entrances for the demo.

## Run locally

Use Python 3.11 or later. In this folder run

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r requirements.txt
./run.sh
```

Open http://127.0.0.1:8968/ in two separate browser profiles on the same computer. For two physical phones, both need access to the same HTTPS origin. Use one server worker. In-memory data does not survive a restart.

1. Choose “I’m picking someone up” while parked. Copy the invitation and open it in the other profile. Select “Join pickup”. A forwarded link can be claimed by the first person to use it. Share it privately.
2. Choose A and B respectively. Neither screen should show a parking confirmation. Change B to A.
3. The driver confirms parking. The person inside selects “I need more time”. The driver can acknowledge. The person inside decides when to tap “I’m ready”.
4. Clear arrival before moving. Clearing the arrival or changing entrances resets the conversation. The parking report expires two minutes after the driver confirms or replies while still parked. On expiry the messages remain visible, and the driver must reconfirm parking.
5. End the pickup from either screen. Switching language is independent on each device.

## Boundaries

Six example entrance labels are available. Confirm local signage and identify the vehicle directly. No tracking, sensor verification, background alerts, medical advice or emergency response. Use the app only while parked. Switch to a call if the connection is uncertain. Never use an on-screen status as clearance to walk into traffic.

The one-use invitation travels in the URL fragment. A random claim lets the joining browser retry if a response is lost. The browser keeps the current role key in session storage. Local storage holds language and a per-invite recovery record so opening the link again in the same profile restores the original role. Use separate, private browser profiles. Recovery records are removed on observed closure or on the next visit after expiry.

Pickups are held in memory for up to 30 minutes. The app does not ask for names, GPS coordinates or health records. Each pickup stores a process-local hash of the source IP to limit simultaneous pickups to 20 per address. Use a dedicated HTTPS origin and trust forwarded client addresses only from a configured proxy. Shared networks may hit the same limit. Do not log request bodies.

The visible page polls every two seconds, requests a screen wake lock where supported and hides confirmations after eight seconds without an update. The driver sees when the indoor device last contacted the server. This does not confirm that anyone read the message. Browser suspension can delay timers. If the driver disconnects without clearing arrival, their last report can remain visible until expiry. This is a prototype for a controlled demo.

## Tests

```sh
python3 -m pip install pytest httpx
python3 -m pytest -q
```

The API tests cover roles, invite reuse, mismatched entrances, stale actions, rest, acknowledgement, movement, timeout and cleanup. The included illustration and code were created for this hackathon with AI assistance.
