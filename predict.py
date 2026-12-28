from ultralytics import YOLO

model = YOLO("/Users/pvsairamsaketh/Desktop/potholes/yolo26s_potholes/weights/best.pt")

results = model.predict(source="/Users/pvsairamsaketh/Desktop/potholes/dataset/sample_video.mp4", imgsz=512, conf=0.25, device="mps", save=True, save_txt=True,show=True,workers=4,deterministic=False,patience=20)
