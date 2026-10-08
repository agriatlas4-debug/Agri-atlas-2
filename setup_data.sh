#!/usr/bin/env bash
# Downloads the training inputs that are too large to ship in the zip.
set -e
cd "$(dirname "$0")"
mkdir -p models data/images
# 1) ImageNet-pretrained MobileNetV3-Large (timm release weights)
[ -f models/mobilenetv3_large_imagenet.pth ] || curl -L -o models/mobilenetv3_large_imagenet.pth \
  https://github.com/rwightman/pytorch-image-models/releases/download/v0.1-weights/mobilenetv3_large_100_ra-f55367f5.pth
# 2) PlantVillage potato leaves (healthy / early blight / late blight), ~2,150 images
if [ ! -d data/images/late_blight ]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/spMohanty/PlantVillage-Dataset.git /tmp/pv
  (cd /tmp/pv && git sparse-checkout set raw/color/Potato___healthy raw/color/Potato___Early_blight raw/color/Potato___Late_blight)
  mv /tmp/pv/raw/color/Potato___healthy data/images/healthy
  mv /tmp/pv/raw/color/Potato___Early_blight data/images/early_blight
  mv /tmp/pv/raw/color/Potato___Late_blight data/images/late_blight
  rm -rf /tmp/pv
fi
# 3) Synthetic greenhouse logs for the forecaster (deterministic, seed 7)
[ -f data/sim_greenhouse.csv ] || python forecast/simulate_data.py --seasons 6 --out data/sim_greenhouse.csv
echo "Data ready."
