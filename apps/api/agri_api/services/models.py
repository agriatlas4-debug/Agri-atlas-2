"""Lazy access to the two trained models.

Heavy libraries (pandas, onnxruntime) and the model artefacts are loaded on
first use so the API starts quickly and a broken model never blocks the
sensor endpoints.
"""
from __future__ import annotations

import json
import sys
import threading
from pathlib import Path
from typing import Any


class ModelRegistry:
    def __init__(self, root: Path):
        self.root = Path(root)
        for path in (self.root, self.root / "forecast", self.root / "vision"):
            if str(path) not in sys.path:
                sys.path.insert(0, str(path))
        self._lock = threading.Lock()
        self._forecaster: Any = None
        self._classifier: Any = None
        self._forecast_error: str | None = None
        self._vision_error: str | None = None

    # ----------------------------------------------------------------- forecast

    @property
    def forecast_bundle(self) -> Path:
        return self.root / "models" / "forecast" / "forecast_bundle.joblib"

    @property
    def vision_model(self) -> Path:
        return self.root / "models" / "vision"

    def forecaster(self) -> Any:
        with self._lock:
            if self._forecaster is not None:
                return self._forecaster
            if not self.forecast_bundle.exists():
                raise RuntimeError(f"Forecast model missing at {self.forecast_bundle}")
            try:
                from predict_forecast import Forecaster

                self._forecaster = Forecaster()
                self._forecast_error = None
            except Exception as exc:  # noqa: BLE001 - surfaced to the dashboard
                self._forecast_error = str(exc)
                raise RuntimeError(f"Forecast model failed to load: {exc}") from exc
            return self._forecaster

    def classifier(self) -> Any:
        with self._lock:
            if self._classifier is not None:
                return self._classifier
            if not self.vision_model.exists():
                raise RuntimeError(f"Vision model missing at {self.vision_model}")
            try:
                from predict_vision import PlantClassifier

                self._classifier = PlantClassifier()
                self._vision_error = None
            except Exception as exc:  # noqa: BLE001 - surfaced to the dashboard
                self._vision_error = str(exc)
                raise RuntimeError(f"Vision model failed to load: {exc}") from exc
            return self._classifier

    def vision_classes(self) -> list[str]:
        """Class names baked into the deployed vision model metadata, if present."""
        meta_path = self.vision_model / "vision_meta.json"
        try:
            classes = json.loads(meta_path.read_text(encoding="utf-8")).get("classes")
        except Exception:  # noqa: BLE001 - metadata is informational only
            return []
        if not isinstance(classes, list):
            return []
        return [str(item) for item in classes if str(item).strip()]

    def status(self) -> dict[str, bool]:
        return {
            "forecast": self.forecast_bundle.exists() and self._forecast_error is None,
            "vision": self.vision_model.exists() and self._vision_error is None,
        }
