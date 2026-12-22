import * as ort from "onnxruntime-web/wasm";
import { translateObject } from "./language";

const MODEL_URL = "/models/yolo11n.onnx";
const INPUT_SIZE = 320;
const CONF_THRESHOLD = 0.25;
const IOU_THRESHOLD = 0.45;

export const COCO_CLASSES = [
  "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat",
  "traffic light", "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog",
  "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella",
  "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite",
  "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
  "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich",
  "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
  "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote",
  "keyboard", "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator", "book",
  "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush",
];

let sessionPromise = null;
let scratchCanvas = null;
let scratchCtx = null;

function getScratchContext() {
  if (!scratchCanvas) {
    scratchCanvas = document.createElement("canvas");
    scratchCanvas.width = INPUT_SIZE;
    scratchCanvas.height = INPUT_SIZE;
    scratchCtx = scratchCanvas.getContext("2d", { willReadFrequently: true });
  }
  return scratchCtx;
}

export async function getOfflineSession() {
  if (!sessionPromise) {
    ort.env.wasm.wasmPaths = "/ort/";
    ort.env.wasm.numThreads = 1;
    sessionPromise = ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    }).catch((err) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

function computeIoU(a, b) {
  const x1 = Math.max(a.x1, b.x1);
  const y1 = Math.max(a.y1, b.y1);
  const x2 = Math.min(a.x2, b.x2);
  const y2 = Math.min(a.y2, b.y2);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea === 0) return 0;
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1);
  return interArea / (areaA + areaB - interArea);
}

function nms(boxes, iouThreshold) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  while (sorted.length > 0) {
    const current = sorted.shift();
    kept.push(current);
    for (let i = sorted.length - 1; i >= 0; i -= 1) {
      if (
        sorted[i].classId === current.classId &&
        computeIoU(current, sorted[i]) > iouThreshold
      ) {
        sorted.splice(i, 1);
      }
    }
  }
  return kept;
}

/**
 * Runs YOLOv11n ONNX inference directly on a video/canvas element offline.
 */
export async function detectObjectsOffline(sourceEl, language = "en") {
  const frameWidth = sourceEl.videoWidth || sourceEl.width || 0;
  const frameHeight = sourceEl.videoHeight || sourceEl.height || 0;
  if (!frameWidth || !frameHeight) {
    return [];
  }

  const session = await getOfflineSession();
  const ctx = getScratchContext();

  // Letterbox resize into INPUT_SIZE x INPUT_SIZE
  const scale = Math.min(INPUT_SIZE / frameWidth, INPUT_SIZE / frameHeight);
  const newW = Math.round(frameWidth * scale);
  const newH = Math.round(frameHeight * scale);
  const padX = Math.floor((INPUT_SIZE - newW) / 2);
  const padY = Math.floor((INPUT_SIZE - newH) / 2);

  ctx.fillStyle = "rgb(114, 114, 114)";
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  ctx.drawImage(sourceEl, padX, padY, newW, newH);

  const imageData = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const planeSize = INPUT_SIZE * INPUT_SIZE;
  const floatData = new Float32Array(3 * planeSize);

  for (let i = 0; i < planeSize; i += 1) {
    const offset = i * 4;
    floatData[i] = imageData[offset] / 255.0;
    floatData[planeSize + i] = imageData[offset + 1] / 255.0;
    floatData[2 * planeSize + i] = imageData[offset + 2] / 255.0;
  }

  const inputTensor = new ort.Tensor("float32", floatData, [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const inputName = session.inputNames[0];
  const outputs = await session.run({ [inputName]: inputTensor });
  const outputTensor = outputs[session.outputNames[0]];

  // Output shape: [1, 84, 2100]
  const [, channels, numAnchors] = outputTensor.dims;
  const numClasses = channels - 4;
  const data = outputTensor.data;

  const candidates = [];
  for (let i = 0; i < numAnchors; i += 1) {
    let bestClass = -1;
    let bestScore = 0;
    for (let c = 0; c < numClasses; c += 1) {
      const score = data[(4 + c) * numAnchors + i];
      if (score > bestScore) {
        bestScore = score;
        bestClass = c;
      }
    }

    if (bestScore < CONF_THRESHOLD || bestClass < 0) {
      continue;
    }

    const cx = data[0 * numAnchors + i];
    const cy = data[1 * numAnchors + i];
    const w = data[2 * numAnchors + i];
    const h = data[3 * numAnchors + i];

    const x1 = Math.max(0, Math.round((cx - w / 2 - padX) / scale));
    const y1 = Math.max(0, Math.round((cy - h / 2 - padY) / scale));
    const x2 = Math.min(frameWidth, Math.round((cx + w / 2 - padX) / scale));
    const y2 = Math.min(frameHeight, Math.round((cy + h / 2 - padY) / scale));

    if (x2 <= x1 || y2 <= y1) {
      continue;
    }

    candidates.push({
      classId: bestClass,
      score: bestScore,
      x1,
      y1,
      x2,
      y2,
    });
  }

  const finalBoxes = nms(candidates, IOU_THRESHOLD);

  return finalBoxes.map((box) => {
    const label = COCO_CLASSES[box.classId] || String(box.classId);
    const centerX = (box.x1 + box.x2) / 2;
    let position = "front";
    if (centerX < frameWidth / 3) {
      position = "left";
    } else if (centerX > (frameWidth * 2) / 3) {
      position = "right";
    }

    return {
      object: label,
      confidence: Math.round(box.score * 1000) / 10,
      position,
      box: {
        x1: box.x1,
        y1: box.y1,
        x2: box.x2,
        y2: box.y2,
      },
      message: translateObject(label, position, language),
    };
  });
}
