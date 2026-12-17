"""
Run the plant classifier on an image (or a Pi camera frame) with onnxruntime.
Only needs: numpy, pillow, onnxruntime  (no PyTorch on the Pi).

  python vision/predict_vision.py path/to/leaf.jpg

What the runtime adds on top of the bare network:
  * quality gate  - rejects dark, flat, blurry or leaf-less frames before the
                    label is trusted (a bad photo never becomes a confident label)
  * multi-crop TTA - averages the probabilities of a few crops and their mirror
                    images; steadier than a single center crop
  * calibration   - divides logits by the temperature fitted on the validation
                    split during training (stored in vision_meta.json). Older
                    bundles without a temperature keep T = 1.
  * uncertainty   - "uncertain" when confidence is low OR the top two classes
                    are too close; `top2` and `uncertain_reason` say why.
"""
import json, os, sys
import numpy as np
from PIL import Image
import onnxruntime as ort

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("AGRI_VISION_DIR", os.path.join(HERE, "..", "models", "vision"))

MIN_CONF = 0.6           # below this the answer is "uncertain"
MARGIN_MIN = 0.15        # top-1 must lead top-2 by at least this much
TTA_VIEWS = ((1.14, False), (1.14, True), (1.0, False), (1.0, True), (1.3, False), (1.3, True))

# Quality thresholds (measured on a 160 px copy, 0-255 scale). Deliberately
# generous: reject clearly unusable photos, never a slightly imperfect leaf.
QUALITY_MAX_SIDE = 160
DARK_MIN = 20.0
BRIGHT_MAX = 248.0
CONTRAST_MIN = 6.0
SHARPNESS_MIN = 5.0
GREEN_MIN = 0.04

ADVICE = {
    "healthy": "No visible disease. Keep the routine checks.",
    "early_blight": "Early blight pattern (concentric brown spots). Remove affected lower leaves, avoid overhead watering, "
                    "consider a protectant fungicide. Confirm in the field.",
    "late_blight": "Late blight pattern. Act fast: isolate the area, lower humidity below 85% (rule R1), apply a "
                   "registered late-blight fungicide and confirm with your agronomist.",
    "early_stress": "Early water stress. Check the root zone and raise moisture to the stage range.",
    "advanced_stress": "Advanced water stress. Irrigate now and recheck; if plants don't recover, check for disease.",
}

QUALITY_ADVICE = {
    "too dark": "too dark",
    "overexposed": "overexposed",
    "low contrast": "low contrast",
    "too blurry": "too blurry",
    "no leaf visible": "no leaf visible",
}


def _softmax(logits, temperature=1.0):
    t = max(float(temperature), 0.05)
    z = logits / t
    z = z - z.max(axis=-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=-1, keepdims=True)


def assess_quality(img):
    """Coarse usability check of a frame (not a botanical test)."""
    rgb = img.convert("RGB")
    w, h = rgb.size
    scale = QUALITY_MAX_SIDE / max(w, h, 1)
    small = rgb.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.BILINEAR)
    arr = np.asarray(small, dtype=np.float32)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    mean = float(gray.mean())
    contrast = float(gray.std())
    if gray.shape[0] > 2 and gray.shape[1] > 2:
        lap = (-4.0 * gray[1:-1, 1:-1] + gray[:-2, 1:-1] + gray[2:, 1:-1]
               + gray[1:-1, :-2] + gray[1:-1, 2:])
        sharpness = float(lap.var())
    else:
        sharpness = 0.0
    green = (g > r * 1.04) & (g > b * 1.04) & (g > 40)
    green_fraction = float(green.mean())

    reasons = []
    if mean < DARK_MIN:
        reasons.append("too dark")
    if mean > BRIGHT_MAX:
        reasons.append("overexposed")
    if contrast < CONTRAST_MIN:
        reasons.append("low contrast")
    if sharpness < SHARPNESS_MIN:
        reasons.append("too blurry")
    if green_fraction < GREEN_MIN:
        reasons.append("no leaf visible")
    return {
        "ok": not reasons,
        "reasons": reasons,
        "metrics": {
            "brightness": round(mean, 1),
            "contrast": round(contrast, 1),
            "sharpness": round(sharpness, 1),
            "green_fraction": round(green_fraction, 3),
        },
    }


