# soak 夹具：用桩 PySide6 导入真的 tools/pet-native.py，跑真 Sse 客户端打真 sidecar。
# 只验证网络线程（帧通路），不验证 Qt 渲染。本机没有 PySide6，所以必须桩掉。
import importlib.util
import hashlib
import os
import queue
import sys
import time
import types

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # repo/
HOME = os.path.join(ROOT, ".out", "soak-home")

class _Any:
    def __init__(self, *a, **k): pass
    def __getattr__(self, name): return _Any()
    def __call__(self, *a, **k): return _Any()

def _stub(name, attrs):
    m = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(m, k, v)
    sys.modules[name] = m

class _QWidget:
    def __init__(self, *a, **k): pass

_stub("PySide6", {})
_stub("PySide6.QtCore", {"Qt": _Any(), "QTimer": _Any(), "QByteArray": bytes, "QPoint": _Any(), "QPointF": _Any(), "QEvent": _Any()})
_stub("PySide6.QtGui", {"QColor": _Any(), "QFont": _Any(), "QPainter": _Any(), "QPen": _Any(), "QRegion": _Any(), "QImage": _Any(), "QWheelEvent": _Any(), "QCursor": _Any(), "QGuiApplication": _Any()})
_stub("PySide6.QtSvg", {"QSvgRenderer": _Any()})
_stub("PySide6.QtWidgets", {"QApplication": _Any(), "QWidget": _QWidget, "QMenu": _Any(), "QSystemTrayIcon": _Any()})

spec = importlib.util.spec_from_file_location("petnative", os.path.join(ROOT, "tools", "pet-native.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

TOKEN = open(os.path.join(HOME, "token.txt"), encoding="utf-8").read().strip()
PORT = 39341

def run(mode, seconds=2.0):
    q = queue.Queue(maxsize=m.FRAME_Q_MAX)
    states = []
    m.Sse.FRAME_MODE = mode
    s = m.Sse(PORT, TOKEN, q, states.append)
    s.start()
    t0 = time.time()
    frames = []
    while time.time() - t0 < seconds:
        try:
            frames.append(q.get(timeout=0.5))
        except queue.Empty:
            pass
    s.alive = False
    time.sleep(0.2)
    uniq = len({hashlib.sha1(f.get("svg", "").encode()).hexdigest() for f in frames})
    print("mode=%s frames=%d unique=%d fps=%.1f" % (mode, len(frames), uniq, len(frames) / seconds))
    return len(frames), uniq

n1, u1 = run("stream")
n2, u2 = run("short")
assert n1 > 0 and n2 > 0, "两种通路都必须拿到帧"
assert u1 > 1 and u2 > 1, "帧必须真的在变（去重后 >1 张）"
print("PY_CLIENT_OK stream=%d/%d short=%d/%d" % (n1, u1, n2, u2))
