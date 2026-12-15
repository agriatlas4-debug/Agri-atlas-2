"""Build a leaf-classifier retraining set from collected Cloudinary images.

Dashboard uploads and Pi snapshots are stored with the label the current model
predicted. Those are useful weak labels for finding candidates, but they are
not human-verified ground truth — export them, review/curate the folders, then
run ``vision/train_vision.py`` on the curated dataset.
"""
from __future__ import annotations

import json
import re
import urllib.request
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

TARGET_TRAINING_CLASSES = [
    "healthy",
    "early_blight",
    "late_blight",
    "early_stress",
    "advanced_stress",
]
DEFAULT_MIN_PER_CLASS = 300

_ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


def _clean_count(value: Any) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return 0


def readiness_from_counts(
    counts: Mapping[str, Any],
    *,
    min_per_class: int = DEFAULT_MIN_PER_CLASS,
    classes: Iterable[str] = TARGET_TRAINING_CLASSES,
) -> dict[str, Any]:
    """Report which target classes have enough weak-labelled images to retrain."""
    required = max(1, int(min_per_class or DEFAULT_MIN_PER_CLASS))
    class_list = [str(item) for item in classes]
    clean = {str(label): _clean_count(value) for label, value in counts.items()}
    details: dict[str, dict[str, int | bool]] = {}
    ready_classes: list[str] = []
    missing_classes: list[str] = []
    for label in class_list:
        count = clean.get(label, 0)
        ready = count >= required
        details[label] = {"count": count, "required": required, "ready": ready, "missing": max(0, required - count)}
        (ready_classes if ready else missing_classes).append(label)
    return {
        "weak_labels": True,
        "note": "Labels are current-model predictions; curate folders before retraining.",
        "target_classes": class_list,
        "min_per_class": required,
        "total": sum(clean.values()),
        "counts": clean,
        "classes": details,
        "other_counts": {label: count for label, count in clean.items() if label not in class_list},
        "ready_classes": ready_classes,
        "missing_classes": missing_classes,
        "ready": not missing_classes,
    }


def safe_label(value: Any) -> str:
    label = re.sub(r"[^a-z0-9_-]+", "_", str(value or "").strip().lower()).strip("_")
    return label[:80]


def _safe_stem(value: Any) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", str(value or "")).strip("._")
    return stem[:120]


def _extension(url: str) -> str:
    suffix = Path(urlparse(url).path).suffix.lower()
    return suffix if suffix in _ALLOWED_EXTENSIONS else ".jpg"


def download_url(url: str, *, timeout: int = 30) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Agri-Atlas dataset export/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - URLs come from our DB
        return response.read()


def export_training_images(
    rows: Iterable[Mapping[str, Any]],
    out_dir: str | Path,
    fetch: Callable[[str], bytes] = download_url,
    *,
    overwrite: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Download weak-labelled training rows into ``<out>/<label>/`` folders."""
    root = Path(out_dir)
    files: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    planned_counts: dict[str, int] = {}

    for index, row in enumerate(rows, start=1):
        row_id = row.get("id") or index
        label = safe_label(row.get("label"))
        url = str(row.get("image_url") or "").strip()
        if not label or label == "uncertain":
            skipped.append({"id": row_id, "reason": "missing or uncertain label"})
            continue
        if not url:
            skipped.append({"id": row_id, "label": label, "reason": "missing image_url"})
            continue

        public_id = _safe_stem(row.get("public_id"))
        filename = f"{row_id}-{public_id}{_extension(url)}" if public_id else f"{row_id}{_extension(url)}"
        relative = Path(label) / filename
        destination = root / relative
        planned_counts[label] = planned_counts.get(label, 0) + 1

        if destination.exists() and not overwrite:
            skipped.append({"id": row_id, "label": label, "reason": "exists", "path": relative.as_posix()})
            continue
        if dry_run:
            files.append({"id": row_id, "label": label, "path": relative.as_posix(), "planned": True})
            continue

        try:
            data = fetch(url)
        except Exception as exc:  # noqa: BLE001 - one bad URL should not abort the export
            skipped.append({"id": row_id, "label": label, "reason": str(exc)[:200]})
            continue
        if not data:
            skipped.append({"id": row_id, "label": label, "reason": "empty response"})
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
        files.append({"id": row_id, "label": label, "path": relative.as_posix(), "bytes": len(data)})

    manifest: dict[str, Any] = {
        "weak_labels": True,
        "dry_run": dry_run,
        "planned_counts": planned_counts,
        "exported": len(files),
        "skipped": skipped,
        "files": files,
    }
    if not dry_run:
        root.mkdir(parents=True, exist_ok=True)
        manifest_path = root / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
        manifest["manifest_path"] = str(manifest_path)
    return manifest
