from datetime import datetime, timedelta, timezone

INSTAGRAM_MIN_LIKES = 100
INSTAGRAM_MIN_COMMENTS = 5
INSTAGRAM_WEEKLY_TARGET = 6


def instagram_qualified(item):
    counts = {metric["label"]: metric["value"].replace(",", "") for metric in item.get("metrics", [])}
    return all(counts.get(label, "").isdigit() and int(counts[label]) >= minimum
               for label, minimum in (("likes", INSTAGRAM_MIN_LIKES), ("comments", INSTAGRAM_MIN_COMMENTS)))


def instagram_window(items):
    now = datetime.now(timezone.utc)
    dated = [(item, datetime.fromisoformat(item["publishedAt"])) for item in items if instagram_qualified(item)]
    weekly = [item for item, date in dated if now - timedelta(days=7) <= date <= now]
    if len(weekly) >= INSTAGRAM_WEEKLY_TARGET:
        return weekly
    return weekly + [item for item, date in dated if now - timedelta(days=30) <= date < now - timedelta(days=7)]
