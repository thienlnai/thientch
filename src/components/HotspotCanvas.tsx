import React, { useState, useRef, useEffect, useCallback } from 'react';
import { HotspotRegion, HotspotStudentClick } from '../types/index.ts';
import { Trash2, MapPin, Check, X, ZoomIn, Maximize2, HelpCircle } from 'lucide-react';

interface HotspotCanvasProps {
  imageUrl: string;
  questionTitle?: string;
  questionLabel?: string;
  isEditor?: boolean;
  regions?: HotspotRegion[];
  onRegionsChange?: (regions: HotspotRegion[]) => void;
  isStudent?: boolean;
  studentClicks?: HotspotStudentClick[];
  onStudentClicksChange?: (clicks: HotspotStudentClick[]) => void;
  maxClicks?: number;
  isReview?: boolean;
  reviewClickResults?: { click: HotspotStudentClick; isHit: boolean }[];
}

interface ImageBounds {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

export const HotspotCanvas: React.FC<HotspotCanvasProps> = ({
  imageUrl,
  questionTitle,
  questionLabel,
  isEditor = false,
  regions = [],
  onRegionsChange,
  isStudent = false,
  studentClicks = [],
  onStudentClicksChange,
  maxClicks = 1,
  isReview = false,
  reviewClickResults = [],
}) => {
  // Refs trỏ trực tiếp vào thẻ <img> để đo kích thước thực tế sau khi loại bỏ letterboxing
  const mainImgRef = useRef<HTMLImageElement>(null);
  const zoomImgRef = useRef<HTMLImageElement>(null);

  // Kích thước hiển thị thực tế của ảnh (đã trừ khoảng trống object-fit: contain)
  const [mainBounds, setMainBounds] = useState<ImageBounds | null>(null);
  const [zoomBounds, setZoomBounds] = useState<ImageBounds | null>(null);

  const [drawingStart, setDrawingStart] = useState<{ x: number; y: number } | null>(null);
  const [currentBox, setCurrentBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const activeEditorOverlayRef = useRef<HTMLDivElement | null>(null);
  const drawingStartRef = useRef<{ x: number; y: number } | null>(null);
  const currentBoxRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  drawingStartRef.current = drawingStart;
  currentBoxRef.current = currentBox;

  // Trạng thái kéo điểm chọn của học sinh (hỗ trợ cả click lẫn giữ chuột kéo trong màn hình phóng to & thu nhỏ)
  const [draggingStudentIdx, setDraggingStudentIdx] = useState<number | null>(null);
  const draggingStudentIdxRef = useRef<number | null>(null);
  draggingStudentIdxRef.current = draggingStudentIdx;
  const activeStudentOverlayRef = useRef<HTMLDivElement | null>(null);
  const studentClicksRef = useRef<HotspotStudentClick[]>(studentClicks);
  studentClicksRef.current = studentClicks;

  // Modal phóng to
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [zoomHoverCoords, setZoomHoverCoords] = useState<{ x: number; y: number } | null>(null);
  const [isHoveringZoom, setIsHoveringZoom] = useState(false);

  // Hàm tính toán kích thước & vị trí hiển thị thực tế của ảnh bên trong thẻ <img> (Loại bỏ Letterboxing)
  const calculateImageContentBounds = (img: HTMLImageElement | null): ImageBounds | null => {
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    const naturalWidth = img.naturalWidth;
    const naturalHeight = img.naturalHeight;

    if (!naturalWidth || !naturalHeight || rect.width <= 0 || rect.height <= 0) {
      return {
        offsetX: 0,
        offsetY: 0,
        width: rect.width,
        height: rect.height,
      };
    }

    const naturalRatio = naturalWidth / naturalHeight;
    const renderedRatio = rect.width / rect.height;

    let width = rect.width;
    let height = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    // Trường hợp khung chứa rộng hơn tỷ lệ ảnh -> xuất hiện khoảng trống (letterbox) ở 2 bên trái & phải
    if (renderedRatio > naturalRatio) {
      width = rect.height * naturalRatio;
      offsetX = (rect.width - width) / 2;
    }
    // Trường hợp khung chứa cao hơn tỷ lệ ảnh -> xuất hiện khoảng trống (letterbox) ở trên & dưới
    else if (renderedRatio < naturalRatio) {
      height = rect.width / naturalRatio;
      offsetY = (rect.height - height) / 2;
    }

    return {
      offsetX: Math.round(offsetX * 10) / 10,
      offsetY: Math.round(offsetY * 10) / 10,
      width: Math.round(width * 10) / 10,
      height: Math.round(height * 10) / 10,
    };
  };

  // Cập nhật lại bounds khi resize hoặc ảnh tải xong
  const updateAllBounds = useCallback(() => {
    if (mainImgRef.current) {
      const b = calculateImageContentBounds(mainImgRef.current);
      if (b && b.width > 0 && b.height > 0) setMainBounds(b);
    }
    if (zoomImgRef.current) {
      const b = calculateImageContentBounds(zoomImgRef.current);
      if (b && b.width > 0 && b.height > 0) setZoomBounds(b);
    }
  }, []);

  useEffect(() => {
    updateAllBounds();
    window.addEventListener('resize', updateAllBounds);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        updateAllBounds();
      });
      if (mainImgRef.current) ro.observe(mainImgRef.current);
      if (zoomImgRef.current) ro.observe(zoomImgRef.current);
    }

    const raf = requestAnimationFrame(updateAllBounds);
    const timer1 = setTimeout(updateAllBounds, 60);
    const timer2 = setTimeout(updateAllBounds, 220);

    return () => {
      window.removeEventListener('resize', updateAllBounds);
      if (ro) ro.disconnect();
      cancelAnimationFrame(raf);
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [imageUrl, isZoomOpen, questionTitle, updateAllBounds]);

  // Lắng nghe phím ESC để đóng modal phóng to
  useEffect(() => {
    if (!isZoomOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsZoomOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isZoomOpen]);

  // Tính tọa độ phần trăm (%) dựa trên kích thước thực của overlay ảnh (loại bỏ 100% letterboxing)
  const getPercentCoordsFromClient = (element: HTMLDivElement, clientX: number, clientY: number) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const clickX = clientX - rect.left;
    const clickY = clientY - rect.top;
    const x = Math.max(0, Math.min(100, (clickX / rect.width) * 100));
    const y = Math.max(0, Math.min(100, (clickY / rect.height) * 100));
    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
    };
  };

