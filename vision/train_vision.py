"""
Agri-Atlas plant image classifier
---------------------------------
Transfer learning on MobileNetV3-Large (ImageNet-pretrained), exported to ONNX
so it runs on a Raspberry Pi with onnxruntime.

Dataset layout (one folder per class, any class names):
    data/images/
        healthy/            *.jpg
        early_blight/       *.jpg
        late_blight/        *.jpg
For the Kinigi water-stress model, use the classes from the PLANTS_HEALTH deck:
        healthy/  early_stress/  advanced_stress/

Two training modes
  --mode head      (default, CPU friendly) freeze the backbone, cache features,
                   train a small classifier head. Minutes on a laptop CPU.
  --mode finetune  unfreeze the last backbone blocks and train end-to-end with
                   augmentation. Use a GPU (Colab / Kaggle) for this.

Usage
  python vision/train_vision.py --data data/images --out models/vision
"""
import argparse, json, os, random, time
import numpy as np, torch, torch.nn as nn, timm
from torch.utils.data import DataLoader, Subset
from torchvision import datasets, transforms as T
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import train_test_split

MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def build(num_classes, weights):
    m = timm.create_model("mobilenetv3_large_100", pretrained=False, num_classes=1000)
    if weights and os.path.exists(weights):
        m.load_state_dict(torch.load(weights, map_location="cpu"))
    m.reset_classifier(num_classes)
    return m


def split(targets, seed):
    idx = np.arange(len(targets))
    tr, tmp = train_test_split(idx, test_size=0.30, stratify=targets, random_state=seed)
    va, te = train_test_split(tmp, test_size=0.50, stratify=np.array(targets)[tmp], random_state=seed)
    return tr, va, te


@torch.no_grad()
def features(model, loader):
    model.eval(); F, Y = [], []
    for x, y in loader:
        F.append(model.forward_head(model.forward_features(x), pre_logits=True)); Y.append(y)
    return torch.cat(F), torch.cat(Y)


def evaluate(model, loader, classes):
    model.eval(); P, Y = [], []
    with torch.no_grad():
        for x, y in loader:
            P.append(model(x).argmax(1)); Y.append(y)
    p, y = torch.cat(P).numpy(), torch.cat(Y).numpy()
    rep = classification_report(y, p, target_names=classes, output_dict=True, zero_division=0)
    return rep, confusion_matrix(y, p).tolist()


@torch.no_grad()
def logits_for(model, loader):
    model.eval(); Z, Y = [], []
    for x, y in loader:
        Z.append(model(x)); Y.append(y)
    return torch.cat(Z).cpu().numpy(), torch.cat(Y).cpu().numpy()


def _nll(logits, labels, temperature):
    z = logits.astype(np.float64)
    z = z - z.max(axis=1, keepdims=True)
    l = z / max(float(temperature), 0.05)
    l = l - l.max(axis=1, keepdims=True)
    y = labels.astype(np.int64)
    return float((np.log(np.exp(l).sum(axis=1)) - l[np.arange(len(y)), y]).mean())


