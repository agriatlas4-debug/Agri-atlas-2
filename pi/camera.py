"""
Camera capture for the Agri-Atlas Pi.

Uses the CSI camera through Picamera2 by default, and falls back to a USB camera
through OpenCV. A shared Picamera2 instance lets the live stream and still
capture work at the same time. Both paths return an in-memory PIL image.

Environment overrides:
  AGRI_CAMERA_INDEX=0  AGRI_CAMERA_WIDTH=640  AGRI_CAMERA_HEIGHT=480
  AGRI_CAMERA_BACKEND=csi|usb|auto
  AGRI_CAMERA_WARMUP=30  AGRI_CAMERA_SAMPLES=15  AGRI_CAMERA_EXPOSURE=2500
  AGRI_CAMERA_STREAM_JPEG_QUALITY=90  AGRI_CAMERA_STREAM_EXPOSURE=10000
"""
import io
import os
import subprocess
import threading
import time

from PIL import Image

CAMERA_INDEX = int(os.environ.get("AGRI_CAMERA_INDEX", "0"))
CAMERA_BACKEND = os.environ.get("AGRI_CAMERA_BACKEND", "csi").lower()
WIDTH = int(os.environ.get("AGRI_CAMERA_WIDTH", "640"))
HEIGHT = int(os.environ.get("AGRI_CAMERA_HEIGHT", "480"))
WARMUP_FRAMES = int(os.environ.get("AGRI_CAMERA_WARMUP", "30"))
SAMPLE_FRAMES = int(os.environ.get("AGRI_CAMERA_SAMPLES", "15"))
FRAME_DELAY = float(os.environ.get("AGRI_CAMERA_FRAME_DELAY", "0.05"))
JPEG_QUALITY = int(os.environ.get("AGRI_CAMERA_JPEG_QUALITY", "95"))
MANUAL_EXPOSURE = os.environ.get("AGRI_CAMERA_EXPOSURE", "2500")
MANUAL_BRIGHTNESS = os.environ.get("AGRI_CAMERA_BRIGHTNESS", "20")
MANUAL_GAMMA = os.environ.get("AGRI_CAMERA_GAMMA", "150")
PIXEL_FORMAT = os.environ.get("AGRI_CAMERA_PIXEL_FORMAT", "YUYV")
STREAM_JPEG_QUALITY = int(os.environ.get("AGRI_CAMERA_STREAM_JPEG_QUALITY", "90"))
STREAM_EXPOSURE = int(os.environ.get("AGRI_CAMERA_STREAM_EXPOSURE", "10000"))
STREAM_ZOOM = float(os.environ.get("AGRI_CAMERA_STREAM_ZOOM", "1.0"))

_CSI_STATE_LOCK = threading.RLock()
_CSI_CAPTURE_LOCK = threading.Lock()
_CSI_CAMERA = None
_CSI_USERS = 0


def _sharpness(cv2, frame):
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    return cv2.Laplacian(gray, cv2.CV_64F).var()


def _apply_v4l2_controls():
    """Apply the microscope's known-good manual exposure when supported."""
    device = f"/dev/video{CAMERA_INDEX}"
    controls = [
        ("auto_exposure", "1"),
        ("exposure_time_absolute", MANUAL_EXPOSURE),
        ("brightness", MANUAL_BRIGHTNESS),
        ("gamma", MANUAL_GAMMA),
    ]
    for name, value in controls:
        if value is None or value == "":
            continue
        subprocess.run(
            ["v4l2-ctl", "-d", device, "-c", f"{name}={value}"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )


def _usb_capture():
    try:
        import cv2
    except Exception:
        return None

    cam = cv2.VideoCapture(CAMERA_INDEX, cv2.CAP_V4L2)
    if not cam.isOpened():
        cam.release()
        return None

    try:
        cam.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*PIXEL_FORMAT))
        cam.set(cv2.CAP_PROP_FRAME_WIDTH, WIDTH)
        cam.set(cv2.CAP_PROP_FRAME_HEIGHT, HEIGHT)
        cam.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        cam.set(cv2.CAP_PROP_AUTOFOCUS, 0)
        _apply_v4l2_controls()

        for _ in range(WARMUP_FRAMES):
            cam.read()

        frames = []
        for _ in range(SAMPLE_FRAMES):
            ok, frame = cam.read()
            if ok:
                frames.append(frame)
            if FRAME_DELAY > 0:
                time.sleep(FRAME_DELAY)
    finally:
        cam.release()

    if not frames:
        return None
    best = max(frames, key=lambda f: _sharpness(cv2, f))
    return Image.fromarray(cv2.cvtColor(best, cv2.COLOR_BGR2RGB))


