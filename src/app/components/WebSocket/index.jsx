"use client";

import { useEffect, useRef, useState } from "react";
import socket from "@/lib/socket";
import EmojiPicker from "@/app/components/EmojiPicker";
import GifPicker from "@/app/components/GifPicker";
import {
  registerServiceWorker,
  requestNotificationPermission,
  isNotificationEnabled,
  setNotificationEnabled,
  showNotification,
  subscribeToPush,
} from "@/lib/notifications";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";

const REACTION_PREFIX = "reaction:";
const REPLY_PREFIX = "reply:";
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const GIF_PREFIX = "gif:";
const IMG_PREFIX = "img:";

const isGifMessage = (text) =>
  typeof text === "string" && text.startsWith(GIF_PREFIX);

const getGifUrl = (text) => text.slice(GIF_PREFIX.length);

const isImageMessage = (text) =>
  typeof text === "string" && text.startsWith(IMG_PREFIX);

const getImageUrl = (text) => text.slice(IMG_PREFIX.length);

// Compresses an HTMLImageElement or HTMLVideoElement onto a canvas as JPEG
const renderToCompressedDataUrl = (source, srcWidth, srcHeight, maxDim = 1024, quality = 0.78) => {
  const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", quality);
};

const compressImageFile = (file, maxDim = 1024, quality = 0.78) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          resolve(renderToCompressedDataUrl(img, img.naturalWidth, img.naturalHeight, maxDim, quality));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

// Zero-width space — keeps the message id invisible if ever rendered raw
const MSG_ID_SEP = "\u200b";

const makeMsgId = () => Math.random().toString(36).slice(2, 10);

// Splits "text\u200bid" payloads coming from the backend
const parseIncoming = (raw) => {
  if (typeof raw !== "string") return { text: raw ?? "", msgId: null };

  const sep = raw.lastIndexOf(MSG_ID_SEP);
  if (sep > -1) {
    const maybeId = raw.slice(sep + 1);
    if (/^[a-z0-9]{6,12}$/i.test(maybeId)) {
      return { text: raw.slice(0, sep), msgId: maybeId };
    }
  }
  return { text: raw, msgId: null };
};

// Shortened preview of a quoted message for reply metadata / chips
const makeQuoteSnippet = (text) => {
  if (isGifMessage(text)) return "GIF";
  if (isImageMessage(text)) return "📷 Photo";
  const clean = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 80 ? `${clean.slice(0, 77)}...` : clean;
};

// Builds "reply:<url-encoded-meta>:<reply text>" payloads
const buildReplyPayload = (replyMeta, text) =>
  `${REPLY_PREFIX}${encodeURIComponent(JSON.stringify(replyMeta))}:${text}`;

// Parses the meta portion back out of a reply payload
const parseReplyPayload = (text) => {
  const rest = text.slice(REPLY_PREFIX.length);
  const sepIdx = rest.indexOf(":");

  if (sepIdx === -1) return null;

  try {
    const meta = JSON.parse(decodeURIComponent(rest.slice(0, sepIdx)));
    if (!meta || !meta.t) return null;
    return {
      targetId: meta.t,
      quoteUser: meta.u || "",
      quoteSnippet: meta.s || "",
      text: rest.slice(sepIdx + 1),
    };
  } catch {
    return null;
  }
};

