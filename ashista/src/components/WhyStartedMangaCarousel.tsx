import React, { useState, useRef } from 'react';

interface MangaSlide {
  id: string;
  label: string;
  shortLabel: string;
  title: string;
  src: string;
  alt: string;
}

const SLIDES: MangaSlide[] = [
  {
    id: 'cover',
    label: '表紙',
    shortLabel: '表紙',
    title: 'アシスタ大垣を始めた理由（全9話）',
    src: '/images/why-started-manga/slide-01.png',
    alt: 'アシスタ大垣を始めた理由 全9話 表紙（代表 大橋真人）',
  },
  {
    id: 'ep1',
    label: '第1話',
    shortLabel: '①',
    title: 'なぜ、この仕事を始めたのか — きっかけは家族でした',
    src: '/images/why-started-manga/slide-02.png',
    alt: 'アシスタ大垣① なぜ、この仕事を始めたのか（きっかけは家族でした）',
  },
  {
    id: 'ep2',
    label: '第2話',
    shortLabel: '②',
    title: '祖父母のサポートは、母たちがしていた',
    src: '/images/why-started-manga/slide-03.png',
    alt: 'アシスタ大垣② 祖父母の暮らしのサポートは母たちが担っていた（買い物も病院もずっと家族で支えた）',
  },
  {
    id: 'ep3',
    label: '第3話',
    shortLabel: '③',
    title: '母たちは、融通の効く仕事だった',
    src: '/images/why-started-manga/slide-04.png',
    alt: 'アシスタ大垣③ 母たちは融通の効く仕事で時間を調整できたから続けられた',
  },
  {
    id: 'ep4',
    label: '第4話',
    shortLabel: '④',
    title: '定時の仕事をしながらでは、無理',
    src: '/images/why-started-manga/slide-05.png',
    alt: 'アシスタ大垣④ 定時の仕事をしながら平日の病院付き添いや突発的な用事に対応するのは無理だと知った',
  },
  {
    id: 'ep5',
    label: '第5話',
    shortLabel: '⑤',
    title: '必要なのは、日常の付き添いと手助け',
    src: '/images/why-started-manga/slide-06.png',
    alt: 'アシスタ大垣⑤ 必要なのは買い物の付き添い、病院の付き添い、電球交換や庭仕事など日常のちょっとしたこと',
  },
  {
    id: 'ep6',
    label: '第6話',
    shortLabel: '⑥',
    title: '介護保険では、できないことが多かった',
    src: '/images/why-started-manga/slide-07.png',
    alt: 'アシスタ大垣⑥ 介護保険の対象外が多く、制度の外側にある困りごとがたくさん残っていた',
  },
  {
    id: 'ep7',
    label: '第7話',
    shortLabel: '⑦',
    title: '同じように困っている人が、たくさんいるはず',
    src: '/images/why-started-manga/slide-08.png',
    alt: 'アシスタ大垣⑦ 独居でも同居でも家族だけで全部は難しい、同じように困っている人がたくさんいるはず',
  },
  {
    id: 'ep8',
    label: '第8話',
    shortLabel: '⑧',
    title: 'ないなら、自分で作ろう',
    src: '/images/why-started-manga/slide-09.png',
    alt: 'アシスタ大垣⑧ 家族の代わりに動ける存在を自分で作ろうと大垣でアシスタ大垣を始めた',
  },
  {
    id: 'ep9',
    label: '第9話',
    shortLabel: '⑨',
    title: '大垣で、暮らしの困りごとを支えます',
    src: '/images/why-started-manga/slide-10.png',
    alt: 'アシスタ大垣⑨ 買い物・病院の付き添いから暮らしの困りごと全般までご家族の負担を軽くします',
  },
];

export default function WhyStartedMangaCarousel() {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const total = SLIDES.length;
  const current = SLIDES[currentIndex];

  const goPrev = () => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : total - 1));
  };

  const goNext = () => {
    setCurrentIndex((prev) => (prev < total - 1 ? prev + 1 : 0));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = touchStartX.current - endX;
    touchStartX.current = null;
    if (Math.abs(diff) < 40) return;
    if (diff > 0) {
      goNext();
    } else {
      goPrev();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs sm:text-sm font-bold text-warm-700 tabular-nums">
          Instagram連載漫画（全9話）：
          <span className="text-ashista-700 ml-1">
            {current.label}（{currentIndex + 1} / {total}）
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="px-3 py-1.5 rounded-lg border border-warm-300 bg-white hover:bg-warm-100 text-xs font-bold text-warm-800 transition-colors whitespace-nowrap"
        >
          {showAll ? 'カルーセル表示に戻る' : '全話まとめて表示する'}
        </button>
      </div>

      {!showAll ? (
        <div
          className="outline-none"
          tabIndex={0}
          onKeyDown={handleKeyDown}
          aria-label="アシスタ大垣を始めた理由 漫画カルーセル"
        >
          <div className="relative max-w-[380px] mx-auto">
            <div
              className="relative overflow-hidden rounded-3xl border border-warm-200 bg-warm-50 shadow-md select-none"
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              <img
                src={current.src}
                alt={current.alt}
                referrerPolicy="no-referrer"
                className="w-full h-auto block"
              />
            </div>

            <button
              type="button"
              onClick={goPrev}
              aria-label="前のページを見る"
              className="absolute left-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/95 hover:bg-white border border-warm-300 text-warm-900 shadow-md flex items-center justify-center font-extrabold text-lg transition-transform active:scale-95"
            >
              ←
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="次のページを見る"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/95 hover:bg-white border border-warm-300 text-warm-900 shadow-md flex items-center justify-center font-extrabold text-lg transition-transform active:scale-95"
            >
              →
            </button>
          </div>

          <p className="text-center text-xs sm:text-sm font-bold text-warm-800 mt-3">
            {current.title}
          </p>

          <div
            className="mt-3 flex flex-wrap items-center justify-center gap-1.5"
            role="tablist"
            aria-label="漫画のページ選択"
          >
            {SLIDES.map((slide, idx) => {
              const isActive = idx === currentIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setCurrentIndex(idx)}
                  className={`min-w-[36px] h-9 px-2.5 rounded-lg text-xs font-extrabold transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-ashista-500 text-white shadow-sm'
                      : 'bg-warm-100 text-warm-800 hover:bg-warm-200'
                  }`}
                >
                  {slide.shortLabel}
                </button>
              );
            })}
          </div>
          <p className="text-center text-[11px] text-warm-600 mt-2">
            左右の矢印またはスワイプで読み進められます
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {SLIDES.map((slide, idx) => (
            <div
              key={slide.id}
              className="rounded-2xl border border-warm-200 bg-warm-50 overflow-hidden shadow-sm flex flex-col"
            >
              <img
                src={slide.src}
                alt={slide.alt}
                loading={idx < 2 ? 'eager' : 'lazy'}
                referrerPolicy="no-referrer"
                className="w-full h-auto block"
              />
              <div className="px-3 py-2 text-xs font-bold text-warm-800 bg-white border-t border-warm-200">
                {slide.label}：{slide.title}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