class PlantClassifier:
    def __init__(self, model_dir=MODEL_DIR):
        self.meta = json.load(open(os.path.join(model_dir, "vision_meta.json")))
        self.sess = ort.InferenceSession(os.path.join(model_dir, "vision_model.onnx"), providers=["CPUExecutionProvider"])
        self.size = self.meta["img_size"]
        self.mean = np.array(self.meta["mean"], dtype=np.float32).reshape(3, 1, 1)
        self.std = np.array(self.meta["std"], dtype=np.float32).reshape(3, 1, 1)
        temp = self.meta.get("temperature")
        self.calibrated = isinstance(temp, (int, float)) and float(temp) > 0
        self.temperature = float(temp) if self.calibrated else 1.0

    def _prep(self, img, zoom=1.14, flip=False):
        img = img.convert("RGB")
        r = int(self.size * zoom); w, h = img.size; s = r / min(w, h)
        img = img.resize((max(r, round(w * s)), max(r, round(h * s))), Image.BILINEAR)
        w, h = img.size; l, t = (w - self.size) // 2, (h - self.size) // 2
        img = img.crop((l, t, l + self.size, t + self.size))
        if flip:
            img = img.transpose(Image.FLIP_LEFT_RIGHT)
        x = np.asarray(img, dtype=np.float32).transpose(2, 0, 1) / 255.0
        return (x - self.mean) / self.std

    def _logits(self, img, views=TTA_VIEWS):
        batch = np.stack([self._prep(img, zoom, flip) for zoom, flip in views])
        batch = np.ascontiguousarray(batch)
        out = self.sess.run(None, {"image": batch})[0]
        return np.asarray(out, dtype=np.float32)

    def predict(self, image, min_conf=MIN_CONF, tta=True):
        if isinstance(image, (str, bytes, os.PathLike)) or hasattr(image, "read"):
            image = Image.open(image)
        img = image.convert("RGB")
        quality = assess_quality(img)

        views = TTA_VIEWS if tta else ((1.14, False),)
        logits = self._logits(img, views)
        probs = _softmax(logits, self.temperature).mean(axis=0)
        probs = probs / probs.sum()

        order = np.argsort(-probs)
        i = int(order[0])
        top = self.meta["classes"][i]
        conf = float(probs[i])
        second = self.meta["classes"][int(order[1])] if len(order) > 1 else None
        margin = float(probs[order[0]] - probs[order[1]]) if len(order) > 1 else 1.0
        candidates = [
            {"label": self.meta["classes"][int(j)], "prob": round(float(probs[int(j)]), 3)}
            for j in order[:3]
        ]

        reason = None
        if not quality["ok"]:
            reason = "quality"
        elif conf < min_conf:
            reason = "low_confidence"
        elif margin < MARGIN_MIN:
            reason = "close_call"

        if reason == "quality":
            why = ", ".join(QUALITY_ADVICE.get(r, r) for r in quality["reasons"])
            advice = f"Photo is not clear enough to judge ({why}). Take a closer, well-lit photo of one leaf."
        elif reason == "close_call":
            advice = (f"The model can't separate {top.replace('_', ' ')} and {str(second).replace('_', ' ')} "
                      "confidently. Take a closer, well-lit photo of one leaf.")
        elif reason == "low_confidence":
            advice = "Low confidence. Take a closer, well-lit photo of one leaf."
        else:
            advice = ADVICE.get(top, "")

        return {
            "label": top if reason is None else "uncertain",
            "top": top,
            "confidence": round(conf, 3),
            "probs": {c: round(float(v), 3) for c, v in zip(self.meta["classes"], probs)},
            "advice": advice,
            "top2": candidates[:2],
            "candidates": candidates,
            "quality": {"ok": quality["ok"], "reasons": quality["reasons"]},
            "uncertain_reason": reason,
            "calibrated": self.calibrated,
            "method": "tta" if tta else "single",
        }


if __name__ == "__main__":
    clf = PlantClassifier()
    for path in sys.argv[1:]:
        print(path, json.dumps(clf.predict(path), indent=1))
