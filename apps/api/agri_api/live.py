"""Live feed hub for SSE and WebSocket subscribers.

The dashboard subscribes to `GET /api/stream` (SSE) or `/api/ws` (WebSocket);
a single broadcaster thread re-sends the newest ingested frame to every
subscriber. It never samples: the Pi posts frames on `POST /api/ingest`, and the
hub only keeps clients warm while at least one of them is connected.
"""
from __future__ import annotations

import queue
import threading
import time
from typing import Any

from .services.sampling import Runtime


class LiveHub:
    def __init__(self, runtime: Runtime, interval: float):
        self.runtime = runtime
        self.interval = interval
        self._clients: set[queue.Queue[dict[str, Any]]] = set()
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._loop, name="agri-live", daemon=True)
        self._thread.start()

    def subscribe(self) -> queue.Queue[dict[str, Any]]:
        channel: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=4)
        with self._lock:
            self._clients.add(channel)
        self._wake.set()
        return channel

    def unsubscribe(self, channel: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._clients.discard(channel)

    @property
    def client_count(self) -> int:
        with self._lock:
            return len(self._clients)

    def broadcast(self, frame: dict[str, Any]) -> None:
        with self._lock:
            clients = list(self._clients)
        for channel in clients:
            try:
                channel.put_nowait(frame)
            except queue.Full:
                # Drop the oldest frame: a slow client gets freshness, not a backlog.
                try:
                    channel.get_nowait()
                except queue.Empty:
                    pass
                try:
                    channel.put_nowait(frame)
                except queue.Full:
                    pass

    def _loop(self) -> None:
        while not self._stop.is_set():
            if self.client_count == 0:
                self._wake.wait()
                self._wake.clear()
                continue
            started = time.monotonic()
            try:
                self.broadcast(self.runtime.live_frame())
            except Exception as exc:  # noqa: BLE001 - keep the feed alive
                print("[live]", exc)
            delay = max(0.05, self.interval - (time.monotonic() - started))
            self._wake.wait(delay)
            self._wake.clear()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
