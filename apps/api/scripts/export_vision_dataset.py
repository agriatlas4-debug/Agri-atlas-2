#!/usr/bin/env python3
"""Export collected Cloudinary leaf images into retraining folders.

The API stores dashboard uploads and Pi snapshots in ``vision_training_images``
with the current model's predicted label. This script downloads those images
into the layout ``vision/train_vision.py`` expects::

    data/kinigi_images/
        healthy/*.jpg
        early_blight/*.jpg
        late_blight/*.jpg

The labels are weak (model predictions), so curate the folders before trusting
a retrain. Use ``--dry-run`` to see counts without downloading anything.

Examples:
    python apps/api/scripts/export_vision_dataset.py --dry-run
    python apps/api/scripts/export_vision_dataset.py --out data/kinigi_images
    python apps/api/scripts/export_vision_dataset.py --label late_blight --limit 1000
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(API_ROOT))

from agri_api.config import Settings  # noqa: E402
from agri_api.services.store import Store  # noqa: E402
from agri_api.services.vision_dataset import (  # noqa: E402
    DEFAULT_MIN_PER_CLASS,
    download_url,
    export_training_images,
    readiness_from_counts,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export weak-labelled leaf images for retraining.")
    parser.add_argument("--out", type=Path, default=ROOT / "data" / "kinigi_images")
    parser.add_argument("--label", default="", help="export only one label, e.g. late_blight")
    parser.add_argument("--limit", type=int, default=5000, help="newest rows to consider")
    parser.add_argument("--min-per-class", type=int, default=DEFAULT_MIN_PER_CLASS)
    parser.add_argument("--dry-run", action="store_true", help="report counts, download nothing")
    parser.add_argument("--overwrite", action="store_true", help="redownload files that already exist")
    parser.add_argument("--require-ready", action="store_true", help="exit 2 until every target class is ready")
    args = parser.parse_args(argv)

    settings = Settings()
    store = Store(
        settings.db_path,
        settings.planting,
        database_url=settings.database_url,
        allow_fallback=settings.db_fallback,
    )
    store.migrate()

    counts = store.vision_training_image_counts()
    readiness = readiness_from_counts(counts, min_per_class=args.min_per_class)
    print("weak-labelled image counts:")
    for label in readiness["target_classes"]:
        detail = readiness["classes"][label]
        state = "ready" if detail["ready"] else f"missing {detail['missing']}"
        print(f"  {label:16s} {detail['count']:>5d} / {detail['required']}  {state}")
    extra = readiness.get("other_counts") or {}
    if extra:
        print(f"  other            {sum(extra.values()):>5d}  {extra}")

    rows = store.list_vision_training_images(label=args.label.strip() or None, limit=args.limit)
    manifest = export_training_images(
        rows,
        args.out,
        fetch=download_url,
        overwrite=args.overwrite,
        dry_run=args.dry_run,
    )
    verb = "planned" if args.dry_run else "exported"
    print(f"\n{verb}: {manifest['exported']} files into {args.out}; skipped {len(manifest['skipped'])} rows")
    if manifest.get("manifest_path"):
        print(f"manifest: {manifest['manifest_path']}")
    if readiness["ready"]:
        print("\nready to curate + retrain, e.g.:")
        print(f"  python vision/train_vision.py --data {args.out} --out models/vision --mode finetune")
    else:
        print(f"\nnot ready yet; missing classes: {', '.join(readiness['missing_classes'])}")

    return 2 if args.require_ready and not readiness["ready"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
