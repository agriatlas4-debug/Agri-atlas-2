"""Optional Cloudinary uploads for vision training images.

When configured, each classified image (dashboard upload or Pi snapshot) is
uploaded and the URL/public_id is recorded in the database so images can be
curated later for model retraining. When not configured, uploads are skipped.
"""
from __future__ import annotations

import logging
from typing import Any

from ..config import Settings

log = logging.getLogger(__name__)


class CloudinaryStore:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._ready = False
        if settings.cloudinary_enabled:
            try:
                import cloudinary  # type: ignore

                cloudinary.config(
                    cloud_name=settings.cloudinary_cloud_name,
                    api_key=settings.cloudinary_api_key,
                    api_secret=settings.cloudinary_api_secret,
                    secure=True,
                )
                self._ready = True
            except Exception as exc:  # noqa: BLE001
                log.warning("Cloudinary disabled (init failed): %s", exc)

    @property
    def enabled(self) -> bool:
        return self._ready

    def upload_image(
        self,
        image: bytes,
        *,
        filename: str,
        folder: str | None = None,
        context: dict[str, str] | None = None,
        tags: list[str] | None = None,
    ) -> dict[str, Any] | None:
        if not self._ready or not image:
            return None
        try:
            import cloudinary.uploader  # type: ignore

            options: dict[str, Any] = {
                "folder": folder or self.settings.cloudinary_folder,
                "public_id": filename,
                "resource_type": "image",
                "overwrite": False,
                "unique_filename": True,
            }
            if context:
                options["context"] = context
            if tags:
                options["tags"] = tags
            result = cloudinary.uploader.upload(image, **options)
            return {
                "url": result.get("secure_url") or result.get("url") or "",
                "public_id": result.get("public_id") or "",
                "bytes": result.get("bytes"),
                "format": result.get("format"),
                "width": result.get("width"),
                "height": result.get("height"),
            }
        except Exception as exc:  # noqa: BLE001 - never break classification
            log.warning("Cloudinary upload failed: %s", exc)
            return None