  // ================= XỬ LÝ CHO GIÁO VIÊN VẼ VÙNG ĐÚNG (BẢN GỐC & PHÓNG TO) =================
  const commitEditorBox = useCallback(() => {
    const start = drawingStartRef.current;
    const box = currentBoxRef.current;
    if (!isEditor || !start || !box) {
      setDrawingStart(null);
      setCurrentBox(null);
      activeEditorOverlayRef.current = null;
      return;
    }
    if (box.width >= 2 && box.height >= 2 && onRegionsChange) {
      const newRegion: HotspotRegion = {
        id: `zone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        label: `Vùng đúng #${regions.length + 1}`,
      };
      onRegionsChange([...regions, newRegion]);
    }
    setDrawingStart(null);
    setCurrentBox(null);
    activeEditorOverlayRef.current = null;
  }, [isEditor, onRegionsChange, regions]);

  useEffect(() => {
    if (!isEditor || !drawingStart) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!activeEditorOverlayRef.current || !drawingStartRef.current) return;
      const coords = getPercentCoordsFromClient(activeEditorOverlayRef.current, e.clientX, e.clientY);
      const x = Math.min(drawingStartRef.current.x, coords.x);
      const y = Math.min(drawingStartRef.current.y, coords.y);
      const width = Math.abs(coords.x - drawingStartRef.current.x);
      const height = Math.abs(coords.y - drawingStartRef.current.y);
      setCurrentBox({
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        width: Math.round(width * 10) / 10,
        height: Math.round(height * 10) / 10,
      });
    };

