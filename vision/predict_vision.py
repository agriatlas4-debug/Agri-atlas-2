"""
Run the plant classifier on an image (or a Pi camera frame) with onnxruntime.
Only needs: numpy, pillow, onnxruntime  (no PyTorch on the Pi).

  python vision/predict_vision.py path/to/leaf.jpg
"""
import json, os, sys
import numpy as np
from PIL import Image
import onnxruntime as ort

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("AGRI_VISION_DIR", os.path.join(HERE, "..", "models", "vision"))

ADVICE = {
    "healthy": "No visible disease. Keep the routine checks.",
    "early_blight": "Early blight pattern (concentric brown spots). Remove affected lower leaves, avoid overhead watering, "
                    "consider a protectant fungicide. Confirm in the field.",
    "late_blight": "Late blight pattern. Act fast: isolate the area, lower humidity below 85% (rule R1), apply a "
                   "registered late-blight fungicide and confirm with your agronomist.",
    "early_stress": "Early water stress. Check the root zone and raise moisture to the stage range.",
    "advanced_stress": "Advanced water stress. Irrigate now and recheck; if plants don't recover, check for disease.",
}


class PlantClassifier:
    def __init__(self, model_dir=MODEL_DIR):
        self.meta = json.load(open(os.path.join(model_dir, "vision_meta.json")))
        self.sess = ort.InferenceSession(os.path.join(model_dir, "vision_model.onnx"), providers=["CPUExecutionProvider"])
        self.size = self.meta["img_size"]
        self.mean = np.array(self.meta["mean"], dtype=np.float32).reshape(3, 1, 1)
        self.std = np.array(self.meta["std"], dtype=np.float32).reshape(3, 1, 1)

    def _prep(self, img):
        img = img.convert("RGB")
        r = int(self.size * 1.14); w, h = img.size; s = r / min(w, h)
        img = img.resize((max(r, round(w * s)), max(r, round(h * s))), Image.BILINEAR)
        w, h = img.size; l, t = (w - self.size) // 2, (h - self.size) // 2
        img = img.crop((l, t, l + self.size, t + self.size))
        x = np.asarray(img, dtype=np.float32).transpose(2, 0, 1) / 255.0
        return ((x - self.mean) / self.std)[None]

    def predict(self, image, min_conf=0.6):
        img = Image.open(image) if isinstance(image, (str, bytes, os.PathLike)) or hasattr(image, "read") else image
        logits = self.sess.run(None, {"image": self._prep(img)})[0][0]
        p = np.exp(logits - logits.max()); p /= p.sum()
        i = int(p.argmax()); label = self.meta["classes"][i]; conf = float(p[i])
        return {"label": label if conf >= min_conf else "uncertain", "top": label, "confidence": round(conf, 3),
                "probs": {c: round(float(v), 3) for c, v in zip(self.meta["classes"], p)},
                "advice": ADVICE.get(label, "") if conf >= min_conf else "Low confidence. Take a closer, well-lit photo of one leaf."}


if __name__ == "__main__":
    clf = PlantClassifier()
    for path in sys.argv[1:]:
        print(path, json.dumps(clf.predict(path), indent=1))
