import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { detectObjectsOffline, getOfflineSession } from "./utils/offlineDetector";
import { translateObject } from "./utils/language";
import "./Home.css";

const VolumeShortcut = registerPlugin("VolumeShortcut");
const NativeTts = registerPlugin("NativeTts");

const DEFAULT_LAN_API = "http://192.168.206.104:8000";
const API_STORAGE_KEY = "loofer_api_url";
const MODE_STORAGE_KEY = "loofer_detection_mode";

const isNativeCapacitor =
  typeof window !== "undefined" &&
  (window.location.protocol === "capacitor:" ||
    Capacitor.isNativePlatform());

const getDefaultApiUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL.replace(/\/+$/, "");
  }
  if (isNativeCapacitor) {
    return DEFAULT_LAN_API;
  }
  const protocol =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "https:"
      : "http:";
  const hostname =
    (typeof window !== "undefined" && window.location.hostname) || "127.0.0.1";
  return `${protocol}//${hostname}:8000`;
};

const getInitialApiUrl = () => {
  try {
    const saved = window.localStorage.getItem(API_STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, "");
    }
  } catch {
    // Ignore storage access errors.
  }
  return getDefaultApiUrl();
};

const normalizeApiUrl = (raw) => {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return getDefaultApiUrl();
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return getDefaultApiUrl();
    }
    if (!parsed.port && !trimmed.includes(":")) {
      parsed.port = "8000";
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return getDefaultApiUrl();
  }
};

const getInitialMode = () => {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "server" || saved === "offline") {
      return saved;
    }
  } catch {
    // Ignore storage access errors.
  }
  return "offline";
};

const SPEECH_LANGUAGES = {
  en: "en-IN",
  ta: "ta-IN",
  hi: "hi-IN",
  te: "te-IN",
  ml: "ml-IN",
  kn: "kn-IN",
};

