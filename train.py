from ultralytics import YOLO

model = YOLO("yolo26s.pt")

results = model.train(data="/Users/pvsairamsaketh/Desktop/potholes/dataset/data.yaml",epochs=100,imgsz=512,batch=8,workers=8,project="/Users/pvsairamsaketh/Desktop/potholes/",name="yolo26s_potholes",device="mps")

print("Training completed. Model saved in the specified project directory.")