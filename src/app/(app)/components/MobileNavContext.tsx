'use client'

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

type MobileNavContextValue = {
  // モバイル(md未満)のオーバーレイ式ドロワーの開閉
  isOpen: boolean;
  toggle: () => void;
  close: () => void;
  // PC(md以上)のアイコンのみレール: ボタンで押して固定展開("ピン留め")
  pinned: boolean;
  togglePinned: () => void;
  // PC: マウスを近づけている間だけ一時的に展開する(ピン留めとは独立)
  hovering: boolean;
  setHovering: (v: boolean) => void;
};

const MobileNavContext = createContext<MobileNavContextValue | null>(null);

const PINNED_KEY = 'learnflow_sidebar_pinned_v1';

export function MobileNavProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [pinned, setPinnedState] = useState(false);
  const [hovering, setHovering] = useState(false);

  // ピン留め状態はPCでリロードしても保持されるようlocalStorageに保存する
  useEffect(() => {
    try {
      setPinnedState(window.localStorage.getItem(PINNED_KEY) === '1');
    } catch {
      // localStorageが使えない環境では無視する
    }
  }, []);

  // toggle・close は描画ごとに作り直さない。Sidebar は「close が変わったら閉じる」effect を持つので、
  // 毎回新しい関数を渡すと、メニューを開いた直後の再描画で close() が呼ばれて閉じてしまっていた。
  const toggle = useCallback(() => setIsOpen(v => !v), []);
  const close = useCallback(() => setIsOpen(false), []);

  const togglePinned = () => {
    setPinnedState(v => {
      const next = !v;
      try {
        window.localStorage.setItem(PINNED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
    // 重要なバグ修正: hoveringをクリアせずにいると、トグルボタンの真下は
    // レール領域と隣接しているためマウスがそこに乗ったままhovering=trueで
    // 固まり、ピン留めを解除してもexpanded(=pinned||hovering)がhoveringの
    // せいでtrueのままになり「押しても展開されっぱなし」に見えていた。
    setHovering(false);
  };

  return (
    <MobileNavContext.Provider
      value={{
        isOpen,
        toggle,
        close,
        pinned,
        togglePinned,
        hovering,
        setHovering,
      }}
    >
      {children}
    </MobileNavContext.Provider>
  );
}

export function useMobileNav() {
  const ctx = useContext(MobileNavContext);
  if (!ctx) throw new Error('useMobileNav must be used within MobileNavProvider');
  return ctx;
}