function Home() {
  // =====================================================
  // STATES
  // =====================================================

  const [objects, setObjects] = useState([]);
  const [language, setLanguage] = useState("en");
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [cameraStarted, setCameraStarted] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [shortcutEnabled, setShortcutEnabled] = useState(false);
  const [apiUrl, setApiUrl] = useState(getInitialApiUrl);
  const [apiInput, setApiInput] = useState(getInitialApiUrl);
  const [detectionMode, setDetectionMode] = useState(getInitialMode);
  const [modelStatus, setModelStatus] = useState(() =>
    getInitialMode() === "offline" ? "loading" : "idle"
  );
  const [backendError, setBackendError] = useState("");

  // =====================================================
  // REFS
  // =====================================================

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const isMountedRef = useRef(true);

  const cameraStartingRef = useRef(false);
  const detectingRef = useRef(false);

  const speakingRef = useRef(false);
  const lastSpokenRef = useRef("");
  const voiceTimerRef = useRef(null);
  const speakingFallbackTimerRef = useRef(null);
  const utteranceIdRef = useRef(0);

  // =====================================================
  // VOICE
  // =====================================================

  const clearSpeechTimers = useCallback(() => {
    if (voiceTimerRef.current) {
      clearTimeout(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }

    if (speakingFallbackTimerRef.current) {
      clearTimeout(speakingFallbackTimerRef.current);
      speakingFallbackTimerRef.current = null;
    }
  }, []);

  const speak = useCallback(
    (message) => {
      if (!message || !voiceEnabled) {
        return;
      }

      if (speakingRef.current) {
        console.log("VOICE BUSY");
        return;
      }

      if (message === lastSpokenRef.current) {
        console.log("SAME MESSAGE - SKIP");
        return;
      }

      clearSpeechTimers();

      const utteranceId = ++utteranceIdRef.current;
      speakingRef.current = true;
      lastSpokenRef.current = message;

      if (isNativeCapacitor) {
        speakingFallbackTimerRef.current = setTimeout(() => {
          if (utteranceIdRef.current === utteranceId) {
            speakingRef.current = false;
            speakingFallbackTimerRef.current = null;
            voiceTimerRef.current = setTimeout(() => {
              if (utteranceIdRef.current === utteranceId) {
                lastSpokenRef.current = "";
                voiceTimerRef.current = null;
              }
            }, 1000);
          }
        }, 3500);

        NativeTts.speak({
          text: message,
          lang: SPEECH_LANGUAGES[language] || "en-IN",
        }).catch((err) => {
          console.error("🔊 NATIVE TTS ERROR:", err);
          if (utteranceIdRef.current === utteranceId) {
            clearSpeechTimers();
            speakingRef.current = false;
            lastSpokenRef.current = "";
          }
        });
        return;
      }

      if (typeof window === "undefined" || !window.speechSynthesis) {
        console.error("Speech synthesis not supported");
        speakingRef.current = false;
        lastSpokenRef.current = "";
        return;
      }

      window.speechSynthesis.cancel();

      const utterance =
        new SpeechSynthesisUtterance(message);

      utterance.lang =
        SPEECH_LANGUAGES[language] || "en-IN";

      utterance.rate = 0.85;
      utterance.pitch = 1;
      utterance.volume = 1;

      speakingFallbackTimerRef.current = setTimeout(() => {
        if (utteranceIdRef.current === utteranceId) {
          speakingRef.current = false;
          speakingFallbackTimerRef.current = null;
        }
      }, 15000);

      utterance.onstart = () => {
        if (utteranceIdRef.current !== utteranceId) {
          return;
        }
        console.log("🔊 VOICE START:", message);
      };

      utterance.onend = () => {
        if (utteranceIdRef.current !== utteranceId) {
          return;
        }

        console.log("🔊 VOICE END");
        clearSpeechTimers();
        speakingRef.current = false;

        // Wait 1 second before next statement
        voiceTimerRef.current = setTimeout(() => {
          if (utteranceIdRef.current === utteranceId) {
            lastSpokenRef.current = "";
            voiceTimerRef.current = null;
            console.log("🔊 VOICE READY");
          }
        }, 1000);
      };

      utterance.onerror = (error) => {
        if (utteranceIdRef.current !== utteranceId) {
          return;
        }

        console.error("🔊 VOICE ERROR:", error);
        clearSpeechTimers();
        speakingRef.current = false;
        lastSpokenRef.current = "";
      };

      window.speechSynthesis.speak(utterance);
    },
    [language, voiceEnabled, clearSpeechTimers]
  );

  // =====================================================
  // START CAMERA
  // =====================================================

  const startCamera = useCallback(async () => {
    if (cameraStartingRef.current) {
      console.log("CAMERA ALREADY STARTING");
      return;
    }

    if (streamRef.current) {
      console.log("CAMERA ALREADY RUNNING");
      return;
    }

    try {
      cameraStartingRef.current = true;
      setCameraError("");

      console.log("================================");
      console.log("📷 STARTING MOBILE CAMERA");
      console.log("================================");

      if (isNativeCapacitor) {
        try {
          const perm = await VolumeShortcut.requestCameraPermission();
          if (perm && perm.granted === false) {
            throw new Error(
              "Camera permission denied. Please allow Camera in Android Settings."
            );
          }
        } catch (permErr) {
          if (permErr?.message?.includes("permission denied")) {
            throw permErr;
          }
          // Ignore if plugin method is unavailable and let getUserMedia prompt.
        }
      }

      if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        throw new Error(
          "Camera API not available"
        );
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: {
              ideal: "environment",
            },
            width: {
              ideal: 1280,
            },
            height: {
              ideal: 720,
            },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        return;
      }

      const video = videoRef.current;

      if (!video) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        throw new Error(
          "Video element not available"
        );
      }

      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          if (streamRef.current === stream) {
            streamRef.current = null;
            setCameraStarted(false);
          }
        };
      });

      streamRef.current = stream;

      console.log("✅ CAMERA PERMISSION GRANTED");
      console.log("✅ CAMERA STREAM READY");

      video.srcObject = stream;

      await video.play();

      console.log(
        "✅ VIDEO STARTED:",
        video.videoWidth,
        "x",
        video.videoHeight
      );

      setCameraStarted(true);

      console.log("================================");
      console.log("🤖 CAMERA READY");
      console.log("🤖 AI DETECTION WILL START");
      console.log("================================");
    } catch (error) {
      console.error(
        "❌ CAMERA ERROR:",
        error
      );

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          track.stop();
        });
        streamRef.current = null;
      }

      setCameraStarted(false);
      setCameraError(error?.message || "Unable to access camera");
    } finally {
      cameraStartingRef.current = false;
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.stop();
      });
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    utteranceIdRef.current += 1;
    clearSpeechTimers();
    speakingRef.current = false;
    lastSpokenRef.current = "";

    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    setCameraStarted(false);
    setObjects([]);
  }, [clearSpeechTimers]);

  // =====================================================
  // ANDROID VOLUME BUTTON SHORTCUTS (2x UP = ON, 2x DOWN = OFF)
  // =====================================================

  useEffect(() => {
    if (!isNativeCapacitor) {
      return;
    }

    let listenerHandle = null;
    let cancelled = false;

    const handleShortcutAction = (action) => {
      if (action === "turn_on") {
        setVoiceEnabled(true);
        setCameraError("");
        startCamera();
      } else if (action === "turn_off") {
        stopCamera();
      }
    };

    const syncAccessibilityStatus = async () => {
      try {
        const res = await VolumeShortcut.isAccessibilityEnabled();
        if (!cancelled) {
          setShortcutEnabled(Boolean(res?.enabled));
        }
      } catch {
        // Ignore if plugin is unavailable.
      }
    };

    const setupPlugin = async () => {
      await syncAccessibilityStatus();

      try {
        const pending = await VolumeShortcut.getPendingAction();
        if (!cancelled && pending?.action) {
          handleShortcutAction(pending.action);
        }
      } catch {
        // Ignore if plugin is unavailable.
      }

      try {
        listenerHandle = await VolumeShortcut.addListener(
          "volumeShortcut",
          (event) => {
            handleShortcutAction(event?.action);
          }
        );
      } catch {
        // Ignore if listener setup fails.
      }
    };

    setupPlugin();
    window.addEventListener("focus", syncAccessibilityStatus);

    return () => {
      cancelled = true;
      window.removeEventListener("focus", syncAccessibilityStatus);
      if (listenerHandle && typeof listenerHandle.remove === "function") {
        listenerHandle.remove();
      }
    };
  }, [startCamera, stopCamera]);

  const openShortcutSettings = async () => {
    if (!isNativeCapacitor) {
      return;
    }
    try {
      await VolumeShortcut.openAccessibilitySettings();
    } catch (error) {
      console.error("Failed to open accessibility settings:", error);
    }
  };

  // =====================================================
  // AUTOMATIC CAMERA START
  // =====================================================

  useEffect(() => {
    isMountedRef.current = true;
    console.log("🔥 LOOFER HOME LOADED");

    const timer = setTimeout(() => {
      startCamera();
    }, 500);

    return () => {
      isMountedRef.current = false;
      clearTimeout(timer);
    };
  }, [startCamera]);

  // =====================================================
  // PRELOAD OFFLINE MODEL
  // =====================================================

  useEffect(() => {
    if (detectionMode !== "offline") {
      return;
    }

    let cancelled = false;

    getOfflineSession()
      .then(() => {
        if (!cancelled) {
          setModelStatus("ready");
          setBackendError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setModelStatus("error");
          setBackendError(
            `Offline AI model failed to load: ${err?.message || "Unknown error"}`
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [detectionMode]);

  // =====================================================
  // DETECT FRAME (OFFLINE OR DJANGO)
  // =====================================================

  const sendFrame = useCallback(async () => {
    if (!cameraStarted) {
      return;
    }

    if (detectingRef.current) {
      console.log(
        "⏳ PREVIOUS DETECTION STILL RUNNING"
      );
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (!video || !canvas) {
      console.error(
        "VIDEO OR CANVAS NOT AVAILABLE"
      );
      return;
    }

    if (
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      console.log("⏳ VIDEO NOT READY");
      return;
    }

    detectingRef.current = true;

    if (detectionMode === "offline") {
      try {
        const detected = await detectObjectsOffline(video, language);
        if (!isMountedRef.current) {
          return;
        }
        setModelStatus("ready");
        setBackendError("");
        setObjects(detected);
      } catch (error) {
        console.error("❌ OFFLINE DETECTION ERROR:", error);
        if (isMountedRef.current) {
          setModelStatus("error");
          setBackendError(
            `Offline detection failed: ${error?.message || "Inference error"}`
          );
        }
      } finally {
        detectingRef.current = false;
      }
      return;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, 10000);

    try {
      const maxWidth = 640;
      const scale =
        video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);

      const context =
        canvas.getContext("2d");

      if (!context) {
        throw new Error(
          "Canvas context unavailable"
        );
      }

      context.drawImage(
        video,
        0,
        0,
        canvas.width,
        canvas.height
      );

      const blob =
        await new Promise((resolve) => {
          canvas.toBlob(
            resolve,
            "image/jpeg",
            0.70
          );
        });

      if (!blob) {
        throw new Error(
          "Image conversion failed"
        );
      }

      const url =
        `${apiUrl}/api/cam/mobile/?lang=${encodeURIComponent(language)}`;

      console.log(
        "📤 SENDING FRAME:",
        url
      );

      console.log(
        "📦 FRAME SIZE:",
        blob.size,
        "bytes"
      );

      const response =
        await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "image/jpeg",
          },
          body: blob,
          signal: controller.signal,
        });

      console.log(
        "📡 DJANGO STATUS:",
        response.status
      );

      const responseText =
        await response.text();

      console.log(
        "📥 DJANGO RESPONSE:",
        responseText
      );

      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status}: ${responseText}`
        );
      }

      let data;

      try {
        data = JSON.parse(
          responseText
        );
      } catch {
        throw new Error(
          "Django returned invalid JSON"
        );
      }

      if (!isMountedRef.current) {
        return;
      }

      setBackendError("");

      if (
        Array.isArray(data.objects)
      ) {
        console.log(
          "🎯 DETECTED OBJECTS:",
          data.objects
        );

        setObjects(data.objects);
      } else {
        console.log(
          "👀 NO OBJECTS"
        );

        setObjects([]);
      }
    } catch (error) {
      console.error(
        "❌ FRAME UPLOAD ERROR:",
        error
      );
      if (isMountedRef.current) {
        setBackendError(
          `Server unreachable (${apiUrl}): ${error?.message || "Connection failed"}`
        );
      }
    } finally {
      clearTimeout(timeoutId);
      detectingRef.current = false;
    }
  }, [cameraStarted, language, apiUrl, detectionMode]);

  // =====================================================
  // AUTOMATIC AI DETECTION
  // EVERY 1 SECOND
  // =====================================================

  useEffect(() => {
    if (!cameraStarted) {
      return;
    }

    console.log("================================");
    console.log("🤖 AI DETECTION STARTED");
    console.log("🤖 BACKEND:", apiUrl);
    console.log("🤖 INTERVAL: 1 SECOND");
    console.log("================================");

    // First detection immediately on next tick
    const initialTimer = setTimeout(() => {
      sendFrame();
    }, 0);

    const interval = setInterval(() => {
      sendFrame();
    }, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);

      console.log(
        "🤖 AI DETECTION STOPPED"
      );
    };
  }, [cameraStarted, apiUrl, sendFrame]);

  // =====================================================
  // FULL OBJECT VOICE
  // =====================================================

  useEffect(() => {
    if (!voiceEnabled) {
      return;
    }

    if (!objects.length) {
      return;
    }

    const messages = objects
      .map((item) => {
        if (item.message) {
          return item.message;
        }

        return `${item.object} detected ${
          item.position || "in front"
        }`;
      })
      .filter(Boolean);

    if (!messages.length) {
      return;
    }

    // Example:
    // "Person detected in front.
    //  Car detected on the left.
    //  Bottle detected on the right."

    const fullMessage =
      messages.join(". ");

    console.log(
      "🗣️ FULL VOICE:",
      fullMessage
    );

    speak(fullMessage);
  }, [
    objects,
    voiceEnabled,
    speak,
  ]);

  // =====================================================
  // LANGUAGE CHANGE
  // =====================================================

  useEffect(() => {
    utteranceIdRef.current += 1;
    lastSpokenRef.current = "";
    speakingRef.current = false;
    clearSpeechTimers();

    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    if (detectionMode === "offline") {
      return undefined;
    }

    let cancelled = false;

    const refreshLanguageMessages = async () => {
      try {
        const response = await fetch(
          `${apiUrl}/api/cam/status/?lang=${encodeURIComponent(language)}`
        );
        if (!response.ok || cancelled) {
          return;
        }
        const data = await response.json();
        if (!cancelled && Array.isArray(data.objects) && data.objects.length > 0) {
          setObjects(data.objects);
        }
      } catch {
        // Ignore transient status refresh errors; next frame will update.
      }
    };

    refreshLanguageMessages();

    return () => {
      cancelled = true;
    };
  }, [language, apiUrl, detectionMode, clearSpeechTimers]);

  const handleLanguageChange = (nextLanguage) => {
    setLanguage(nextLanguage);
    if (detectionMode === "offline") {
      setObjects((prev) =>
        prev.map((item) => ({
          ...item,
          message: translateObject(
            item.object,
            item.position || "front",
            nextLanguage
          ),
        }))
      );
    }
  };

  const handleModeChange = (nextMode) => {
    setDetectionMode(nextMode);
    setModelStatus(nextMode === "offline" ? "loading" : "idle");
    setBackendError("");
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage errors.
    }
  };

  const handleSaveApiUrl = (e) => {
    e.preventDefault();
    const normalized = normalizeApiUrl(apiInput);
    setApiUrl(normalized);
    setApiInput(normalized);
    setBackendError("");
    try {
      window.localStorage.setItem(API_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors.
    }
  };

  // =====================================================
  // VOICE TOGGLE
  // =====================================================

  const toggleVoice = () => {
    const newValue =
      !voiceEnabled;

    setVoiceEnabled(newValue);

    if (!newValue) {
      utteranceIdRef.current += 1;
      clearSpeechTimers();

      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }

      speakingRef.current = false;
      lastSpokenRef.current = "";
    }
  };

  // =====================================================
  // MANUAL SPEAK
  // =====================================================

  const speakObject = (item) => {
    const message =
      item.message ||
      `${item.object} detected ${
        item.position || "in front"
      }`;

    utteranceIdRef.current += 1;
    clearSpeechTimers();
    lastSpokenRef.current = "";
    speakingRef.current = false;

    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    speak(message);
  };

  // =====================================================
  // CLEANUP
  // =====================================================

  useEffect(() => {
    return () => {
      console.log(
        "🧹 CLEANING LOOFER"
      );

      if (streamRef.current) {
        streamRef.current
          .getTracks()
          .forEach((track) => {
            track.stop();
          });

        streamRef.current = null;
      }

      utteranceIdRef.current += 1;
      clearSpeechTimers();

      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [clearSpeechTimers]);

  // =====================================================
  // UI
  // =====================================================

  return (
    <div className="home">

      <header className="home-header">

        <div className="brand" style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <img
            src="/logo.png"
            alt="Loofer logo"
            style={{ width: "44px", height: "44px", borderRadius: "10px", objectFit: "cover" }}
          />
          <div>
            <h1>Loofer</h1>
            <p>AI Vision Assistant</p>
          </div>
        </div>

        <div className="controls">

          <div className="control-box">
            <span>📡 Mode</span>

            <select
              value={detectionMode}
              onChange={(e) => handleModeChange(e.target.value)}
            >
              <option value="offline">
                Offline (On-Device)
              </option>
              <option value="server">
                Server (LAN)
              </option>
            </select>
          </div>

          <div className="control-box">
            <span>🌐 Language</span>

            <select
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value)}
            >
              <option value="en">
                English
              </option>

              <option value="ta">
                தமிழ்
              </option>

              <option value="hi">
                हिन्दी
              </option>

              <option value="te">
                తెలుగు
              </option>

              <option value="ml">
                മലയാളം
              </option>

              <option value="kn">
                ಕನ್ನಡ
              </option>
            </select>
          </div>

          <button
            className={
              `voice-button ${
                voiceEnabled
                  ? "active"
                  : ""
              }`
            }
            onClick={toggleVoice}
          >
            🔊 Voice:
            {voiceEnabled
              ? " ON"
              : " OFF"}
          </button>

          {isNativeCapacitor && (
            <button
              className={`shortcut-button ${shortcutEnabled ? "enabled" : ""}`}
              onClick={openShortcutSettings}
            >
              {shortcutEnabled
                ? "🔘 Vol 2x Shortcut: ON"
                : "⚙️ Enable Vol 2x Shortcut"}
            </button>
          )}

        </div>
      </header>

      {/* CAMERA */}

      <section className="camera-card">

        <div className="card-title">

          <h2>
            📷 Mobile Camera
          </h2>

          <span className="live-badge">
            ● LIVE
          </span>

        </div>

        <div className="camera-box">

          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />

          <canvas
            ref={canvasRef}
            style={{
              display: "none",
            }}
          />

          {!cameraStarted && (
            <button
              onClick={startCamera}
              className="camera-start-button"
            >
              📷 Start Camera
            </button>
          )}

        </div>

        <div className="camera-status">

          <span
            className={`status-dot ${
              cameraStarted ? "" : "inactive"
            }`}
          />

          {cameraStarted
            ? "Camera Connected"
            : cameraError
              ? `Camera Error: ${cameraError}`
              : "Starting Camera..."}

        </div>

      </section>

      {/* DETECTION */}

      <section className="detection-card">

        <div className="card-title">

          <h2>
            🤖 Detected Objects
          </h2>

          <span className="object-count">
            {objects.length}
          </span>

        </div>

        {detectionMode === "server" && (isNativeCapacitor || backendError) && (
          <form className="server-config" onSubmit={handleSaveApiUrl}>
            <label htmlFor="api-url-input">Server URL</label>
            <input
              id="api-url-input"
              type="text"
              value={apiInput}
              onChange={(e) => setApiInput(e.target.value)}
              placeholder="http://192.168.206.104:8000"
            />
            <button type="submit">Save</button>
          </form>
        )}

        {detectionMode === "offline" && modelStatus === "loading" && (
          <div className="camera-status">
            ⏳ Loading offline AI model...
          </div>
        )}

        {backendError && (
          <div className="backend-error">
            ⚠️ {backendError}
          </div>
        )}

        {objects.length === 0 ? (

          <div className="no-object">

            <div className="empty-icon">
              👀
            </div>

            <p>
              No object detected
            </p>

          </div>

        ) : (

          <div className="object-list">

            {objects.map(
              (item, index) => (

                <div
                  className="object-item"
                  key={`${item.object}-${index}`}
                >

                  <div className="object-icon">
                    🤖
                  </div>

                  <div className="object-info">

                    <h3>
                      {item.object}
                    </h3>

                    <p>
                      📍 Position:{" "}
                      {item.position ||
                        "front"}
                    </p>

                    <p>
                      🗣️{" "}
                      {item.message ||
                        `${item.object} detected`}
                    </p>

                  </div>

                  <div className="object-actions">

                    <span className="confidence">
                      {item.confidence}%
                    </span>

                    <button
                      className="speak-button"
                      onClick={() =>
                        speakObject(item)
                      }
                    >
                      🔊
                    </button>

                  </div>

                </div>
              )
            )}

          </div>

        )}

      </section>

    </div>
  );
}

export default Home;