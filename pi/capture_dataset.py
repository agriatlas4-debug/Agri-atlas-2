"""
Collect labelled Kinigi photos with the Pi camera for the water-stress model.
Labels follow the PLANTS_HEALTH deck: healthy, early_stress, advanced_stress.

  python pi/capture_dataset.py early_stress --count 20 --every 2
Photos go to data/kinigi_images/<label>/. Aim for 300+ per class, different
plants, times of day and light. Label from what you see in the field (and
whether soil is actually dry), never from the sensor values alone.
"""
import argparse, os, time, datetime as dt
LABELS = ["healthy", "early_stress", "advanced_stress", "early_blight", "late_blight"]
ap = argparse.ArgumentParser(); ap.add_argument("label", choices=LABELS)
ap.add_argument("--count", type=int, default=10); ap.add_argument("--every", type=float, default=2.0)
a = ap.parse_args()
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "kinigi_images", a.label)
os.makedirs(out, exist_ok=True)
from picamera2 import Picamera2
cam = Picamera2(); cam.configure(cam.create_still_configuration(main={"size": (1280, 960)})); cam.start(); time.sleep(2)
for i in range(a.count):
    p = os.path.join(out, f"{a.label}_{dt.datetime.now():%Y%m%d_%H%M%S}_{i:03d}.jpg")
    cam.capture_file(p); print("saved", p); time.sleep(a.every)
cam.close()
