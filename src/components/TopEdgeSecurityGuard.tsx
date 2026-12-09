import React, { useEffect, useState } from 'react';

interface TopEdgeSecurityGuardProps {
  className?: string;
  showWarningNotice?: boolean;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, option, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"], [contenteditable="true"], [data-allow-top-edge="true"], canvas, svg, .cursor-pointer';

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).closest !== 'function') return false;
  return Boolean((target as HTMLElement).closest(INTERACTIVE_SELECTOR));
}

/**
 * TopEdgeSecurityGuard
 * Vùng bảo vệ mép trên bao phủ toàn bộ chiều ngang cạnh trên màn hình (Chiều cao: 300px).
 * Ngăn chặn trình duyệt Chromium/Chrome/Edge hiển thị bong bóng / nút X màu đen khi rê chuột lên mép trên,
 * đồng thời giữ nguyên khả năng bấm các nút điều khiển hợp lệ trong ứng dụng.
 */
export const TopEdgeSecurityGuard: React.FC<TopEdgeSecurityGuardProps> = ({
  className = '',
  showWarningNotice = true,
}) => {
  const [isHovered, setIsHovered] = useState(false);

  // Capture-phase event listeners to intercept mouse and pointer interactions in the 300px top edge zone
  useEffect(() => {
    const handleTopMove = (e: MouseEvent | PointerEvent) => {
      if (e.clientY <= 300) {
        const interactive = e.clientY > 10 && isInteractiveElement(e.target);
        if (!interactive) {
          e.preventDefault();
          e.stopPropagation();
          if (e.clientY <= 20) {
            setIsHovered(true);
          } else {
            setIsHovered(false);
          }
        } else {
          setIsHovered(false);
        }
      } else {
        setIsHovered((prev) => (prev ? false : prev));
      }
    };

    const handleTopClick = (e: MouseEvent) => {
      if (e.clientY <= 300) {
        const interactive = e.clientY > 10 && isInteractiveElement(e.target);
        if (!interactive) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      }
    };

    window.addEventListener('mousemove', handleTopMove, { capture: true, passive: false });
    window.addEventListener('mouseover', handleTopMove, { capture: true, passive: false });
    window.addEventListener('mouseenter', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointermove', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointerover', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointerenter', handleTopMove, { capture: true, passive: false });

    window.addEventListener('mousedown', handleTopClick, { capture: true, passive: false });
    window.addEventListener('mouseup', handleTopClick, { capture: true, passive: false });
    window.addEventListener('click', handleTopClick, { capture: true, passive: false });
    window.addEventListener('dblclick', handleTopClick, { capture: true, passive: false });
    window.addEventListener('contextmenu', handleTopClick, { capture: true, passive: false });

    return () => {
      window.removeEventListener('mousemove', handleTopMove, { capture: true });
      window.removeEventListener('mouseover', handleTopMove, { capture: true });
      window.removeEventListener('mouseenter', handleTopMove, { capture: true });
      window.removeEventListener('pointermove', handleTopMove, { capture: true });
      window.removeEventListener('pointerover', handleTopMove, { capture: true });
      window.removeEventListener('pointerenter', handleTopMove, { capture: true });

      window.removeEventListener('mousedown', handleTopClick, { capture: true });
      window.removeEventListener('mouseup', handleTopClick, { capture: true });
      window.removeEventListener('click', handleTopClick, { capture: true });
      window.removeEventListener('dblclick', handleTopClick, { capture: true });
      window.removeEventListener('contextmenu', handleTopClick, { capture: true });
    };
  }, []);

  return (
    <>
      {/* VÙNG BẢO VỆ CẠNH TRÊN (300px TOÀN BỘ CHIỀU NGANG MÀN HÌNH) */}
      <div
        data-top-edge-guard="true"
        className={`fixed top-0 left-0 right-0 w-full h-[300px] z-[9999999] pointer-events-none select-none cursor-default touch-none ${className}`}
        style={{
          zIndex: 9999999,
          pointerEvents: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          top: 0,
          left: 0,
          right: 0,
          width: '100%',
          height: '300px',
        }}
      >
        {/* Lớp khóa cứng tuyệt đối 10px sát mép trên cùng */}
        <div
          className="w-full h-[10px] pointer-events-auto bg-transparent select-none cursor-default touch-none"
          style={{ pointerEvents: 'auto', height: '10px', width: '100%' }}
          onMouseEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsHovered(true);
          }}
          onMouseLeave={() => setIsHovered(false)}
          onMouseMove={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onMouseUp={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        />
      </div>

      {/* Thông báo nhắc nhở tinh tế khi học sinh rê chuột lên cạnh trên */}
      {showWarningNotice && isHovered && (
        <div
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999999] pointer-events-none transition-all animate-in fade-in slide-in-from-top-1"
          style={{ zIndex: 9999999 }}
        >
          <div className="px-3.5 py-1.5 rounded-full bg-slate-900/90 backdrop-blur-md text-white text-[11px] font-semibold flex items-center gap-1.5 shadow-xl border border-slate-700">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            <span>🔒 Mép trên màn hình đã được khóa an toàn (Không thể đóng / thoát tại đây)</span>
          </div>
        </div>
      )}
    </>
  );
};
