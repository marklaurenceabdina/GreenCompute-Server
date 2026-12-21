import json
import queue
import threading
from typing import Any

_subscribers: set[queue.Queue[str]] = set()
_lock = threading.Lock()


def subscribe() -> queue.Queue[str]:
    subscriber: queue.Queue[str] = queue.Queue(maxsize=1)
    with _lock:
        _subscribers.add(subscriber)
    return subscriber


def unsubscribe(subscriber: queue.Queue[str]) -> None:
    with _lock:
        _subscribers.discard(subscriber)


def publish_measurements_updated(data: dict[str, Any]) -> None:
    message = json.dumps(data)
    with _lock:
        subscribers = list(_subscribers)
    for subscriber in subscribers:
        try:
            subscriber.put_nowait(message)
        except queue.Full:
            # Coalesce notifications; the dashboard only needs to know
            # that newer data is available.
            try:
                subscriber.get_nowait()
            except queue.Empty:
                pass
            try:
                subscriber.put_nowait(message)
            except queue.Full:
                pass
