"use client";

import { useState } from "react";

const CATEGORIES = [
  {
    name: "Smileys",
    icon: "😀",
    emojis: [
      "😀","😃","😄","😁","😆","😅","😂","🤣","🙂","🙃","😉","😊",
      "😇","🥰","😍","🤩","😘","😗","😚","😙","😋","😛","😜","🤪",
      "😝","🤗","🤭","🤫","🤔","😐","😑","😏","😒","🙄","😬","😴",
      "😷","🤒","🤕","🤢","🥵","🥶","😵","🤯","🤠","🥳","😎","🤓",
      "😕","😖","😢","😭","😤","😠","😡","🤬","😱","😨","🥺","🤧",
    ],
  },
  {
    name: "Gestures",
    icon: "👍",
    emojis: [
      "👋","🤚","✋","🖖","👌","🤌","🤏","✌️","🤞","🤟","🤘","🤙",
      "👈","👉","👆","👇","☝️","👍","👎","✊","👊","🤛","🤜","👏",
      "🙌","👐","🤲","🤝","🙏","💪","🦾","✍️","💅","👀","🧠","🦷",
    ],
  },
  {
    name: "Hearts",
    icon: "❤️",
    emojis: [
      "❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕",
      "💞","💓","💗","💖","💘","💝","💟","💌","💋","😻","💐","🌹",
    ],
  },
  {
    name: "Animals",
    icon: "🐻",
    emojis: [
      "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮",
      "🐷","🐸","🐵","🙈","🙉","🙊","🐔","🐧","🐦","🐤","🦆","🦅",
      "🦉","🦇","🐺","🐗","🐴","🦄","🐝","🦋","🐢","🐍","🐙","🦈",
    ],
  },
  {
    name: "Food",
    icon: "🍔",
    emojis: [
      "🍎","🍐","🍊","🍋","🍌","🍉","🍇","🍓","🫐","🍒","🍑","🥭",
      "🍍","🥥","🥝","🍅","🥑","🍆","🥔","🥕","🌽","🌶️","🥒","🥬",
      "🍄","🥜","🍞","🍔","🍟","🍕","🌭","🌮","🌯","🥗","🍝","🍜",
      "🍣","🍩","🍪","🎂","🍰","🧁","🍫","🍿","☕","🍵","🧋","🍺",
    ],
  },
  {
    name: "Activities",
    icon: "⚽",
    emojis: [
      "⚽","🏀","🏈","⚾","🎾","🏐","🏉","🎱","🏓","🏸","🥅","🎯",
      "🎮","🎲","🎸","🎹","🎤","🎧","🎬","🎨","🏆","🥇","🎉","🎊",
      "🚴","🏊","🏖️","🎡","🎢","🎭","🎪","🎰",
    ],
  },
  {
    name: "Objects",
    icon: "💡",
    emojis: [
      "💻","🖥️","📱","⌚","💡","🔔","📷","🔑","💰","💎","🎁","🔥",
      "⭐","🌟","✨","⚡","☀️","🌙","🌈","☁️","❄️","💧","🌊","✅",
      "❌","❓","❗","⏰","💤","💯","✔️","➕","➖","⚠️","🚫","🔴",
      "🟢","🟡","🔵","🏠","🚗","✈️","🚀","🌍","📌","📎","📚","📝",
    ],
  },
];

export default function EmojiPicker({ onSelect, darkMode = false }) {
  const [activeCategory, setActiveCategory] = useState(0);

  return (
    <div
      className={`absolute bottom-[calc(100%+12px)] left-0 z-20 w-[320px] max-w-[calc(100vw-32px)] rounded-2xl shadow-xl border border-solid overflow-hidden animate-fadeIn ${
        darkMode
          ? "bg-[#112822] border-[#1f4238] text-emerald-50"
          : "bg-white border-gray-100 text-gray-900"
      }`}
    >
      <div
        className={`flex items-center gap-[2px] p-[8px_12px] border-b border-solid ${
          darkMode ? "border-[#1b3a31]" : "border-gray-100"
        }`}
      >
        {CATEGORIES.map((cat, i) => (
          <button
            key={cat.name}
            type="button"
            title={cat.name}
            onClick={() => setActiveCategory(i)}
            className={`text-lg leading-none p-[6px] rounded-lg cursor-pointer transition-colors ${
              activeCategory === i
                ? darkMode
                  ? "bg-[#1a3a31] scale-110"
                  : "bg-gray-100 scale-110"
                : darkMode
                  ? "opacity-60 hover:bg-[#1a3a31]/60"
                  : "opacity-60 hover:bg-gray-50"
            }`}
          >
            {cat.icon}
          </button>
        ))}
      </div>

      <div className="p-[8px] h-[240px] overflow-y-auto [scrollbar-width:thin]">
        <div className="grid grid-cols-8">
          {CATEGORIES[activeCategory].emojis.map((emoji, i) => (
            <button
              key={`${emoji}-${i}`}
              type="button"
              onClick={() => onSelect(emoji)}
              className="text-xl leading-none p-[4px] rounded-lg cursor-pointer hover:bg-gray-100 transition-colors grid place-items-center"
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
