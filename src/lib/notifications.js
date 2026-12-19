const STORAGE_KEY = "vchat-notifications-enabled";
const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "https://vchat-backend-71gj.onrender.com";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToPush() {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    getPermissionState() !== "granted"
  ) {
    return null;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let subscription = await reg.pushManager.getSubscription();

    if (!subscription) {
      const res = await fetch(`${BACKEND_URL}/vapid-public-key`);
      if (!res.ok) return null;
      const { publicKey } = await res.json();
      if (!publicKey) return null;

      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    await fetch(`${BACKEND_URL}/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(subscription),
    });

    return subscription;
  } catch {
    return null;
  }
}

export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  return navigator.serviceWorker
    .register("/sw.js")
    .catch(() => null);
}

export function getPermissionState() {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestNotificationPermission() {
  if (getPermissionState() === "unsupported") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;

  const result = await Notification.requestPermission();
  await registerServiceWorker();
  return result;
}

export function isNotificationEnabled() {
  if (typeof window === "undefined") return false;
  return (
    localStorage.getItem(STORAGE_KEY) === "true" &&
    getPermissionState() === "granted"
  );
}

export function setNotificationEnabled(enabled) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, enabled ? "true" : "false");
}

export async function showNotification(title, options = {}) {
  if (getPermissionState() !== "granted" || !isNotificationEnabled()) return;

  const payload = {
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    tag: "vchat-message",
    renotify: true,
    ...options,
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.active) {
        await reg.showNotification(title, payload);
        return;
      }
    }
  } catch {
    // fall through to constructor
  }

  try {
    new Notification(title, payload);
  } catch {
    // ignore if Notification constructor is unsupported (e.g. mobile browsers)
  }
}
