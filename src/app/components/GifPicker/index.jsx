"use client";

import { useEffect, useRef, useState } from "react";
import {
  fetchTrending,
  searchGifs,
  pickGifUrls,
  isKlipyConfigured,
} from "@/lib/klipy";

export default function GifPicker({ onSelect, darkMode = false }) {
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isKlipyConfigured()) return;

    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        setLoading(true);
        setError("");

        const request = query.trim()
          ? searchGifs(query.trim(), controller.signal)
          : fetchTrending(controller.signal);

        request
          .then((data) => {
            setGifs((data || []).map(pickGifUrls).filter((g) => g.preview && g.url));
          })
          .catch((err) => {
            if (err.name !== "AbortError") {
              setError("Failed to load GIFs. Try again.");
              setGifs([]);
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      query ? 350 : 0,
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div
      className={`absolute bottom-[calc(100%+12px)] right-0 z-20 w-[320px] max-w-[calc(100vw-32px)] rounded-2xl shadow-xl border border-solid overflow-hidden animate-fadeIn ${
        darkMode
          ? "bg-[#112822] border-[#1f4238] text-emerald-50"
          : "bg-white border-gray-100 text-gray-900"
      }`}
    >
      {/* Search */}
      <div
        className={`p-[8px_12px] border-b border-solid ${
          darkMode ? "border-[#1b3a31]" : "border-gray-100"
        }`}
      >
        <input
          ref={inputRef}
          placeholder="Search KLIPY..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`w-full block rounded-lg h-[34px] outline-none px-[12px] text-sm transition-colors ${
            darkMode
              ? "bg-[#0c1e19] text-emerald-50 placeholder-emerald-200/40 focus:ring-1 focus:ring-emerald-600/60"
              : "bg-gray-50 text-gray-900 focus:bg-white focus:ring-1 focus:ring-gray-200"
          }`}
        />
      </div>

      {/* Results */}
      <div className="p-[8px] h-[240px] overflow-y-auto [scrollbar-width:thin] relative">
        {!isKlipyConfigured() ? (
          <div className="h-full grid place-items-center text-center px-4">
            <p
              className={`text-xs leading-relaxed ${
                darkMode ? "text-emerald-200/70" : "text-gray-500"
              }`}
            >
              Add{" "}
              <code
                className={`px-1 py-[2px] rounded ${
                  darkMode ? "bg-[#0c1e19]" : "bg-gray-100"
                }`}
              >
                NEXT_PUBLIC_KLIPY_API_KEY
              </code>{" "}
              to{" "}
              <code
                className={`px-1 py-[2px] rounded ${
                  darkMode ? "bg-[#0c1e19]" : "bg-gray-100"
                }`}
              >
                .env.local
              </code>{" "}
              to enable GIFs. Get a free key at klipy.com/developers
            </p>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-2 gap-[8px]" aria-hidden>
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className={`h-[104px] rounded-lg animate-pulse ${
                  darkMode ? "bg-[#1a3a31]" : "bg-gray-100"
                }`}
              />
            ))}
          </div>
        ) : error ? (
          <div className="h-full grid place-items-center text-center px-4">
            <p className="text-xs text-red-500">{error}</p>
          </div>
        ) : gifs.length === 0 ? (
          <div className="h-full grid place-items-center text-center px-4">
            <p className="text-xs text-gray-400">No GIFs found</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-[8px]">
            {gifs.map((gif) => (
              <button
                key={gif.id}
                type="button"
                title={gif.title}
                onClick={() => onSelect(gif.url)}
                className="cursor-pointer group"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={gif.preview}
                  alt={gif.title || "GIF"}
                  loading="lazy"
                  className="w-full h-[104px] object-cover rounded-lg group-hover:opacity-80 transition-opacity"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        className={`px-[12px] py-[4px] border-t border-solid flex items-center justify-end ${
          darkMode ? "border-[#1b3a31]" : "border-gray-100"
        }`}
      >
        <span
          className={`text-[10px] ${
            darkMode ? "text-emerald-200/40" : "text-gray-300"
          }`}
        >
          Powered by KLIPY
        </span>
      </div>
    </div>
  );
}