def fit_temperature(logits, labels, lo=0.05, hi=5.0):
    """Temperature scaling: one scalar fitted on the validation split by NLL.

    Stored in vision_meta.json and applied at inference, so the confidence the
    dashboard shows is calibrated instead of a raw overconfident softmax score.
    """
    grid = np.exp(np.linspace(np.log(lo), np.log(hi), 80))
    best = float(min(grid, key=lambda t: _nll(logits, labels, t)))
    a, b = max(lo, best * 0.8), min(hi, best * 1.25)
    gr = (np.sqrt(5) - 1) / 2
    c, d = b - gr * (b - a), a + gr * (b - a)
    for _ in range(30):
        if _nll(logits, labels, c) < _nll(logits, labels, d):
            b = d
        else:
            a = c
        c, d = b - gr * (b - a), a + gr * (b - a)
    return (a + b) / 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/images")
    ap.add_argument("--out", default="models/vision")
    ap.add_argument("--weights", default="models/mobilenetv3_large_imagenet.pth")
    ap.add_argument("--mode", choices=["head", "finetune"], default="head")
    ap.add_argument("--img", type=int, default=224)
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--bs", type=int, default=32)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    torch.manual_seed(a.seed); random.seed(a.seed); np.random.seed(a.seed)
    torch.set_num_threads(max(1, os.cpu_count() or 1))
    os.makedirs(a.out, exist_ok=True)

    eval_tf = T.Compose([T.Resize(int(a.img * 1.14)), T.CenterCrop(a.img), T.ToTensor(), T.Normalize(MEAN, STD)])
    train_tf = T.Compose([T.RandomResizedCrop(a.img, scale=(0.6, 1)), T.RandomHorizontalFlip(), T.RandomVerticalFlip(),
                          T.RandomRotation(20), T.ColorJitter(0.3, 0.3, 0.3, 0.05), T.ToTensor(), T.Normalize(MEAN, STD)])
    base = datasets.ImageFolder(a.data, transform=eval_tf)
    classes = base.classes; n = len(classes)
    tr, va, te = split(base.targets, a.seed)
    print(f"classes={classes}  train={len(tr)} val={len(va)} test={len(te)}", flush=True)
    counts = np.bincount(np.array(base.targets)[tr], minlength=n)
    cw = torch.tensor(len(tr) / (n * np.maximum(counts, 1)), dtype=torch.float32)  # balance small classes
    model = build(n, a.weights)
    t0 = time.time()

    if a.mode == "head":
        for p in model.parameters():
            p.requires_grad = False
        flip_tf = T.Compose([T.Resize(int(a.img * 1.14)), T.CenterCrop(a.img), T.RandomHorizontalFlip(1.0),
                             T.ToTensor(), T.Normalize(MEAN, STD)])
        aug = datasets.ImageFolder(a.data, transform=flip_tf)
        mk = lambda ds, ix: DataLoader(Subset(ds, ix), batch_size=64, shuffle=False, num_workers=0)
        print("Extracting backbone features...", flush=True)
        Ftr, Ytr = features(model, mk(base, tr))
        Ftr2, _ = features(model, mk(aug, tr))
        Ftr, Ytr = torch.cat([Ftr, Ftr2]), torch.cat([Ytr, Ytr])
        Fva, Yva = features(model, mk(base, va))
        print(f"features done in {time.time()-t0:.0f}s, dim={Ftr.shape[1]}", flush=True)
        head = model.get_classifier()
        for p in head.parameters():
            p.requires_grad = True
        opt = torch.optim.AdamW(head.parameters(), lr=1e-3, weight_decay=1e-3)
        lossf = nn.CrossEntropyLoss(weight=cw, label_smoothing=0.05)
        best, best_sd = 0, None
        for ep in range(a.epochs):
            head.train(); perm = torch.randperm(len(Ftr))
            for i in range(0, len(perm), a.bs):
                b = perm[i:i + a.bs]
                x = nn.functional.dropout(Ftr[b], 0.2, training=True)
                opt.zero_grad(); l = lossf(head(x), Ytr[b]); l.backward(); opt.step()
            head.eval()
            with torch.no_grad():
                acc = (head(Fva).argmax(1) == Yva).float().mean().item()
            if acc >= best:
                best, best_sd = acc, {k: v.clone() for k, v in head.state_dict().items()}
            if ep % 5 == 0 or ep == a.epochs - 1:
                print(f"epoch {ep:02d} loss={l.item():.3f} val_acc={acc:.4f}", flush=True)
        head.load_state_dict(best_sd)
    else:
        for p in model.parameters():
            p.requires_grad = False
        for mod in list(model.blocks)[-3:] + [model.conv_head, model.get_classifier()]:
            for p in mod.parameters():
                p.requires_grad = True
        dev = "cuda" if torch.cuda.is_available() else "cpu"; model.to(dev)
        trds = Subset(datasets.ImageFolder(a.data, transform=train_tf), tr)
        dl = DataLoader(trds, batch_size=a.bs, shuffle=True, num_workers=2)
        vl = DataLoader(Subset(base, va), batch_size=64)
        opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=3e-4, weight_decay=1e-4)
        sch = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
        lossf = nn.CrossEntropyLoss(weight=cw.to(dev), label_smoothing=0.05)
        best, best_sd = 0, None
        for ep in range(a.epochs):
            model.train()
            for x, y in dl:
                x, y = x.to(dev), y.to(dev); opt.zero_grad(); l = lossf(model(x), y); l.backward(); opt.step()
            sch.step(); model.eval(); c = t = 0
            with torch.no_grad():
                for x, y in vl:
                    c += (model(x.to(dev)).argmax(1).cpu() == y).sum().item(); t += len(y)
            acc = c / t
            if acc >= best:
                best, best_sd = acc, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
            print(f"epoch {ep:02d} loss={l.item():.3f} val_acc={acc:.4f}", flush=True)
        model.cpu().load_state_dict(best_sd)

    # ---- held-out test + calibration + export ----
    rep, cm = evaluate(model, DataLoader(Subset(base, te), batch_size=64), classes)
    print(json.dumps({k: rep[k] for k in classes + ["accuracy"]}, indent=1), flush=True)
    val_logits, val_labels = logits_for(model, DataLoader(Subset(base, va), batch_size=64))
    temperature = round(float(fit_temperature(val_logits, val_labels)), 4)
    test_logits, test_labels = logits_for(model, DataLoader(Subset(base, te), batch_size=64))
    nll_raw, nll_cal = _nll(test_logits, test_labels, 1.0), _nll(test_logits, test_labels, temperature)
    print(f"temperature={temperature}  test NLL {nll_raw:.4f} -> {nll_cal:.4f}", flush=True)
    model.eval()
    torch.save(model.state_dict(), os.path.join(a.out, "vision_model.pt"))
    dummy = torch.randn(1, 3, a.img, a.img)
    torch.onnx.export(model, dummy, os.path.join(a.out, "vision_model.onnx"), input_names=["image"],
                      output_names=["logits"], dynamic_axes={"image": {0: "batch"}, "logits": {0: "batch"}},
                      opset_version=17, dynamo=False)
    meta = {"classes": classes, "img_size": a.img, "mean": MEAN, "std": STD, "arch": "mobilenetv3_large_100",
            "mode": a.mode, "val_acc": best, "test_accuracy": rep["accuracy"], "test_report": rep,
            "confusion_matrix": cm, "splits": {"train": len(tr), "val": len(va), "test": len(te)},
            "temperature": temperature, "calibrated": True,
            "val_nll_raw": round(_nll(val_logits, val_labels, 1.0), 4),
            "val_nll_calibrated": round(_nll(val_logits, val_labels, temperature), 4),
            "test_nll_raw": round(nll_raw, 4), "test_nll_calibrated": round(nll_cal, 4),
            "macro_f1": round(float(rep["macro avg"]["f1-score"]), 4),
            "per_class_recall": {c: round(float(rep[c]["recall"]), 4) for c in classes},
            "train_seconds": round(time.time() - t0)}
    json.dump(meta, open(os.path.join(a.out, "vision_meta.json"), "w"), indent=1)
    print(f"Saved to {a.out}  test_acc={rep['accuracy']:.4f}  ({time.time()-t0:.0f}s)", flush=True)


if __name__ == "__main__":
    main()