export default function WebSocket() {
  const [username, setUsername] = useState("");
  const [joined, setJoined] = useState(false);

  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState(false);

  const [open, setOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [activeUsers, setActiveUsers] = useState([]);

  useEffect(() => {
    setOpen(true);
    setDarkMode(localStorage.getItem("vchat-theme") === "dark");
  }, []);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      localStorage.setItem("vchat-theme", next ? "dark" : "light");
      return next;
    });
  };
  const [showEmoji, setShowEmoji] = useState(false);
  const [showGif, setShowGif] = useState(false);
  const [notificationsOn, setNotificationsOn] = useState(false);
  const [showActiveList, setShowActiveList] = useState(false);
  const ref = useRef(null);
  const emojiWrapRef = useRef(null);
  const gifWrapRef = useRef(null);
  const activeListRef = useRef(null);
  const notificationsRef = useRef(false);
  const seenSentRef = useRef(new Set());
  const chatContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [capturedPhoto, setCapturedPhoto] = useState("");
  const [facingMode, setFacingMode] = useState("user");
  const [previewImage, setPreviewImage] = useState("");

  const [reactionFor, setReactionFor] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [typingUsers, setTypingUsers] = useState([]);
  const typingTimeoutRef = useRef(null);
  const remoteTypingTimersRef = useRef({});
  const joinedRef = useRef(false);
  const usernameRef = useRef("");

  useEffect(() => {
    joinedRef.current = joined;
    usernameRef.current = username;
  }, [joined, username]);

  const stopTyping = () => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    socket.emit("typing", { user: usernameRef.current, isTyping: false });
  };

  const handleInput = (e) => {
    const val = e.target.value;
    ref.current.style.height = "auto";
    ref.current.style.height = ref.current.scrollHeight + "px";
    setMessage(val);

    if (!val.trim()) {
      stopTyping();
      return;
    }

    socket.emit("typing", { user: usernameRef.current, isTyping: true });
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit("typing", { user: usernameRef.current, isTyping: false });
    }, 4000);
  };

  console.log("message", messages);

  // ✅ Listen for messages from backend
  useEffect(() => {
    registerServiceWorker().then(() => {
      const enabled = isNotificationEnabled();
      notificationsRef.current = enabled;
      setNotificationsOn(enabled);
      if (enabled) subscribeToPush();
    });

    socket.on("connect", () => {
      if (joinedRef.current && usernameRef.current.trim()) {
        socket.emit("join", usernameRef.current.trim());
      }
    });

    socket.on("receiveMessage", (data) => {
      // ✅ Reaction updates — merge into the target message (by id) instead
      // of appending. Targets by id so every client stays in sync even when
      // their local message lists have different lengths/order.
      if (
        typeof data.text === "string" &&
        data.text.startsWith(REACTION_PREFIX)
      ) {
        const rest = data.text.slice(REACTION_PREFIX.length);
        const sepIdx = rest.indexOf(":");

        if (sepIdx > -1 && data.user) {
          const targetId = rest.slice(0, sepIdx);
          const emoji = rest.slice(sepIdx + 1);

          if (targetId && emoji) {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.msgId !== targetId || msg.user === "Server") return msg;

                const reactions = { ...(msg.reactions || {}) };
                const users = reactions[emoji] ? [...reactions[emoji]] : [];
                const has = users.includes(data.user);

                if (has) {
                  users.splice(users.indexOf(data.user), 1);
                } else {
                  users.push(data.user);
                }

                if (users.length > 0) {
                  reactions[emoji] = users;
                } else {
                  delete reactions[emoji];
                }

                return { ...msg, reactions };
              }),
            );
          }
        }
        return;
      }

      const { text: rawText, msgId } = parseIncoming(data.text);

      let text = rawText;
      let replyTo = null;

      if (typeof rawText === "string" && rawText.startsWith(REPLY_PREFIX)) {
        const parsedReply = parseReplyPayload(rawText);
        if (parsedReply) {
          text = parsedReply.text;
          replyTo = {
            id: parsedReply.targetId,
            user: parsedReply.quoteUser,
            snippet: parsedReply.quoteSnippet,
          };
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          ...data,
          text,
          msgId,
          replyTo,
          reactions: {},
          delivered: false,
          seenBy: [],
        },
      ]);

      if (data.user) {
        setTypingUsers((prev) => prev.filter((u) => u !== data.user));
      }

      if (msgId && data.id !== socket.id) {
        socket.emit("messageDelivered", { msgId });
      }

      if (
        (document.hidden || !document.hasFocus()) &&
        data.user &&
        text &&
        data.id !== socket.id
      ) {
        showNotification(`New message from ${data.user}`, {
          body: isGifMessage(text)
            ? "Sent a GIF"
            : isImageMessage(text)
              ? "Sent a photo"
              : text,
        });
      }
    });

    socket.on("serverMessage", (msg) => {
      setMessages((prev) => [...prev, { user: "Server", text: msg }]);
    });

    socket.on("userJoined", ({ user } = {}) => {
      if ((document.hidden || !document.hasFocus()) && user) {
        showNotification("User joined", {
          body: `${user} joined the chat`,
          tag: "vchat-join",
        });
      }
    });

    socket.on("activeUsers", (users) => {
      setActiveUsers(Array.isArray(users) ? users : []);
    });

    socket.on("userTyping", ({ user, isTyping } = {}) => {
      if (!user || user === usernameRef.current.trim()) return;
      if (remoteTypingTimersRef.current[user]) {
        clearTimeout(remoteTypingTimersRef.current[user]);
        delete remoteTypingTimersRef.current[user];
      }
      if (isTyping) {
        setTypingUsers((prev) => (prev.includes(user) ? prev : [...prev, user]));
        remoteTypingTimersRef.current[user] = setTimeout(() => {
          setTypingUsers((prev) => prev.filter((u) => u !== user));
          delete remoteTypingTimersRef.current[user];
        }, 6000);
      } else {
        setTypingUsers((prev) => prev.filter((u) => u !== user));
      }
    });

    socket.on("messageDelivered", ({ msgId } = {}) => {
      if (!msgId) return;
      setMessages((prev) =>
        prev.map((m) => (m.msgId === msgId ? { ...m, delivered: true } : m)),
      );
    });

    socket.on("messageSeen", ({ msgId, user } = {}) => {
      if (!msgId || !user) return;
      setMessages((prev) =>
        prev.map((m) => {
          if (m.msgId !== msgId) return m;
          const seenBy = m.seenBy || [];
          if (seenBy.includes(user)) return { ...m, delivered: true };
          return { ...m, delivered: true, seenBy: [...seenBy, user] };
        }),
      );
    });

    return () => {
      socket.off("connect");
      socket.off("receiveMessage");
      socket.off("serverMessage");
      socket.off("userJoined");
      socket.off("activeUsers");
      socket.off("userTyping");
      socket.off("messageDelivered");
      socket.off("messageSeen");
    };
  }, []);

  const scrollToBottom = (behavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior, block: "end" });
  };

  const handleChatScroll = () => {
    const el = chatContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 160;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom);
  };

  // ✅ Auto-scroll to bottom on new messages when near bottom or when user sends a message
  useEffect(() => {
    const lastMsg = messages[messages.length - 1];
    if (isNearBottomRef.current || lastMsg?.id === socket.id) {
      requestAnimationFrame(() => scrollToBottom("smooth"));
    }
  }, [messages.length, typingUsers.length]);

  // ✅ Mark incoming messages as seen when user is joined & viewing the chat
  useEffect(() => {
    if (!joined) return;

    const markVisibleMessagesSeen = () => {
      if (document.hidden || !document.hasFocus()) return;
      for (const msg of messages) {
        if (
          msg.msgId &&
          msg.user !== "Server" &&
          msg.id !== socket.id &&
          !seenSentRef.current.has(msg.msgId)
        ) {
          seenSentRef.current.add(msg.msgId);
          socket.emit("messageSeen", { msgId: msg.msgId });
        }
      }
    };

    markVisibleMessagesSeen();
    window.addEventListener("focus", markVisibleMessagesSeen);
    document.addEventListener("visibilitychange", markVisibleMessagesSeen);
    return () => {
      window.removeEventListener("focus", markVisibleMessagesSeen);
      document.removeEventListener("visibilitychange", markVisibleMessagesSeen);
    };
  }, [messages, joined]);

  // ✅ Close pickers & active list on outside click / Escape
  useEffect(() => {
    if (!showEmoji && !showGif && !showActiveList) return;

    const onPointerDown = (e) => {
      if (emojiWrapRef.current && !emojiWrapRef.current.contains(e.target)) {
        setShowEmoji(false);
      }
      if (gifWrapRef.current && !gifWrapRef.current.contains(e.target)) {
        setShowGif(false);
      }
      if (activeListRef.current && !activeListRef.current.contains(e.target)) {
        setShowActiveList(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setShowEmoji(false);
        setShowGif(false);
        setShowActiveList(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showEmoji, showGif, showActiveList]);

  // ✅ Join chat
  const joinChat = () => {
    if (username.trim() === "") {
      setError(true);
    } else {
      socket.emit("join", username);
      setJoined(true);
      setOpen(false);
      setError(false);
    }
  };

  const handleUsernameKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      joinChat();
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Escape" && replyingTo) {
      setReplyingTo(null);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // ✅ Begin replying to a message
  const startReply = (msg) => {
    if (!msg?.msgId || msg.user === "Server") return;
    setReplyingTo({
      msgId: msg.msgId,
      user: msg.user,
      snippet: makeQuoteSnippet(msg.text),
    });
    ref.current?.focus();
  };

  // ✅ Send reaction (toggle via broadcast, targeted by message id)
  const toggleReaction = (msg, emoji) => {
    if (!msg?.msgId) return;
    socket.emit("chatMessage", `${REACTION_PREFIX}${msg.msgId}:${emoji}`);
    setReactionFor(null);
  };

  // ✅ Close reaction tray on outside click / Escape
  useEffect(() => {
    if (reactionFor === null) return;

    const onPointerDown = (e) => {
      if (
        !(e.target instanceof Element) ||
        !e.target.closest("[data-reaction-popover]")
      ) {
        setReactionFor(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setReactionFor(null);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [reactionFor]);

  // ✅ Send message
  const sendMessage = () => {
    if (message.trim() === "") return;

    let payload = message;
    if (replyingTo?.msgId) {
      payload = buildReplyPayload(
        {
          t: replyingTo.msgId,
          u: replyingTo.user,
          s: replyingTo.snippet,
        },
        message,
      );
    }

    socket.emit("chatMessage", `${payload}${MSG_ID_SEP}${makeMsgId()}`);
    stopTyping();
    setMessage("");
    setReplyingTo(null);

    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.style.height = ref.current.scrollHeight + "px";
    }
  };

  // ✅ Send GIF
  const sendGif = (url) => {
    socket.emit(
      "chatMessage",
      `${GIF_PREFIX}${url}${MSG_ID_SEP}${makeMsgId()}`,
    );
    stopTyping();
    setShowGif(false);
    setReplyingTo(null);
  };

  // ✅ Send compressed photo over Socket.IO
  const sendPhotoDataUrl = (dataUrl) => {
    if (!dataUrl) return;
    socket.emit(
      "chatMessage",
      `${IMG_PREFIX}${dataUrl}${MSG_ID_SEP}${makeMsgId()}`,
    );
    stopTyping();
    setReplyingTo(null);
  };

  const handlePhotoFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      sendPhotoDataUrl(compressed);
    } catch {
      // ignore unreadable image
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const startCamera = async (mode = facingMode) => {
    stopCamera();
    setCameraError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setCameraError("Camera is not supported in this browser (HTTPS required).");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError("Unable to access camera. Check camera permissions.");
    }
  };

  useEffect(() => {
    if (!cameraOpen || capturedPhoto) {
      stopCamera();
      return;
    }
    startCamera(facingMode);
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOpen, facingMode, capturedPhoto]);

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const dataUrl = renderToCompressedDataUrl(
      video,
      video.videoWidth,
      video.videoHeight,
    );
    setCapturedPhoto(dataUrl);
  };

  const closeCameraModal = () => {
    stopCamera();
    setCameraOpen(false);
    setCapturedPhoto("");
    setCameraError("");
  };

  // ✅ Insert emoji at cursor position
  const insertEmoji = (emoji) => {
    const el = ref.current;
    if (!el) {
      setMessage((m) => m + emoji);
      return;
    }

    const start = el.selectionStart ?? message.length;
    const end = el.selectionEnd ?? message.length;
    setMessage(message.slice(0, start) + emoji + message.slice(end));

    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + emoji.length;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    });
  };

  // ✅ Toggle push notifications
  const toggleNotifications = async () => {
    if (notificationsOn) {
      setNotificationEnabled(false);
      setNotificationsOn(false);
      notificationsRef.current = false;
      return;
    }

    const permission = await requestNotificationPermission();
    if (permission === "granted") {
      setNotificationEnabled(true);
      setNotificationsOn(true);
      notificationsRef.current = true;
      subscribeToPush();
      showNotification("Push notifications enabled", {
        body: "You'll be notified when new messages arrive.",
        tag: "vchat-test",
      });
    }
  };

  return (
    <>
      <header
        className={`px-[16px] md:px-[40px] border-b border-solid h-[54px] flex items-center justify-between backdrop-blur-md transition-colors sticky top-0 z-30 ${
          darkMode
            ? "bg-[#0f241e]/95 border-[#1b3a31] text-emerald-50"
            : "bg-white/90 border-gray-100 text-gray-900"
        }`}
      >
        <a
          href=""
          className="font-bold flex items-center gap-[6px] text-md leading-none"
        >
          <span className="p-[6px] rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-xs">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="size-4"
            >
              <path
                fillRule="evenodd"
                d="M12 2.25c-2.429 0-4.817.178-7.152.521C2.87 3.061 1.5 4.795 1.5 6.741v6.018c0 1.946 1.37 3.68 3.348 3.97.877.129 1.761.234 2.652.316V21a.75.75 0 0 0 1.28.53l4.184-4.183a.39.39 0 0 1 .266-.112c2.006-.05 3.982-.22 5.922-.506 1.978-.29 3.348-2.023 3.348-3.97V6.741c0-1.947-1.37-3.68-3.348-3.97A49.145 49.145 0 0 0 12 2.25ZM8.25 8.625a1.125 1.125 0 1 0 0 2.25 1.125 1.125 0 0 0 0-2.25Zm2.625 1.125a1.125 1.125 0 1 1 2.25 0 1.125 1.125 0 0 1-2.25 0Zm4.875-1.125a1.125 1.125 0 1 0 0 2.25 1.125 1.125 0 0 0 0 2.25Z"
                clipRule="evenodd"
              />
            </svg>
          </span>
          <span className="tracking-tight text-[15px]">Vchat</span>
          {typingUsers.length > 0 && (
            <span className="ml-[6px] text-[11px] font-medium text-emerald-500 animate-pulse">
              {typingUsers.length === 1
                ? `${typingUsers[0]} is typing...`
                : `${typingUsers.length} typing...`}
            </span>
          )}
        </a>

        <div className="flex items-center gap-[8px]">
          {/* Active users status + dropdown */}
          <div ref={activeListRef} className="relative">
            <button
              type="button"
              onClick={() => setShowActiveList((v) => !v)}
              title={
                activeUsers.length > 0
                  ? `Active: ${activeUsers.join(", ")}`
                  : "No active users"
              }
              className={`flex items-center gap-[6px] px-[10px] py-[5px] rounded-full text-xs font-medium cursor-pointer transition-colors ${
                darkMode
                  ? "bg-[#16332b] text-emerald-100 hover:bg-[#1d4238] border border-solid border-[#234d41]"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              <span className="w-[8px] h-[8px] rounded-full bg-green-500 animate-pulse" />
              <span>{activeUsers.length} online</span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className={`size-3.5 transition-transform ${showActiveList ? "rotate-180" : ""}`}
              >
                <path
                  fillRule="evenodd"
                  d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                  clipRule="evenodd"
                />
              </svg>
            </button>

            {showActiveList && (
              <div
                className={`absolute right-0 mt-[8px] w-[220px] rounded-xl shadow-lg border border-solid z-30 py-[6px] animate-fadeIn ${
                  darkMode
                    ? "bg-[#112822] border-[#1f4238] text-emerald-50"
                    : "bg-white border-gray-100 text-gray-800"
                }`}
              >
                <div
                  className={`px-[12px] py-[6px] text-[11px] font-semibold uppercase tracking-wider border-b border-solid ${
                    darkMode
                      ? "border-[#1b3a31] text-emerald-300/60"
                      : "border-gray-100 text-gray-500"
                  }`}
                >
                  Active Users ({activeUsers.length})
                </div>
                {activeUsers.length === 0 ? (
                  <p
                    className={`px-[12px] py-[10px] text-xs ${
                      darkMode ? "text-emerald-200/60" : "text-gray-500"
                    }`}
                  >
                    No one is online yet
                  </p>
                ) : (
                  <ul className="max-h-[220px] overflow-auto [scrollbar-width:thin] py-[4px]">
                    {activeUsers.map((u) => (
                      <li
                        key={u}
                        className={`flex items-center gap-[8px] px-[12px] py-[6px] text-xs ${
                          darkMode ? "hover:bg-[#1a3a31]" : "hover:bg-gray-50"
                        }`}
                      >
                        <span className="relative w-[22px] h-[22px] rounded-full bg-emerald-700 text-white font-bold grid place-items-center text-[10px] shrink-0">
                          {u.charAt(0).toUpperCase()}
                          <span className="absolute -bottom-[1px] -right-[1px] w-[7px] h-[7px] rounded-full bg-green-400 ring-2 ring-white" />
                        </span>
                        <span className="truncate font-medium">{u}</span>
                        {u === username && (
                          <span
                            className={`ml-auto text-[10px] px-[5px] py-[1px] rounded ${
                              darkMode
                                ? "bg-[#1a3a31] text-emerald-200/80"
                                : "bg-gray-100 text-gray-500"
                            }`}
                          >
                            You
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Dark / Light mode toggle */}
          <button
            type="button"
            title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            onClick={toggleDarkMode}
            className={`flex items-center gap-[4px] px-[10px] py-[5px] rounded-full text-xs font-medium cursor-pointer transition-colors ${
              darkMode
                ? "text-amber-300 bg-[#16332b] hover:bg-[#1d4238] border border-solid border-[#234d41]"
                : "text-gray-700 bg-gray-100 hover:bg-gray-200"
            }`}
          >
            {darkMode ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="size-5"
              >
                <path d="M12 2.25a.75.75 0 0 1 .75.75v2.25a.75.75 0 0 1-1.5 0V3a.75.75 0 0 1 .75-.75ZM7.5 12a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM18.894 6.166a.75.75 0 0 0-1.06-1.06l-1.591 1.59a.75.75 0 1 0 1.06 1.061l1.591-1.59ZM21.75 12a.75.75 0 0 1-.75.75h-2.25a.75.75 0 0 1 0-1.5H21a.75.75 0 0 1 .75.75ZM17.834 18.894a.75.75 0 0 0 1.06-1.06l-1.59-1.591a.75.75 0 1 0-1.061 1.06l1.59 1.591ZM12 18a.75.75 0 0 1 .75.75V21a.75.75 0 0 1-1.5 0v-2.25A.75.75 0 0 1 12 18ZM7.758 17.303a.75.75 0 0 0-1.061-1.06l-1.591 1.59a.75.75 0 0 0 1.06 1.061l1.591-1.59ZM6 12a.75.75 0 0 1-.75.75H3a.75.75 0 0 1 0-1.5h2.25A.75.75 0 0 1 6 12ZM6.697 7.757a.75.75 0 0 0 1.06-1.06l-1.59-1.591a.75.75 0 0 0-1.061 1.06l1.59 1.591Z" />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="size-5"
              >
                <path
                  fillRule="evenodd"
                  d="M9.528 1.718a.75.75 0 0 1 .162.819A8.97 8.97 0 0 0 9 6a9 9 0 0 0 9 9 8.97 8.97 0 0 0 3.463-.69.75.75 0 0 1 .981.98 10.503 10.503 0 0 1-9.694 6.46c-5.799 0-10.5-4.7-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 0 1 .818.162Z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </button>

          {/* Push notification toggle */}
          <button
          type="button"
          title={
            notificationsOn
              ? "Notifications on — click to mute"
              : "Enable push notifications"
          }
          onClick={toggleNotifications}
          className={`relative p-[6px] rounded-full cursor-pointer transition-colors ${
            notificationsOn
              ? darkMode
                ? "text-emerald-400 bg-[#16332b] hover:bg-[#1d4238] border border-solid border-[#234d41]"
                : "text-green-600 bg-green-50 hover:bg-green-100"
              : darkMode
                ? "text-emerald-200/50 bg-[#16332b] hover:bg-[#1d4238] border border-solid border-[#234d41]"
                : "text-gray-400 bg-gray-100 hover:bg-gray-200"
          }`}
        >
          {notificationsOn ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="size-5"
            >
              <path
                fillRule="evenodd"
                d="M5.25 9c0-3.728 3.022-6.75 6.75-6.75S18.75 5.272 18.75 9c0 2.152.282 4.184.78 5.997.11.4.17.79.186 1.168.04.944-.494 1.72-1.276 2.126-.153.079-.315.146-.485.201a35.99 35.99 0 0 1-2.09.083l-.013.006a3.75 3.75 0 0 1-6.955.013l-.012-.007a35.99 35.99 0 0 1-2.09-.083 3.86 3.86 0 0 1-.485-.2c-.782-.407-1.316-1.183-1.276-2.127.015-.377.075-.768.185-1.168A23.836 23.836 0 0 0 5.25 9Zm5.973 10.49a2.25 2.25 0 0 0 3.982 1.732 32.921 32.921 0 0 1-3.982-1.731Z"
                clipRule="evenodd"
              />
            </svg>
          ) : (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="size-5"
            >
              <path d="M3.53 2.47a.75.75 0 0 0-1.06 1.06l18 18a.75.75 0 1 0 1.06-1.06l-18-18ZM20.57 16.334c.11.4.17.79.186 1.168L7.32 4.066A6.734 6.734 0 0 1 12 2.25c3.728 0 6.75 3.022 6.75 6.75 0 2.152.282 4.184.78 5.997.107.39.174.77.203 1.134l-.163-.297ZM4.184 14.997A23.836 23.836 0 0 0 5.25 9c0-.51.057-1.007.164-1.485l11.117 11.117a35.99 35.99 0 0 1-1.596.068l-.013.006a3.75 3.75 0 0 1-6.955.013l-.012-.007a35.99 35.99 0 0 1-2.09-.083 3.86 3.86 0 0 1-.485-.2c-.782-.407-1.316-1.183-1.276-2.127.015-.377.075-.768.185-1.168Zm4.039 5.493a2.25 2.25 0 0 0 3.982 1.732 32.921 32.921 0 0 1-3.982-1.731Z" />
            </svg>
          )}
          {notificationsOn && (
            <span className="absolute top-[2px] right-[2px] w-[8px] h-[8px] bg-green-500 rounded-full ring-2 ring-white" />
          )}
        </button>
        </div>
      </header>

      {/* Chat messages */}
      <div
        className={`relative flex flex-col h-[calc(100dvh-54px)] transition-colors overflow-hidden ${
          darkMode
            ? "bg-[#0a1915] text-emerald-50"
            : "bg-slate-50/80 text-gray-900"
        }`}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 bg-[url('/img/chat-bg.png')] bg-repeat bg-[length:220px] ${
            darkMode ? "opacity-25 brightness-150" : "opacity-80"
          }`}
        />
        <div className="w-full flex flex-col grow relative z-10 h-full min-h-0">
          <div
            ref={chatContainerRef}
            onScroll={handleChatScroll}
            className="grow rounded px-[14px] pt-[16px] pb-[20px] md:px-[40px] [scrollbar-width:thin] overflow-auto"
          >
            {messages.length === 0 && (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-4 animate-fadeIn">
                <div
                  className={`w-[52px] h-[52px] rounded-2xl grid place-items-center mb-[12px] shadow-xs ${
                    darkMode
                      ? "bg-[#112822] border border-[#1f4238] text-emerald-400"
                      : "bg-white border border-gray-100 text-emerald-600"
                  }`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-6"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                </div>
                <p
                  className={`text-sm font-semibold ${
                    darkMode ? "text-emerald-50" : "text-gray-700"
                  }`}
                >
                  No messages yet
                </p>
                <p
                  className={`text-xs mt-[4px] ${
                    darkMode ? "text-emerald-200/60" : "text-gray-500"
                  }`}
                >
                  Say hello or send a GIF to start the conversation!
                </p>
              </div>
            )}
            {messages.map((msg, index) => {
              console.log(
                "msg.id === socket.id",
                msg.id === socket.id,
                msg.id,
                socket.id,
              );
              const isMe = msg.id === socket.id;
              const isGif = isGifMessage(msg.text);
              const isImage = isImageMessage(msg.text);

              // ✅ Server/System message
              if (msg.user === "Server") {
                return (
                  <p
                    key={index}
                    className={`text-center text-xs italic px-3 py-1 rounded-full w-fit mx-auto animate-fadeIn my-[16px] ${
                      darkMode
                        ? "text-emerald-200/80 bg-[#112822]/90 border border-solid border-[#1f4238]"
                        : "text-gray-500 bg-gray-100"
                    }`}
                  >
                    {msg.text}
                  </p>
                );
              }

              // ✅ Normal chat message
              const reactions = msg.reactions || {};
              const hasReactions = Object.keys(reactions).length > 0;

              return (
                <div
                  key={index}
                  className={`relative flex items-start gap-[8px] max-w-[82%] sm:max-w-[65%] ${
                    isMe ? "ms-auto flex-row-reverse mb-[8px]" : "me-auto mb-[14px]"
                  }`}
                >
                  {/* Avatar */}
                  <span
                    className={`w-[28px] h-[28px] min-w-[28px] text-xs leading-none font-bold text-white bg-gradient-to-br from-slate-600 to-slate-800 grid place-items-center rounded-full shadow-xs ${isMe ? "hidden" : "block mt-[18px]"}`}
                  >
                    {msg.user?.charAt(0).toUpperCase()}
                  </span>

                  <div className="flex flex-col min-w-0">
                    {!isMe && msg.user && (
                      <span
                        className={`text-[11px] font-semibold mb-[3px] px-[2px] ${
                          darkMode ? "text-gray-400" : "text-gray-500"
                        }`}
                      >
                        {msg.user}
                      </span>
                    )}
                    {/* Bubble + reaction trigger */}
                    <div className="flex items-center gap-[4px] group min-w-0">
                      {isMe ? (
                        <>
                          {/* Reply trigger */}
                          <button
                            type="button"
                            title="Reply"
                            onClick={() => startReply(msg)}
                            className="shrink-0 p-[2px] rounded-full cursor-pointer text-gray-400 opacity-40 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-70 hover:!opacity-100 hover:bg-gray-100 transition-all"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-4"
                            >
                              <polyline points="9 14 4 9 9 4" />
                              <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            data-reaction-popover
                            title="React"
                            onClick={() =>
                              setReactionFor(
                                reactionFor === index ? null : index,
                              )
                            }
                            className="shrink-0 p-[2px] rounded-full cursor-pointer text-gray-400 opacity-40 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-70 hover:!opacity-100 hover:bg-gray-100 transition-all"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-4"
                            >
                              <circle cx="12" cy="12" r="9" />
                              <path d="M8.5 14.5s1.2 1.8 3.5 1.8 3.5-1.8 3.5-1.8" />
                              <line x1="9" y1="9.5" x2="9.01" y2="9.5" />
                              <line x1="15" y1="9.5" x2="15.01" y2="9.5" />
                            </svg>
                          </button>
                        </>
                      ) : (
                        ""
                      )}

                      {isGif ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={getGifUrl(msg.text)}
                          alt="GIF"
                          onLoad={() => {
                            if (isNearBottomRef.current) scrollToBottom("smooth");
                          }}
                          className={`rounded-lg max-h-[220px] w-auto animate-fadeIn ${
                            isMe
                              ? "rounded-[8px_0_8px_8px]"
                              : "rounded-[0px_8px_8px_8px]"
                          }`}
                        />
                      ) : isImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={getImageUrl(msg.text)}
                          alt="Shared photo"
                          onClick={() => setPreviewImage(getImageUrl(msg.text))}
                          onLoad={() => {
                            if (isNearBottomRef.current) scrollToBottom("smooth");
                          }}
                          className={`rounded-2xl max-h-[260px] max-w-[260px] sm:max-w-[320px] object-cover cursor-pointer shadow-xs animate-fadeIn hover:opacity-95 transition-opacity ${
                            isMe ? "rounded-tr-xs" : "rounded-tl-xs"
                          }`}
                        />
                      ) : (
                        <div
                          className={`px-[14px] py-[8px] text-sm break-words shadow-xs leading-relaxed ${
                            isMe
                              ? darkMode
                                ? "bg-gradient-to-br from-emerald-600 to-teal-700 text-white rounded-2xl rounded-tr-xs"
                                : "bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-2xl rounded-tr-xs"
                              : darkMode
                                ? "bg-[#163129] text-emerald-50 border border-solid border-[#21473c] rounded-2xl rounded-tl-xs"
                                : "bg-white text-gray-900 border border-solid border-gray-100 rounded-2xl rounded-tl-xs"
                          }`}
                        >
                          {msg.replyTo && (
                            <div
                              className={`border-l-[3px] border-solid pl-[8px] py-[3px] my-[4px] rounded-r text-xs ${
                                isMe
                                  ? "border-white/60 bg-black/15 text-white/90"
                                  : darkMode
                                    ? "border-emerald-400 bg-[#0d201a] text-emerald-100/85"
                                    : "border-emerald-500 bg-gray-50 text-gray-600"
                              }`}
                            >
                              <span className="block font-semibold leading-snug">
                                {msg.replyTo.user}
                              </span>
                              <span className="block opacity-85 truncate max-w-[240px]">
                                {msg.replyTo.snippet}
                              </span>
                            </div>
                          )}
                          {msg.text}
                        </div>
                      )}

                      {!isMe ? (
                        <>
                          {/* Reply trigger */}
                          <button
                            type="button"
                            title="Reply"
                            onClick={() => startReply(msg)}
                            className="shrink-0 p-[2px] rounded-full cursor-pointer text-gray-400 opacity-40 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-70 hover:!opacity-100 hover:bg-gray-100 transition-all"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-4"
                            >
                              <polyline points="9 14 4 9 9 4" />
                              <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            data-reaction-popover
                            title="React"
                            onClick={() =>
                              setReactionFor(
                                reactionFor === index ? null : index,
                              )
                            }
                            className="shrink-0 p-[2px] rounded-full cursor-pointer text-gray-400 opacity-40 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-70 hover:!opacity-100 hover:bg-gray-100 transition-all"
                          >
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-4"
                            >
                              <circle cx="12" cy="12" r="9" />
                              <path d="M8.5 14.5s1.2 1.8 3.5 1.8 3.5-1.8 3.5-1.8" />
                              <line x1="9" y1="9.5" x2="9.01" y2="9.5" />
                              <line x1="15" y1="9.5" x2="15.01" y2="9.5" />
                            </svg>
                          </button>
                        </>
                      ) : (
                        ""
                      )}
                    </div>

                    {/* Delivery ticks & Seen by */}
                    {isMe && (
                      <div className="flex items-center justify-end gap-[5px] mt-[3px] text-[10px] leading-none">
                        {msg.seenBy?.length > 0 && (
                          <span
                            title={`Seen by ${msg.seenBy.join(", ")}`}
                            className={
                              darkMode ? "text-gray-400" : "text-gray-500"
                            }
                          >
                            Seen by{" "}
                            {msg.seenBy.length > 2
                              ? `${msg.seenBy.slice(0, 2).join(", ")} +${msg.seenBy.length - 2}`
                              : msg.seenBy.join(", ")}
                          </span>
                        )}
                        <span
                          title={
                            msg.seenBy?.length > 0
                              ? `Seen by ${msg.seenBy.join(", ")}`
                              : msg.delivered
                                ? "Delivered"
                                : "Sent"
                          }
                          className={`inline-flex items-center ${
                            msg.seenBy?.length > 0
                              ? "text-sky-500"
                              : darkMode
                                ? "text-gray-400"
                                : "text-gray-400"
                          }`}
                        >
                          {msg.delivered || msg.seenBy?.length > 0 ? (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-3.5"
                            >
                              <path d="M18 6 7 17l-5-5" />
                              <path d="m22 10-7.5 7.5L13 16" />
                            </svg>
                          ) : (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-3.5"
                            >
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          )}
                        </span>
                      </div>
                    )}

                    {/* Reaction chips */}
                    {hasReactions && (
                      <div
                        className={`flex flex-wrap gap-[4px] mt-[4px] ${
                          isMe ? "justify-end" : ""
                        }`}
                      >
                        {Object.entries(reactions).map(([emoji, users]) => (
                          <button
                            key={emoji}
                            type="button"
                            title={users.join(", ")}
                            onClick={() => toggleReaction(msg, emoji)}
                            className={`text-xs leading-none px-[6px] py-[3px] rounded-full cursor-pointer border border-solid transition-colors ${
                              users.includes(username)
                                ? darkMode
                                  ? "bg-emerald-900/80 border-emerald-600 text-emerald-100"
                                  : "bg-blue-50 border-blue-300"
                                : darkMode
                                  ? "bg-[#112822] border-[#1f4238] text-emerald-100 hover:bg-[#1a3a31]"
                                  : "bg-white border-gray-200 hover:bg-gray-50"
                            }`}
                          >
                            {emoji}
                            {users.length > 1 && ` ${users.length}`}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Reaction tray */}
                    {reactionFor === index && (
                      <div
                        data-reaction-popover
                        className={`absolute z-20 bottom-full mb-[6px] flex items-center gap-[2px] shadow-lg border border-solid rounded-full p-[4px_8px] animate-fadeIn ${
                          darkMode
                            ? "bg-[#112822] border-[#1f4238]"
                            : "bg-white border-gray-100"
                        } ${isMe ? "right-6" : "left-6"}`}
                      >
                        {QUICK_REACTIONS.map((emoji) => {
                          const mine = reactions[emoji]?.includes(username);
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => toggleReaction(msg, emoji)}
                              className={`text-lg leading-none p-[4px] rounded-full cursor-pointer transition-transform hover:scale-125 ${
                                mine
                                  ? darkMode
                                    ? "bg-emerald-800/80 scale-110"
                                    : "bg-blue-50 scale-110"
                                  : darkMode
                                    ? "hover:bg-[#1a3a31]"
                                    : "hover:bg-gray-100"
                              }`}
                            >
                              {emoji}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {showScrollDown && (
            <button
              type="button"
              title="Scroll to latest"
              onClick={() => scrollToBottom("smooth")}
              className={`absolute bottom-[86px] right-[24px] z-20 p-[8px] rounded-full shadow-md border border-solid cursor-pointer transition-all animate-fadeIn ${
                darkMode
                  ? "bg-[#112822] border-[#1f4238] text-emerald-100 hover:bg-[#1a3a31]"
                  : "bg-white border-gray-200 text-gray-700 hover:bg-gray-50"
              }`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-4"
              >
                <path d="M12 5v14" />
                <path d="m19 12-7 7-7-7" />
              </svg>
            </button>
          )}

          {/* Input */}
          <div className="px-[12px] sm:px-[16px] pb-[14px] pt-[6px] w-full max-w-3xl mx-auto">
            {/* Reply preview */}
            {replyingTo && (
              <div
                className={`mx-auto mb-[6px] shadow-sm rounded-2xl px-[12px] py-[8px] flex items-center gap-[8px] w-full md:max-w-[calc(100%-56px)] animate-fadeIn ${
                  darkMode
                    ? "bg-[#112822] border border-solid border-[#1f4238] text-emerald-50"
                    : "bg-white"
                }`}
              >
                <div
                  className={`flex-1 min-w-0 border-l-[3px] border-solid pl-[10px] ${
                    darkMode ? "border-emerald-500" : "border-gray-300"
                  }`}
                >
                  <p
                    className={`text-xs font-semibold leading-snug ${
                      darkMode ? "text-emerald-200" : "text-gray-700"
                    }`}
                  >
                    Replying to {replyingTo.user}
                  </p>
                  <p
                    className={`text-xs truncate ${
                      darkMode ? "text-emerald-200/70" : "text-gray-500"
                    }`}
                  >
                    {replyingTo.snippet}
                  </p>
                </div>
                <button
                  type="button"
                  title="Cancel reply"
                  onClick={() => setReplyingTo(null)}
                  className={`shrink-0 p-[4px] rounded-full cursor-pointer transition-colors ${
                    darkMode
                      ? "text-emerald-200/70 hover:bg-[#1a3a31] hover:text-emerald-50"
                      : "text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                  }`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-4"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            )}

            {typingUsers.length > 0 && (
              <div
                className={`inline-flex items-center gap-[8px] text-xs px-[12px] py-[6px] mb-[6px] rounded-full shadow-xs animate-fadeIn ${
                  darkMode
                    ? "bg-[#112822] text-emerald-100 border border-solid border-[#1f4238]"
                    : "bg-white text-gray-600 border border-solid border-gray-100"
                }`}
              >
                <span className="flex items-center gap-[3px]">
                  <span className="w-[5px] h-[5px] rounded-full bg-current animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-[5px] h-[5px] rounded-full bg-current animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-[5px] h-[5px] rounded-full bg-current animate-bounce" />
                </span>
                <span className="italic">
                  {typingUsers.length === 1
                    ? `${typingUsers[0]} is typing...`
                    : `${typingUsers.join(", ")} are typing...`}
                </span>
              </div>
            )}
            <div
              className={`mx-auto shadow-sm rounded-4xl flex items-center gap-[8px] w-full p-[4px_16px] transition-colors ${
                darkMode
                  ? "bg-[#112822] border border-solid border-[#1f4238]"
                  : "bg-white border border-solid border-gray-100"
              }`}
            >
              {/* Emoji picker */}
              <div ref={emojiWrapRef} className="relative flex items-center">
                <button
                  type="button"
                  title="Emoji"
                  onClick={() => {
                    setShowEmoji((v) => !v);
                    setShowGif(false);
                  }}
                  className={`p-[6px] rounded-full cursor-pointer grid place-items-center transition-colors ${
                    showEmoji
                      ? "bg-yellow-100 text-yellow-600"
                      : darkMode
                        ? "bg-[#193830] hover:bg-[#214a40] text-emerald-200"
                        : "bg-gray-100 hover:bg-gray-200 text-gray-500"
                  }`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-5"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8.5 14.5s1.2 1.8 3.5 1.8 3.5-1.8 3.5-1.8" />
                    <line x1="9" y1="9.5" x2="9.01" y2="9.5" />
                    <line x1="15" y1="9.5" x2="15.01" y2="9.5" />
                  </svg>
                </button>

                {showEmoji && (
                  <EmojiPicker onSelect={insertEmoji} darkMode={darkMode} />
                )}
              </div>
              <textarea
                ref={ref}
                rows={1}
                placeholder="Type a message..."
                value={message}
                onKeyDown={handleKeyDown}
                onChange={handleInput}
                className={`px-[16px] min-h-[40px] max-h-[100px] resize-none outline-none overflow-auto 
  [scrollbar-width:thin] block w-full text-sm py-[10px] bg-transparent 
  ${darkMode ? "text-emerald-50 placeholder-emerald-200/40" : "text-gray-900 placeholder-gray-400"}
  ${!message ? "!h-[40px]" : "leading-normal"}`}
              />

              {/* Hidden photo input */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoFileChange}
                className="hidden"
              />

              {/* Photo upload */}
              <button
                type="button"
                title="Share photo"
                onClick={() => fileInputRef.current?.click()}
                className={`p-[6px] rounded-full cursor-pointer grid place-items-center transition-colors ${
                  darkMode
                    ? "bg-[#193830] hover:bg-[#214a40] text-emerald-200"
                    : "bg-gray-100 hover:bg-gray-200 text-gray-500"
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-5"
                >
                  <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                  <circle cx="9" cy="9" r="2" />
                  <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
                </svg>
              </button>

              {/* Webcam photo capture */}
              <button
                type="button"
                title="Take photo with camera"
                onClick={() => {
                  setCapturedPhoto("");
                  setCameraOpen(true);
                }}
                className={`p-[6px] rounded-full cursor-pointer grid place-items-center transition-colors ${
                  darkMode
                    ? "bg-[#193830] hover:bg-[#214a40] text-emerald-200"
                    : "bg-gray-100 hover:bg-gray-200 text-gray-500"
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-5"
                >
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
              </button>

              {/* GIF picker */}
              <div ref={gifWrapRef} className="relative flex items-center">
                <button
                  type="button"
                  title="GIF"
                  onClick={() => {
                    setShowGif((v) => !v);
                    setShowEmoji(false);
                  }}
                  className={`p-[6px] rounded-full cursor-pointer grid place-items-center text-[10px] font-extrabold tracking-tight transition-colors ${
                    showGif
                      ? "bg-purple-100 text-purple-600"
                      : darkMode
                        ? "bg-[#193830] hover:bg-[#214a40] text-emerald-200"
                        : "bg-gray-100 hover:bg-gray-200 text-gray-500"
                  }`}
                >
                  GIF
                </button>

                {showGif && <GifPicker onSelect={sendGif} darkMode={darkMode} />}
              </div>

              <button
                onClick={sendMessage}
                disabled={!message.trim()}
                className={`p-[9px] rounded-full grid place-items-center transition-all ${
                  message.trim()
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer shadow-xs"
                    : darkMode
                      ? "bg-[#193830] text-emerald-200/40 opacity-60 cursor-not-allowed"
                      : "bg-gray-100 text-gray-400 opacity-60 cursor-not-allowed"
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="size-6"
                >
                  <path d="M3.478 2.404a.75.75 0 0 0-.926.941l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.404Z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      <Dialog
        open={open}
        onClose={(value) => {
          if (joined) setOpen(value);
        }}
        className="relative z-10"
      >
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-gray-500/75 transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
        />

        <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
          <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
            <DialogPanel
              transition
              className={`relative transform overflow-hidden rounded-lg text-left shadow-xl transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in sm:my-8 w-full sm:max-w-lg data-closed:sm:translate-y-0 data-closed:sm:scale-95 ${
                darkMode
                  ? "bg-[#112822] border border-solid border-[#1f4238] text-emerald-50"
                  : "bg-white text-gray-900"
              }`}
            >
              <div
                className={`px-4 pt-5 pb-4 sm:p-6 sm:pb-4 ${
                  darkMode ? "bg-[#112822]" : "bg-white"
                }`}
              >
                <div className="sm:flex sm:items-start">
                  <div className="mt-3 w-full text-center sm:mt-0 sm:text-left">
                    <DialogTitle
                      as="h3"
                      className={`text-base font-semibold ${
                        darkMode ? "text-emerald-50" : "text-gray-900"
                      }`}
                    >
                      Join Chat
                    </DialogTitle>
                    <div className="mt-2">
                      <input
                        data-autofocus
                        placeholder="Enter your name..."
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        onKeyDown={handleUsernameKeyDown}
                        className={`${error && !username.trim() ? "border-red-400" : darkMode ? "border-[#1f4238]" : "border-gray-100"} ${
                          darkMode
                            ? "bg-[#0a1915] text-emerald-50 placeholder-emerald-200/40"
                            : "bg-white text-gray-900"
                        } border border-solid w-full block rounded h-[40px] outline-none px-[16px] text-sm`}
                      />
                      {error && !username.trim() && (
                        <p className="text-xs text-red-500 mt-[6px]">
                          Please enter your name to join
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div
                className={`bg-[url('/img/chat-bg.png')] bg-repeat bg-[length:200px] px-4 py-3 sm:flex sm:flex-row-reverse sm:px-6 border-t border-solid ${
                  darkMode
                    ? "bg-[#0a1915] border-[#1b3a31]"
                    : "bg-amber-50/10 border-gray-100"
                }`}
              >
                <button
                  type="button"
                  onClick={() => joinChat()}
                  className={`mt-3 outline-none inline-flex w-full justify-center cursor-pointer rounded-md px-[32px] py-2 text-sm font-medium shadow-xs transition-all duration-200 sm:mt-0 sm:w-auto ${
                    darkMode
                      ? "bg-emerald-600 text-white hover:bg-emerald-500"
                      : "bg-white text-gray-900 inset-ring inset-ring-gray-300 hover:text-white hover:bg-gray-950 hover:inset-ring-gray-950"
                  } ${username ? "opacity-100" : "opacity-80"}`}
                >
                  Join
                </button>
              </div>
            </DialogPanel>
          </div>
        </div>
      </Dialog>

      {/* Webcam Capture Dialog */}
      <Dialog
        open={cameraOpen}
        onClose={closeCameraModal}
        className="relative z-40"
      >
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity data-closed:opacity-0"
        />
        <div className="fixed inset-0 z-40 w-screen overflow-y-auto">
          <div className="flex min-h-full items-center justify-center p-4">
            <DialogPanel
              className={`w-full max-w-md rounded-2xl overflow-hidden shadow-2xl border border-solid ${
                darkMode
                  ? "bg-[#112822] border-[#1f4238] text-emerald-50"
                  : "bg-white border-gray-100 text-gray-900"
              }`}
            >
              <div
                className={`px-4 py-3 flex items-center justify-between border-b border-solid ${
                  darkMode ? "border-[#1b3a31]" : "border-gray-100"
                }`}
              >
                <DialogTitle className="text-sm font-semibold">
                  Take a Photo
                </DialogTitle>
                <div className="flex items-center gap-[8px]">
                  {!capturedPhoto && !cameraError && (
                    <button
                      type="button"
                      title="Switch camera"
                      onClick={() =>
                        setFacingMode((m) =>
                          m === "user" ? "environment" : "user",
                        )
                      }
                      className={`text-xs px-[10px] py-[4px] rounded-full cursor-pointer transition-colors ${
                        darkMode
                          ? "bg-[#193830] hover:bg-[#214a40] text-emerald-100"
                          : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                      }`}
                    >
                      Flip
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={closeCameraModal}
                    className={`p-[4px] rounded-full cursor-pointer ${
                      darkMode ? "hover:bg-[#193830]" : "hover:bg-gray-100"
                    }`}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="p-4">
                {cameraError ? (
                  <div className="h-[240px] grid place-items-center text-center px-4">
                    <p className="text-xs text-red-400">{cameraError}</p>
                  </div>
                ) : capturedPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={capturedPhoto}
                    alt="Captured preview"
                    className="w-full max-h-[340px] object-cover rounded-xl"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-[340px] object-cover rounded-xl bg-black"
                  />
                )}
              </div>

              <div
                className={`px-4 py-3 flex items-center justify-end gap-[8px] border-t border-solid ${
                  darkMode ? "border-[#1b3a31]" : "border-gray-100"
                }`}
              >
                {capturedPhoto ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setCapturedPhoto("")}
                      className={`px-4 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                        darkMode
                          ? "bg-[#193830] hover:bg-[#214a40] text-emerald-100"
                          : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                      }`}
                    >
                      Retake
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendPhotoDataUrl(capturedPhoto);
                        closeCameraModal();
                      }}
                      className="px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                    >
                      Send Photo
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(cameraError)}
                    onClick={captureFromCamera}
                    className="px-5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                  >
                    Capture
                  </button>
                )}
              </div>
            </DialogPanel>
          </div>
        </div>
      </Dialog>

      {/* Photo Lightbox Preview */}
      <Dialog
        open={Boolean(previewImage)}
        onClose={() => setPreviewImage("")}
        className="relative z-50"
      >
        <DialogBackdrop className="fixed inset-0 bg-black/85 backdrop-blur-xs" />
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setPreviewImage("")}
        >
          {previewImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={previewImage}
              alt="Full photo"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[90dvh] rounded-xl shadow-2xl object-contain"
            />
          )}
        </div>
      </Dialog>
    </>
  );
}
