"""Acceptance predicates shared by the real driver and offline negative tests."""
import math


def scroll_receipt(batch, *, after, pid, scroll_y, start_seq=None):
    """Check the prefix written since one Ctrl+7, in stdout order."""
    scrolls = (e for e in batch if e.get("type") in ("clip-scroll-start", "clip-scroll"))

    def take(kind, previous):
        event = next(scrolls, None)
        if event is None:
            return None
        assert event["type"] == kind, f"expected {kind}, got {event['type']}"
        assert type(event.get("seq")) is int and event["seq"] > previous, f"stale or unordered {kind}"
        assert type(event.get("pid")) is int and event["pid"] == pid, f"foreign {kind}"
        assert type(event.get("scrollY")) is int and event["scrollY"] == scroll_y, f"wrong {kind} scrollY"
        return event

    start = take("clip-scroll-start", after)
    if start_seq is None:
        return start
    assert start and start["seq"] == start_seq, "scroll delivery changed during update"
    completed = take("clip-scroll", start_seq)
    if completed is not None:
        duration = completed.get("updateMs")
        assert type(duration) in (int, float) and math.isfinite(duration) and duration >= 0, "invalid clip-scroll updateMs"
        assert next(scrolls, None) is None, "duplicate scroll receipt"
    return completed


def captured_drag(events, after, destination):
    batch = [e for e in events if e["seq"] > after]
    down = next((e for e in batch if e["type"] == "pointerdown"), None)
    up = next((e for e in batch if e["type"] == "pointerup"), None)
    if not down or not up: return None
    moves = [e for e in batch if e["type"] == "pointermove" and down["seq"] < e["seq"] < up["seq"]]
    if not moves: return None
    assert all(e["pid"] == down["pid"] for e in [*moves,up]), "foreign pointer receipt"
    assert abs(up["x"] - destination[0]) <= 3 and abs(up["y"] - destination[1]) <= 3, "capture did not follow outside bounds"
    assert abs(moves[-1]["x"] - destination[0]) <= 3, "missing outside captured motion"
    return dict(down=down["seq"],moves=[e["seq"] for e in moves],up=up["seq"],destination=destination)


def assert_released_drag(events, receipt):
    # GTK can re-enter the splitter at the release point once the splitter
    # has moved under the pointer. Only a different motion can be the
    # subsequent physical move outside the new splitter bounds.
    x, y = receipt["destination"]
    assert not any(e["seq"] > receipt["up"] and e["type"] == "pointermove"
                   and (abs(e["x"] - x) > 3 or abs(e["y"] - y) > 3) for e in events), "capture survived mouse-up"


def cancelled(events, after, marker):
    batch = [e for e in events if e["seq"] > after]
    assert any(e["type"] == "pointerdown" for e in batch), "cancellation never acquired capture"
    end = next(e for e in batch if e["type"] == marker)
    assert not any(e["type"] in ["pointermove","pointerup"] and e["seq"] > end["seq"] for e in batch), "capture survived cancellation"
    return dict(after=after,cancel=end["seq"],reason=marker)
