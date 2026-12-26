import pyvirtualcam, numpy as np, time
with pyvirtualcam.Camera(width=1280, height=720, fps=30) as cam:
    print("camera", cam.device, flush=True)
    cols = [(200, 30, 30), (30, 200, 30), (30, 30, 200)]; t = time.time()
    while True:
        f = np.zeros((720, 1280, 3), np.uint8); f[:] = cols[int(time.time() - t) % 3]
        cam.send(f); cam.sleep_until_next_frame()