def _csi_capture():
    cam, initialized = _acquire_csi((1280, 960))
    try:
        if initialized:
            time.sleep(1.5)
        with _CSI_CAPTURE_LOCK:
            return cam.capture_image()
    finally:
        _release_csi()


def _acquire_csi(size, exposure=0):
    """Acquire a shared CSI camera; start it only when no user has it open."""
    global _CSI_CAMERA, _CSI_USERS
    with _CSI_STATE_LOCK:
        if _CSI_CAMERA is not None:
            _CSI_USERS += 1
            return _CSI_CAMERA, False

        from picamera2 import Picamera2

        cam = Picamera2()
        try:
            cam.configure(cam.create_still_configuration(main={"size": size}))
            cam.start()
            if exposure > 0:
                try:
                    cam.set_controls({"ExposureTime": exposure})
                except Exception:
                    pass
        except Exception:
            cam.close()
            raise
        _CSI_CAMERA = cam
        _CSI_USERS = 1
        return cam, True


def _release_csi():
    """Release one CSI user and close the camera after its last user exits."""
    global _CSI_CAMERA, _CSI_USERS
    with _CSI_STATE_LOCK:
        if _CSI_USERS > 0:
            _CSI_USERS -= 1
        if _CSI_USERS:
            return
        cam, _CSI_CAMERA = _CSI_CAMERA, None
        if cam is not None:
            try:
                cam.close()
            except Exception:
                pass


def hold_csi():
    """Keep the CSI camera open between captures (no 1.5s reopen/settle wait).

    Returns True when the shared camera is held. The agent holds one
    reference for its lifetime; captures then skip the cold-start sleep.
    """
    if CAMERA_BACKEND not in ("csi", "auto"):
        return False
    try:
        _acquire_csi((1280, 960))
        return True
    except Exception as exc:  # noqa: BLE001 - capture_image() will retry/report later
        print(f"[camera] warm hold unavailable ({exc}); captures will cold-start")
        return False


def release_csi():
    """Drop one held CSI reference (see hold_csi)."""
    _release_csi()


def _picamera2_frames(max_fps=10, zoom=STREAM_ZOOM):
    """Yield JPEG frames from the Pi CSI camera (currently the live camera)."""
    base_w, base_h = 1280, 960
    if zoom > 1.0:
        size = (min(int(base_w * zoom), 4096), min(int(base_h * zoom), 3072))
    else:
        size = (base_w, base_h)
    cam, _ = _acquire_csi(size, STREAM_EXPOSURE)
    last = 0.0
    try:
        while True:
            interval = max(0.05, 1.0 / max_fps)
            remaining = interval - (time.monotonic() - last)
            if remaining > 0:
                time.sleep(remaining)
                continue
            with _CSI_CAPTURE_LOCK:
                img = cam.capture_image()
            buf = io.BytesIO()
            img.save(buf, "JPEG", quality=STREAM_JPEG_QUALITY)
            last = time.monotonic()
            yield buf.getvalue()
    finally:
        _release_csi()


def capture_image():
    """Capture one current frame, with actionable errors if no backend works."""
    if CAMERA_BACKEND not in ("csi", "usb", "auto"):
        raise ValueError("AGRI_CAMERA_BACKEND must be csi, usb, or auto")
    backends = ("usb", "csi") if CAMERA_BACKEND == "usb" else ("csi", "usb")
    errors = []
    for backend in backends:
        try:
            image = _csi_capture() if backend == "csi" else _usb_capture()
            if image is not None:
                return image
            errors.append(f"{backend}: opened no readable frames")
        except Exception as exc:
            errors.append(f"{backend}: {type(exc).__name__}: {exc}")
    raise RuntimeError("Camera capture failed (" + "; ".join(errors) + ")")


def capture_frames(max_fps=10, zoom=STREAM_ZOOM):
    """Stream JPEG frames from the available camera."""
    return _picamera2_frames(max_fps, zoom)


def save_image(image, path, quality=JPEG_QUALITY):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    image.convert("RGB").save(path, "JPEG", quality=quality)
    return path
