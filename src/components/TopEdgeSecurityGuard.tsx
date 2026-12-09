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
 * Vùng trắng thông báo bảo vệ mép trên bao phủ toàn bộ chiều ngang cạnh trên màn hình (Chiều cao: 50px).
 * Ngăn chặn thao tác rê chuột / nhấp chuột tại vùng mép trên,
 * đồng thời giữ nguyên khả năng bấm các nút điều khiển hợp lệ trong ứng dụng.
 */
export const TopEdgeSecurityGuard: React.FC<TopEdgeSecurityGuardProps> = ({
  className = '',
  showWarningNotice = true,
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const isHoveredRef = React.useRef(false);

  const setHoverState = (val: boolean) => {
    const next = showWarningNotice ? val : false;
    if (isHoveredRef.current !== next) {
      isHoveredRef.current = next;
      setIsHovered(next);
    }
  };

  // Capture-phase event listeners to intercept mouse and pointer interactions in the 50px top edge zone
  useEffect(() => {
    const handleTopMove = (e: MouseEvent | PointerEvent) => {
      if (e.clientY <= 50) {
        if (e.clientY <= 12) {
          e.preventDefault();
          e.stopPropagation();
          if (showWarningNotice) {
            setHoverState(true);
          }
          return;
        }

        if (isHoveredRef.current && showWarningNotice) {
          // Đang mở vùng trắng thông báo 50px: giữ nguyên vùng che và chặn toàn bộ tương tác trong vùng 0-50px
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        const interactive = isInteractiveElement(e.target);
        if (!interactive) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else {
        setHoverState(false);
      }
    };

    const handleTopClick = (e: MouseEvent) => {
      if (e.clientY <= 50) {
        const interactive = !isHoveredRef.current && e.clientY > 12 && isInteractiveElement(e.target);
        if (!interactive) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      }
    };

    const handleMouseLeaveWindow = () => {
      setHoverState(false);
    };

    window.addEventListener('mousemove', handleTopMove, { capture: true, passive: false });
    window.addEventListener('mouseover', handleTopMove, { capture: true, passive: false });
    window.addEventListener('mouseenter', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointermove', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointerover', handleTopMove, { capture: true, passive: false });
    window.addEventListener('pointerenter', handleTopMove, { capture: true, passive: false });
    document.addEventListener('mouseleave', handleMouseLeaveWindow);
    window.addEventListener('blur', handleMouseLeaveWindow);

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
      document.removeEventListener('mouseleave', handleMouseLeaveWindow);
      window.removeEventListener('blur', handleMouseLeaveWindow);

      window.removeEventListener('mousedown', handleTopClick, { capture: true });
      window.removeEventListener('mouseup', handleTopClick, { capture: true });
      window.removeEventListener('click', handleTopClick, { capture: true });
      window.removeEventListener('dblclick', handleTopClick, { capture: true });
      window.removeEventListener('contextmenu', handleTopClick, { capture: true });
    };
  }, [showWarningNotice]);

  const stopAll = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      {/* VÙNG BẢO VỆ CẠNH TRÊN (50px TOÀN BỘ CHIỀU NGANG MÀN HÌNH) */}
      <div
        data-top-edge-guard="true"
        className={`fixed top-0 left-0 right-0 w-full h-[50px] z-[2147483647] pointer-events-none select-none cursor-default touch-none ${className}`}
        style={{
          zIndex: 2147483647,
          pointerEvents: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          top: 0,
          left: 0,
          right: 0,
          width: '100%',
          height: '50px',
        }}
      >
        {/* Lớp khóa cứng 12px sát mép trên cùng */}
        <div
          className="w-full h-[12px] pointer-events-auto bg-transparent select-none cursor-default touch-none"
          style={{ pointerEvents: 'auto', height: '12px', width: '100%' }}
          onMouseEnter={(e) => {
            stopAll(e);
            setHoverState(true);
          }}
          onMouseMove={stopAll}
          onMouseDown={stopAll}
          onMouseUp={stopAll}
          onClick={stopAll}
          onContextMenu={stopAll}
        />
      </div>

      {/* VÙNG TRẮNG THÔNG BÁO BẢO VỆ MÉP TRÊN TOÀN MÀN HÌNH (CAO 50px, RỘNG 100%) */}
      {showWarningNotice && isHovered && (
        <div
          data-top-edge-notice-panel="true"
          className="fixed top-0 left-0 right-0 w-full h-[50px] bg-white border-b-2 border-rose-500 shadow-lg z-[2147483647] pointer-events-auto select-none cursor-not-allowed flex items-center justify-center px-4 text-center"
          style={{
            zIndex: 2147483647,
            top: 0,
            left: 0,
            right: 0,
            width: '100vw',
            height: '50px',
            backgroundColor: '#FFFFFF',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
          onMouseMove={(e) => {
            stopAll(e);
            if (e.clientY > 50) {
              setHoverState(false);
            }
          }}
          onMouseLeave={() => setHoverState(false)}
          onMouseDown={stopAll}
          onMouseUp={stopAll}
          onClick={stopAll}
          onDoubleClick={stopAll}
          onContextMenu={stopAll}
        >
          <div className="px-4 py-1.5 rounded-full bg-slate-900 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-md border border-slate-700 max-w-full truncate">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
            <span className="truncate">🔒 Mép trên màn hình đã được khóa an toàn (Không thể đóng / thoát tại đây)</span>
          </div>
        </div>
      )}
    </>
  );
};