    const handleWindowPointerUp = () => {
      commitEditorBox();
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isEditor, drawingStart, commitEditorBox]);

  // ================= XỬ LÝ CHO HỌC SINH CLICK & KÉO CHUỘT CHỌN ĐIỂM (BẢN GỐC & PHÓNG TO) =================
  useEffect(() => {
    if (!isStudent || draggingStudentIdx === null) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!activeStudentOverlayRef.current || draggingStudentIdxRef.current === null || !onStudentClicksChange) {
        return;
      }
      const coords = getPercentCoordsFromClient(activeStudentOverlayRef.current, e.clientX, e.clientY);
      const idx = draggingStudentIdxRef.current;
      const current = studentClicksRef.current;
      if (idx >= 0 && idx < current.length) {
        const next = current.map((item, i) => (i === idx ? coords : item));
        onStudentClicksChange(next);
      }
      if (isZoomOpen) {
        setZoomHoverCoords(coords);
        setIsHoveringZoom(true);
      }
    };

    const handleWindowPointerUp = () => {
      setDraggingStudentIdx(null);
      activeStudentOverlayRef.current = null;
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isStudent, draggingStudentIdx, isZoomOpen, onStudentClicksChange]);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (isEditor) {
      e.preventDefault();
      const coords = getPercentCoordsFromClient(e.currentTarget, e.clientX, e.clientY);
      activeEditorOverlayRef.current = e.currentTarget;
      setDrawingStart(coords);
      setCurrentBox({ x: coords.x, y: coords.y, width: 0, height: 0 });
      return;
    }

    if (isStudent && onStudentClicksChange) {
      e.preventDefault();
      const coords = getPercentCoordsFromClient(e.currentTarget, e.clientX, e.clientY);
      activeStudentOverlayRef.current = e.currentTarget;

      if (studentClicks.length < maxClicks) {
        const targetIdx = studentClicks.length;
        onStudentClicksChange([...studentClicks, coords]);
        setDraggingStudentIdx(targetIdx);
      } else {
        const targetIdx = Math.max(0, maxClicks - 1);
        const updated = [...studentClicks.slice(0, targetIdx), coords];
        onStudentClicksChange(updated);
        setDraggingStudentIdx(targetIdx);
      }
    }
  };

  const handleMarkerPointerDown = (index: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!isStudent) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    const overlayEl = e.currentTarget.parentElement as HTMLDivElement | null;
    if (!overlayEl) return;
    activeStudentOverlayRef.current = overlayEl;
    setDraggingStudentIdx(index);
  };

  const handleZoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isStudent) return;
    const coords = getPercentCoordsFromClient(e.currentTarget, e.clientX, e.clientY);
    setZoomHoverCoords(coords);
    setIsHoveringZoom(true);
  };

  const handleZoomPointerLeave = () => {
    setIsHoveringZoom(false);
    setZoomHoverCoords(null);
  };

  const handleRemoveStudentClick = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isStudent || !onStudentClicksChange) return;
    const updated = studentClicks.filter((_, i) => i !== index);
    onStudentClicksChange(updated);
  };

  const handleDeleteRegion = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isEditor || !onRegionsChange) return;
    onRegionsChange(regions.filter((r) => r.id !== id));
  };

  return (
    <div className="space-y-2 select-none">
      {/* Banner hướng dẫn và thanh công cụ phóng to tách biệt */}
      {isEditor && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-lg text-xs text-blue-900">
          <span>
            💡 <strong>Hướng dẫn GV:</strong> Nhấn giữ chuột và kéo trên ảnh để vẽ vùng chữ nhật đáp án đúng ({regions.length} vùng đã vẽ).
          </span>
          <div className="flex items-center gap-2">
            {regions.length > 0 && (
              <span className="font-semibold text-blue-700">
                Học sinh sẽ được chọn tối đa {regions.length} điểm
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsZoomOpen(true)}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
              title="Phóng to hình ảnh"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Phóng to</span>
            </button>
          </div>
        </div>
      )}

      {isStudent && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 px-3.5 py-2 rounded-xl text-xs text-emerald-950 shadow-2xs">
          <div className="flex items-center gap-2">
            <span>
              🎯 <strong>Yêu cầu:</strong> Nhấp hoặc kéo chuột trên hình ảnh để chọn vị trí đáp án. Đã chọn:{' '}
              <strong className="text-rose-600 font-mono font-black">{studentClicks.length}/{maxClicks}</strong> điểm.
            </span>
          </div>

          {/* Cụm nút thao tác tách biệt hoàn toàn khỏi khu vực click ảnh */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
              title="Phóng to hình ảnh để quan sát rõ hơn và click/kéo chọn điểm chính xác"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Phóng to hình ảnh</span>
            </button>

            {studentClicks.length > 0 && (
              <button
                type="button"
                onClick={() => onStudentClicksChange && onStudentClicksChange([])}
                className="px-2.5 py-1.5 rounded-xl text-xs text-rose-700 hover:bg-rose-100/70 border border-rose-200 font-bold cursor-pointer transition-colors"
              >
                Xóa điểm đã chọn
              </button>
            )}
          </div>
        </div>
      )}

      {isReview && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/90 border border-slate-200/90 px-4 py-2 rounded-xl text-xs shadow-xs mb-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold shadow-xs">
              <span className="w-3.5 h-3.5 rounded bg-emerald-500 border border-emerald-600 inline-block shadow-xs"></span>
              <span>Vùng đáp án đúng (Màu xanh)</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 border border-emerald-400 text-emerald-900 font-bold shadow-xs">
              <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs">✓</span>
              <span>Bạn chọn ĐÚNG</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-rose-800 font-bold shadow-xs">
              <span className="w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black shadow-xs">✕</span>
              <span>Bạn chọn SAI</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsZoomOpen(true)}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            title="Xem lại chi tiết ở kích thước lớn"
          >
            <ZoomIn className="w-3.5 h-3.5" />
            <span>Phóng to</span>
          </button>
        </div>
      )}

      {/* ================= VÙNG CANVAS HIỂN THỊ ẢNH GỐC ================= */}
      <div
        className="relative w-full max-w-2xl mx-auto rounded-xl overflow-hidden border border-slate-300 shadow-inner bg-slate-900/5 flex items-center justify-center"
        style={{ minHeight: '220px' }}
      >
        <div className="relative inline-block max-w-full">
          <img
            ref={mainImgRef}
            src={imageUrl}
            alt="Câu hỏi khảo sát Hotspot"
            draggable={false}
            onLoad={updateAllBounds}
            className="w-full h-auto object-contain block pointer-events-none select-none max-h-[380px] mx-auto"
          />

          {/* Lớp overlay tương tác khít 100% với kích thước thực tế của ảnh (loại bỏ letterboxing) */}
          <div
            style={{
              position: 'absolute',
              left: mainBounds ? `${mainBounds.offsetX}px` : 0,
              top: mainBounds ? `${mainBounds.offsetY}px` : 0,
              width: mainBounds ? `${mainBounds.width}px` : '100%',
              height: mainBounds ? `${mainBounds.height}px` : '100%',
            }}
            onPointerDown={handleOverlayPointerDown}
            className={`select-none touch-none ${
              isEditor ? 'cursor-crosshair' : isStudent ? 'cursor-crosshair' : 'cursor-default'
            }`}
          >
            {/* 1. Hiển thị các vùng đúng đã vẽ của Giáo viên */}
            {(isEditor || isReview) &&
              regions.map((r, idx) => (
                <div
                  key={r.id}
                  style={{
                    position: 'absolute',
                    left: `${r.x}%`,
                    top: `${r.y}%`,
                    width: `${r.width}%`,
                    height: `${r.height}%`,
                  }}
                  className={`border-2 rounded-lg transition-all ${
                    isReview
                      ? 'border-emerald-500 bg-emerald-500/25 ring-4 ring-emerald-400/50 shadow-[0_0_20px_rgba(16,185,129,0.45)]'
                      : 'border-blue-500 bg-blue-500/20 hover:bg-blue-500/30'
                  }`}
                >
                  <div className="absolute top-1 left-1 bg-slate-900/90 text-white text-[10px] px-2 py-0.5 rounded font-mono font-bold pointer-events-none shadow-xs border border-white/20">
                    {isReview ? `Vùng đúng #${idx + 1}` : r.label || `#${idx + 1}`}
                  </div>

                  {isEditor && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => handleDeleteRegion(r.id, e)}
                      className="absolute top-0.5 right-0.5 w-5 h-5 bg-red-600 text-white rounded flex items-center justify-center hover:bg-red-700 transition-colors shadow cursor-pointer"
                      title="Xóa vùng này"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}

            {/* Vùng đang vẽ dở (GV) */}
            {isEditor && currentBox && (
              <div
                style={{
                  position: 'absolute',
                  left: `${currentBox.x}%`,
                  top: `${currentBox.y}%`,
                  width: `${currentBox.width}%`,
                  height: `${currentBox.height}%`,
                }}
                className="border-2 border-dashed border-amber-400 bg-amber-400/25 pointer-events-none"
              />
            )}

            {/* 2. Marker điểm chọn của Học sinh (Dấu X màu đỏ - có thể kéo để chỉnh vị trí) */}
            {isStudent &&
              studentClicks.map((click, idx) => (
                <div
                  key={idx}
                  onPointerDown={(e) => handleMarkerPointerDown(idx, e)}
                  style={{
                    position: 'absolute',
                    left: `${click.x}%`,
                    top: `${click.y}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="group z-30 pointer-events-auto touch-none"
                >
                  <div className="relative flex items-center justify-center">
                    <span className="absolute w-8 h-8 rounded-full bg-rose-500/35 animate-ping pointer-events-none" />
                    <div
                      className={`w-7 h-7 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg border-2 border-white text-xs font-black ring-2 ring-rose-400 select-none ${
                        draggingStudentIdx === idx ? 'cursor-grabbing scale-110' : 'cursor-grab'
                      }`}
                      title="Giữ và kéo chuột để điều chỉnh vị trí"
                    >
                      <X className="w-4 h-4 stroke-[3]" />
                    </div>
                    <div className="absolute top-8 left-1/2 -translate-x-1/2 bg-slate-900/90 text-white text-[10px] font-mono font-bold px-2 py-0.5 rounded shadow pointer-events-none whitespace-nowrap border border-white/20">
                      #{idx + 1} (X: {click.x}%, Y: {click.y}%)
                    </div>
                  </div>

                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => handleRemoveStudentClick(idx, e)}
                    className="hidden group-hover:flex absolute -top-3.5 -right-3.5 w-5 h-5 bg-slate-800 hover:bg-rose-700 text-white rounded-full items-center justify-center shadow text-[10px] cursor-pointer transition-colors"
                    title="Bỏ điểm này"
                  >
                    ✕
                  </button>
                </div>
              ))}

            {/* 3. Điểm chọn của Học sinh trong chế độ Xem lại đáp án (Review) */}
            {isReview &&
              reviewClickResults.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    position: 'absolute',
                    left: `${item.click.x}%`,
                    top: `${item.click.y}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="z-30 pointer-events-auto"
                >
                  {item.isHit ? (
                    <div
                      className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xl border-2 border-white ring-4 ring-emerald-400/60 drop-shadow-md scale-110"
                      title="Điểm bạn chọn: CHÍNH XÁC (Nằm trong vùng đúng)"
                    >
                      <Check className="w-4 h-4 stroke-[3]" />
                    </div>
                  ) : (
                    <div
                      className="w-7 h-7 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xl border-2 border-white ring-4 ring-rose-400/60 animate-pulse drop-shadow-md scale-110"
                      title="Điểm bạn chọn: SAI (Nằm ngoài vùng đúng)"
                    >
                      <X className="w-4 h-4 stroke-[3]" />
                    </div>
                  )}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* ================= MODAL / LIGHTBOX VIEW PHÓNG TO HÌNH ẢNH HOTSPOT ================= */}
      {isZoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setIsZoomOpen(false)}
          className="fixed inset-0 z-70 flex flex-col justify-between gap-2 bg-slate-950/92 backdrop-blur-md p-3 sm:p-5 animate-in fade-in duration-200 select-none"
        >
          {/* Top Bar Modal + Nội dung câu hỏi */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl mx-auto flex flex-col gap-2 shrink-0"
          >
            <div className="flex items-center justify-between gap-3 py-2 px-4 bg-slate-900/95 border border-slate-800 rounded-2xl text-white shadow-xl">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0 border border-indigo-500/30">
                  <Maximize2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-100 truncate">
                    Phóng To Hình Ảnh Câu Hỏi Hotspot
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    {isStudent
                      ? 'Nhấp hoặc giữ & kéo chuột trực tiếp trên ảnh phóng to để đặt/chỉnh tọa độ (Giữ nguyên vị trí khi thu nhỏ)'
                      : isEditor
                      ? 'Nhấn giữ & kéo chuột trên ảnh phóng to để vẽ vùng đúng (Giữ nguyên vị trí khi thu nhỏ)'
                      : 'Chế độ xem kích thước lớn'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsZoomOpen(false)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white border border-slate-700 hover:border-rose-500 transition-colors cursor-pointer font-bold text-xs shrink-0"
                title="Đóng chế độ phóng to (Phím ESC)"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Đóng</span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-black/40 text-[10px] font-mono text-slate-300">
                  ESC
                </kbd>
              </button>
            </div>

            {/* Hiển thị nội dung câu hỏi ngay trong màn hình phóng to Hotspot */}
            {questionTitle && (
              <div className="px-4 py-2.5 bg-slate-900/95 border border-indigo-500/40 rounded-2xl shadow-lg max-h-28 overflow-y-auto">
                <div className="flex items-start gap-2.5">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-[11px] font-bold uppercase tracking-wider shrink-0 mt-0.5">
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>{questionLabel || 'Nội dung câu hỏi'}</span>
                  </span>
                  <div className="text-sm sm:text-base font-semibold text-white leading-relaxed whitespace-pre-wrap break-words min-w-0 flex-1">
                    {questionTitle}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Vùng Canvas phóng to tương tác */}
          <div className="flex-1 flex items-center justify-center p-1 sm:p-3 overflow-hidden min-h-0">
            <div
              onClick={(e) => e.stopPropagation()}
              className={`relative flex items-center justify-center w-[90vw] max-w-5xl ${
                questionTitle ? 'h-[58vh] sm:h-[62vh]' : 'h-[66vh] sm:h-[70vh]'
              } select-none rounded-2xl overflow-hidden shadow-2xl border border-slate-700/60 bg-slate-900`}
            >
              <img
                ref={zoomImgRef}
                src={imageUrl}
                alt="Bản đồ Hotspot phóng to"
                draggable={false}
                onLoad={updateAllBounds}
                className="w-full h-full object-contain block pointer-events-none select-none"
              />

              {/* Lớp overlay tương tác khít 100% với kích thước thực tế của ảnh phóng to (Đã loại bỏ khoảng trống Letterboxing) */}
              <div
                style={{
                  position: 'absolute',
                  left: zoomBounds ? `${zoomBounds.offsetX}px` : 0,
                  top: zoomBounds ? `${zoomBounds.offsetY}px` : 0,
                  width: zoomBounds ? `${zoomBounds.width}px` : '100%',
                  height: zoomBounds ? `${zoomBounds.height}px` : '100%',
                }}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleZoomPointerMove}
                onPointerLeave={handleZoomPointerLeave}
                className={`select-none touch-none ${
                  isEditor || isStudent ? 'cursor-crosshair' : 'cursor-default'
                }`}
              >
                {/* Tooltip 'Nhấp / Kéo để chọn' khi hover di chuyển trên ảnh */}
                {isStudent && isHoveringZoom && zoomHoverCoords && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${zoomHoverCoords.x}%`,
                      top: `${zoomHoverCoords.y}%`,
                      transform: 'translate(-50%, -120%)',
                    }}
                    className="pointer-events-none z-40 bg-slate-900/95 text-white text-[11px] font-bold px-2.5 py-1 rounded-md shadow-xl border border-white/20 whitespace-nowrap flex items-center gap-1.5 backdrop-blur-xs transition-transform"
                  >
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping shrink-0" />
                    <span>
                      {draggingStudentIdx !== null ? 'Đang kéo' : 'Nhấp hoặc kéo để chọn'} (X: {zoomHoverCoords.x}%, Y: {zoomHoverCoords.y}%)
                    </span>
                  </div>
                )}

                {/* 1. Hiển thị các vùng đúng trong bản phóng to (GV hoặc Review) */}
                {(isEditor || isReview) &&
                  regions.map((r, idx) => (
                    <div
                      key={r.id}
                      style={{
                        position: 'absolute',
                        left: `${r.x}%`,
                        top: `${r.y}%`,
                        width: `${r.width}%`,
                        height: `${r.height}%`,
                      }}
                      className={`border-2 rounded-lg transition-all ${
                        isReview
                          ? 'border-emerald-500 bg-emerald-500/30 ring-4 ring-emerald-400/50 shadow-[0_0_25px_rgba(16,185,129,0.55)]'
                          : 'border-blue-500 bg-blue-500/25'
                      }`}
                    >
                      <div className="absolute top-1 left-1 bg-slate-900/90 text-white text-[10px] px-2 py-0.5 rounded font-mono font-bold pointer-events-none shadow-xs border border-white/20">
                        {isReview ? `Vùng đúng #${idx + 1}` : r.label || `#${idx + 1}`}
                      </div>

                      {isEditor && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => handleDeleteRegion(r.id, e)}
                          className="absolute top-1 right-1 w-6 h-6 bg-red-600 text-white rounded flex items-center justify-center hover:bg-red-700 transition-colors shadow cursor-pointer"
                          title="Xóa vùng này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}

                {/* Vùng đang vẽ dở trong bản phóng to (GV) */}
                {isEditor && currentBox && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${currentBox.x}%`,
                      top: `${currentBox.y}%`,
                      width: `${currentBox.width}%`,
                      height: `${currentBox.height}%`,
                    }}
                    className="border-2 border-dashed border-amber-400 bg-amber-400/25 pointer-events-none"
                  />
                )}

                {/* 2. Hiển thị Marker dấu X màu đỏ tại các điểm đã chọn (Có thể click và kéo để di chuyển) */}
                {isStudent &&
                  studentClicks.map((click, idx) => (
                    <div
                      key={idx}
                      onPointerDown={(e) => handleMarkerPointerDown(idx, e)}
                      style={{
                        position: 'absolute',
                        left: `${click.x}%`,
                        top: `${click.y}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className="group z-30 pointer-events-auto touch-none"
                    >
                      <div className="relative flex items-center justify-center">
                        <span className="absolute w-9 h-9 rounded-full bg-rose-500/40 animate-ping pointer-events-none" />
                        <div
                          className={`w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-2xl border-2 border-white text-xs font-black ring-2 ring-rose-400 select-none ${
                            draggingStudentIdx === idx ? 'cursor-grabbing scale-110' : 'cursor-grab'
                          }`}
                          title="Giữ và kéo chuột để điều chỉnh vị trí"
                        >
                          <X className="w-5 h-5 stroke-[3]" />
                        </div>
                        <div className="absolute top-9 left-1/2 -translate-x-1/2 bg-slate-900/90 text-white text-[11px] font-mono font-bold px-2 py-0.5 rounded-md shadow-lg pointer-events-none whitespace-nowrap border border-white/20">
                          #{idx + 1} (X: {click.x}%, Y: {click.y}%)
                        </div>
                      </div>

                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleRemoveStudentClick(idx, e)}
                        className="hidden group-hover:flex absolute -top-3.5 -right-3.5 w-6 h-6 bg-slate-800 hover:bg-rose-700 text-white rounded-full items-center justify-center shadow-lg text-xs cursor-pointer transition-colors"
                        title="Bỏ điểm này"
                      >
                        ✕
                      </button>
                    </div>
                  ))}

                {/* 3. Review Click Markers */}
                {isReview &&
                  reviewClickResults.map((item, idx) => (
                    <div
                      key={idx}
                      style={{
                        position: 'absolute',
                        left: `${item.click.x}%`,
                        top: `${item.click.y}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className="z-30 pointer-events-auto"
                    >
                      {item.isHit ? (
                        <div
                          className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xl border-2 border-white ring-4 ring-emerald-400/60 drop-shadow-md scale-110"
                          title="Điểm bạn chọn: CHÍNH XÁC (Nằm trong vùng đúng)"
                        >
                          <Check className="w-5 h-5 stroke-[3]" />
                        </div>
                      ) : (
                        <div
                          className="w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xl border-2 border-white ring-4 ring-rose-400/60 animate-pulse drop-shadow-md scale-110"
                          title="Điểm bạn chọn: SAI (Nằm ngoài vùng đúng)"
                        >
                          <X className="w-5 h-5 stroke-[3]" />
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          </div>

          {/* Panel thông tin bên trong modal (Điểm đã chọn, Nút xác nhận lựa chọn, Nút đóng) */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl mx-auto bg-slate-900/95 border border-slate-800 px-4 sm:px-6 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-white shadow-2xl shrink-0"
          >
            {/* Panel thông tin tọa độ */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs sm:text-sm font-bold flex items-center gap-2 flex-wrap">
                  <span>{isEditor ? 'Vùng đáp án đã vẽ:' : 'Điểm đã chọn:'}</span>
                  {isEditor ? (
                    <span className="text-blue-300 font-mono font-bold">
                      {regions.length > 0 ? `${regions.length} vùng` : 'Chưa vẽ vùng nào'}
                    </span>
                  ) : studentClicks.length > 0 ? (
                    <span className="text-rose-400 font-mono font-black">
                      {studentClicks.map((c, i) => `#${i + 1} [X: ${c.x}%, Y: ${c.y}%]`).join(', ')}
                    </span>
                  ) : (
                    <span className="text-slate-400 font-normal italic">
                      Chưa chọn điểm nào (Nhấp hoặc giữ & kéo chuột lên vị trí ảnh)
                    </span>
                  )}
                </div>
                {!isEditor && (
                  <div className="text-[11px] text-slate-400">
                    Trạng thái: Đã chọn <strong>{studentClicks.length}/{maxClicks}</strong> điểm tối đa
                  </div>
                )}
              </div>
            </div>

            {/* Các nút hành động */}
            <div className="flex items-center gap-2.5">
              {isStudent && studentClicks.length > 0 && (
                <button
                  type="button"
                  onClick={() => onStudentClicksChange && onStudentClicksChange([])}
                  className="px-3 py-2 rounded-xl text-xs font-bold text-rose-300 hover:text-white hover:bg-rose-600/30 border border-rose-500/40 cursor-pointer transition-colors"
                >
                  Xóa điểm đã chọn
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsZoomOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 cursor-pointer transition-colors"
              >
                Đóng
              </button>

              <button
                type="button"
                onClick={() => setIsZoomOpen(false)}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md cursor-pointer flex items-center gap-1.5 transition-all hover:scale-105 active:scale-95"
              >
                <Check className="w-4 h-4" />
                <span>Xác nhận lựa chọn</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
