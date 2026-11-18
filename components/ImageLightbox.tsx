"use client";

import { useRef } from "react";
import { Modal } from "./Modal";

type ImageLightboxProps = {
  alt: string;
  onClose: () => void;
  src: string;
  video?: boolean;
  position: number;
  count: number;
  onPrevious: () => void;
  onNext: () => void;
};

export function ImageLightbox({ alt, onClose, src, video = false, position, count, onPrevious, onNext }: ImageLightboxProps) {
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  return (
    <Modal
      className="modal--media"
      label="照片和视频预览"
      onClose={onClose}
      onKeyDown={(event) => {
        // Leave the video's arrow keys available for seeking and volume.
        if (event.target instanceof HTMLVideoElement) return;
        if (event.key === "ArrowLeft" && position > 1) {
          event.preventDefault();
          onPrevious();
        } else if (event.key === "ArrowRight" && position < count) {
          event.preventDefault();
          onNext();
        }
      }}
    >
      <section className="media-lightbox">
        <header className="media-lightbox__header">
          <strong title={alt}>{alt}</strong>
          <button aria-label="关闭预览" className="modal-close" onClick={onClose} type="button">×</button>
        </header>
        <div className="media-lightbox__viewport">
          {video ? (
            <video aria-label={alt} autoPlay className="image-lightbox__image" controls key={src} playsInline src={src} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt={alt}
              className="image-lightbox__image"
              onTouchStart={(event) => {
                const touch = event.touches[0];
                touchStart.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
              }}
              onTouchCancel={() => { touchStart.current = null; }}
              onTouchEnd={(event) => {
                const start = touchStart.current;
                const touch = event.changedTouches[0];
                touchStart.current = null;
                if (!start || !touch) return;
                const distance = touch.clientX - start.x;
                if (Math.abs(distance) < 50 || Math.abs(distance) <= Math.abs(touch.clientY - start.y)) return;
                if (distance > 0 && position > 1) onPrevious();
                if (distance < 0 && position < count) onNext();
              }}
              src={src}
            />
          )}
        </div>
        {count > 1 ? (
          <nav aria-label="媒体预览翻页" className="media-pagination media-pagination--preview">
            <button className="icon-button" disabled={position === 1} onClick={onPrevious} type="button">上一项</button>
            <span aria-live="polite" aria-atomic="true">{position} / {count}</span>
            <button className="icon-button" disabled={position === count} onClick={onNext} type="button">下一项</button>
          </nav>
        ) : null}
      </section>
    </Modal>
  );
}
